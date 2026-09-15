# WebSocket 的封装与使用

对应代码：`src/lib/feed.ts`（封装）、`src/hooks/useFeed.ts`（React 绑定）、
`src/hooks/useScanner.ts` / `useTokenTicker.ts` / `useTokenTrades.ts`（使用）、
`src/hooks/useNetStats.ts` + `src/components/layout/NetStatusChip.tsx`（连接质量展示）、
`mock-ws/server.mjs`（对端）。

---

## 1. 先想清楚要解决什么

盯盘类站点的 WS 需求不是「把 `onmessage` 包一层」，而是这七件事：

| 问题 | 封装必须给出的答案 |
|---|---|
| 多个页面、多个组件都要数据 | 全站 **一条** 连接 |
| 有的要扫链，有的只要某个币 | **频道订阅 / 退订**，带引用计数 |
| 服务重启、地铁进隧道 | 自动重连，**退避 + 抖动**，连上后重放订阅 |
| TCP 还在但对端已死 | **心跳超时检测**，主动断开 |
| 消息很密 | 回调里不做重活，解析要能短路 |
| React StrictMode / 切页 | 组件卸载只退订，**不掐连接** |
| SSR | 服务端 import 这个模块不能炸 |

---

## 2. 反面教材

```ts
// ❌ 每个页面各 new 一条
useEffect(() => {
  const ws = new WebSocket(url)
  ws.onmessage = (e) => setRows(JSON.parse(e.data))
  return () => ws.close()
}, [])
```

问题一次性全犯：

- 开两个页面就是两条连接，后端扇出翻倍
- StrictMode 下 effect 跑两次 → 连上、立刻断、再连，后端看到一串闪断
- 切页连接重建，重连期间的数据直接丢
- `JSON.parse` 抛异常就把 `onmessage` 打挂，之后所有消息静默消失
- 断线不重连，用户看着一个「不再更新的价格」，比报错更糟

---

## 3. 封装：一个不依赖 React 的模块单例

`feed.ts` 导出的是 `new FeedClient()` 的一个实例。**刻意不用 Context、不用 hook 持有连接**，因为连接的生命周期本来就长于任何一个组件。React 只是它的订阅者之一。

### 3.1 频道引用计数

```ts
subscribe(channel: string, fn: FeedListener) {
  let set = this.channels.get(channel)
  const first = !set || set.size === 0        // 是不是第一个订阅者
  if (!set) { set = new Set(); this.channels.set(channel, set) }
  set.add(fn)
  this.ensureOpen()
  if (first && this.ws?.readyState === WebSocket.OPEN) {
    this.send({ type: "subscribe", channel })  // 只有第一个才告诉后端
  }
  return () => this.unsubscribe(channel, fn)   // 返回清理函数，直接给 useEffect 用
}
```

退订时反过来：`set` 空了才向后端发 `unsubscribe`，并从 Map 里删掉。

这解决了一个很实际的场景：详情页上，**顶栏行情、成交列表、K 线 datafeed** 三个地方都要 `token:tok_1`。对后端只有一条 subscribe；任意两个组件卸载也不会把第三个的数据切断。

`subscribe` 返回清理函数是有意的 API 设计——调用方写起来就是一行：

```ts
useEffect(() => feed.subscribe(channel, onMsg), [channel, onMsg])
```

### 3.2 消息路由：type → 频道

后端推的消息里没有 `channel` 字段，前端自己映射：

```ts
function channelOf(msg: FeedMsg): string | null {
  if (msg.type === "scanner_batch") return "scanner"
  if (msg.type === "trade" || msg.type === "bar" || msg.type === "mark") {
    return msg.id ? `token:${msg.id}` : null
  }
  return null
}
```

注意 `token:xxx` 这一条频道里**混着三种消息**（成交、K 线、标记），由各个监听器自己再按 `type` 过滤。这比给每种消息开一条频道简单，后端扇出也少。

### 3.3 解析：先短路，再 try/catch

```ts
ws.onmessage = (ev) => {
  const raw = String(ev.data)
  // 心跳按前缀判掉，不进 JSON.parse
  if (raw.startsWith('{"type":"pong"')) {
    this.pingLost = 0
    if (this.sentAt) this.setLatency(Math.round(performance.now() - this.sentAt))
    return
  }
  let msg: FeedMsg
  try { msg = JSON.parse(raw) as FeedMsg } catch { return }   // 脏数据不能打挂连接
  const channel = channelOf(msg)
  if (!channel) return
  this.channels.get(channel)?.forEach((fn) => fn(msg))
}
```

两点：

- **前缀短路**：`JSON.parse` 在高频连接上是实打实的主线程开销，能不 parse 就不 parse。前提是对端的字段顺序稳定（自己家的心跳协议，可控）。
- **`try/catch` 不是防御性编程的形式主义**：`onmessage` 里抛异常不会被任何人接住，结果是这条连接后续消息全没了，而且现象是「页面不更新」，极难排查。

### 3.4 重连：退避 + 抖动

```ts
private scheduleRetry() {
  const backoff = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** this.attempt)  // 500,1000,2000...上限15s
  const delay = backoff * (0.5 + Math.random() * 0.5)                        // 抖动：50%~100%
  this.attempt += 1
  this.setStatus("retry")
  this.retry = setTimeout(() => { this.retry = undefined; this.open() }, delay)
}
```

- **退避**：后端挂了的时候，固定 1.5s 重连等于对着一个已经躺下的服务持续 DDoS。
- **抖动（jitter）**：这条最容易被忽略。后端重启时，成千上万个客户端是**同时**断开的；没有抖动它们会卡在同一毫秒一起重连，把刚起来的服务再打死一次（惊群）。乘一个随机系数就把它们摊开了。
- 连接成功后 `this.attempt = 0`，下次断开重新从 500ms 开始。

### 3.5 重连之后必须「重放订阅」

```ts
ws.onopen = () => {
  this.attempt = 0
  this.pingLost = 0
  this.setStatus("live")
  this.sendPing()
  this.ping = setInterval(() => this.sendPing(), PING_MS)
  for (const channel of this.channels.keys()) {     // ← 重放
    this.send({ type: "subscribe", channel })
  }
}
```

订阅状态存在**服务端的那个连接对象**上，连接没了订阅也就没了。漏掉这一步的症状非常隐蔽：**重连成功、状态显示 live、但数据再也不动了**。

### 3.6 心跳：三个作用

```ts
private sendPing() {
  if (this.ws?.readyState !== WebSocket.OPEN) return
  this.pingLost += 1
  if (this.pingLost > PING_LOST_MAX) {   // 连丢 3 个
    this.setLatency(null)
    this.ws.close()                       // 主动断 → 走 onclose → 退避重连
    return
  }
  this.sentAt = performance.now()
  this.send({ type: "ping" })
}
```

1. **保活**：很多反向代理（nginx 默认 60s）会掐掉空闲连接，行情稀疏时就靠心跳续命。
2. **测延迟**：`pong` 回来时 `performance.now() - sentAt` 就是 RTT，底栏指示灯用的就是它。
3. **僵尸连接检测**（最容易漏的）：笔记本合盖、切网络时，TCP 可能进入「本地以为还连着、对端早没了」的状态，`onclose` 要等操作系统 TCP 超时，可能几十秒。连丢 3 个 pong（约 8 秒）就主动 `close()`，把恢复时间从几十秒压到几秒。

对端要配合，原样回一个 pong：

```js
// mock-ws/server.mjs
if (msg.type === "ping") send(ws, { type: "pong", ts: Date.now() })
```

### 3.7 没人用了就躺平

```ts
ws.onclose = () => {
  // ...清理 timer、latency 置空
  if (this.channels.size === 0 && this.statusListeners.size === 0 && this.latencyListeners.size === 0) {
    this.setStatus("idle")
    return          // 没有任何订阅者 → 不重连
  }
  this.scheduleRetry()
}
```

否则用户关掉所有相关页面后，后台还在无限重连。

### 3.8 SSR 守卫

```ts
private ensureOpen() {
  if (typeof window === "undefined") return   // 服务端没有 WebSocket
  if (this.ws || this.retry) return
  this.open()
}
```

模块单例会被服务端 import（只要有 Server Component 间接引用到）。守卫放在 `ensureOpen` 而不是模块顶层，这样模块本身随便 import 都安全。

---

## 4. React 绑定层：薄到只有 20 行

```ts
// src/hooks/useFeed.ts
export function useFeedChannel(channel: string | null, onMsg: FeedListener) {
  useEffect(() => {
    if (!channel) return
    return feed.subscribe(channel, onMsg)     // subscribe 返回的就是清理函数
  }, [channel, onMsg])
}

export function useFeedStatus() {
  const [status, setStatus] = useState<WsStatus>(() => feed.getStatus())
  useEffect(() => feed.onStatus(setStatus), [])
  return status
}
```

### ⚠️ 唯一的坑：`onMsg` 必须 `useCallback`

它在 effect 的依赖数组里。如果调用方每次渲染都传一个新的内联函数，就变成**每次渲染都退订再订阅一遍**——在一个每秒渲染好几次的页面上，这是一串无意义的 subscribe/unsubscribe 帧。

所有使用方都遵守了：

```ts
const onMsg = useCallback((msg: FeedMsg) => { ... }, [id, queryClient])
useFeedChannel(`token:${id}`, onMsg)
```

依赖里只有 `id` 和 `queryClient`（后者恒定），所以这个函数引用是稳定的。

### 为什么 StrictMode 下不会出问题

StrictMode 的 effect 会「挂载 → 卸载 → 再挂载」。这里表现为：订阅 → 退订（set 空了，发 unsubscribe）→ 再订阅（发 subscribe）。
**连接本身从头到尾没动过**，因为连接的生命周期不由组件控制。多一对 subscribe/unsubscribe 消息，可以接受。

---

## 5. 使用层：消息落到哪里

**不要把 WS 数据塞进组件 `useState`。** 本项目统一写进 TanStack Query 的缓存：

```ts
// useScanner.ts —— queryFn 返回空，真正的更新全靠 setQueryData
const { data } = useQuery({
  queryKey: ["scanner"],
  queryFn: async () => EMPTY,
  initialData: EMPTY,
  staleTime: Infinity,
})

const onMsg = useCallback((msg) => {
  if (msg.type === "scanner_batch" && msg.rows) {
    queryClient.setQueryData(["scanner"], group(msg.rows))
  }
}, [queryClient])
```

这么做换来四件事：

1. **多个组件读同一份数据**，不用自己做状态提升
2. **HTTP 快照 + WS 增量天然融合**：详情页先 `fetch /tokens/:id` 拿全量，WS 再 `setQueryData` 打补丁，两者是同一个 key
3. **结构共享**：`setQueryData` 默认走 `replaceEqualDeep`，没变的子对象沿用旧引用 —— 这是下游 `React.memo` 能生效的前提
4. **DevTools 能直接看缓存**

两个具体例子：

```ts
// useTokenTrades.ts —— 往列表头插，去重 + 截断，不让它无限涨
queryClient.setQueryData(["trades", id], (prev = []) => {
  if (prev.some((t) => t.id === row.id)) return prev   // 幂等：重连重放时不会插重复
  return [row, ...prev].slice(0, 400)
})

// useTokenTicker.ts —— 价格没变就原样返回 prev，连一次重渲染都省掉
queryClient.setQueryData(["token", id], (prev) => {
  if (!prev) return prev
  const price = Number(msg.price ?? msg.close ?? prev.price)
  if (price === prev.price) return prev
  return { ...prev, price, mcap: prev.mcap * (price / Math.max(prev.price, 1e-12)) }
})
```

「**返回 prev 本身 = 不更新**」这个技巧很好用，是最省的一种短路。

### 什么时候需要合批（本项目还没做）

现在 mock 的推送频率（扫链约 1s 一批、成交约 0.4s 一条）用不上。真盘如果一秒几百条，就要在 `feed` 和 Query 之间加一层缓冲：

```ts
// 思路：消息先进队列，rAF 里一次性 flush，一帧最多更新一次
let queue = []
let scheduled = false
function push(msg) {
  queue.push(msg)
  if (scheduled) return
  scheduled = true
  requestAnimationFrame(() => {
    scheduled = false
    const batch = queue; queue = []
    queryClient.setQueryData(key, (prev) => merge(prev, batch))
  })
}
```

要点：**按帧合批，而不是按条数或定时器**。屏幕一帧只能画一次，一帧内更新 10 次和更新 1 次，用户看到的完全一样。
再极端一点可以「丢中间帧」——行情只关心最新值，中间那些没人看得见。

---

## 6. 连接质量指示灯

`useNetStats` 把两个数合成一个状态：

```ts
const [ms, setMs] = useState(() => feed.getLatency())
useEffect(() => feed.onLatency(setMs), [])      // 延迟来自 WS ping/pong
```

FPS 用 rAF 自己数：

```ts
const loop = (now: number) => {
  frames += 1
  if (now - last >= 1000) {
    const next = Math.round((frames * 1000) / (now - last))
    setFps((prev) => (Math.abs(prev - next) >= 2 ? next : prev))  // 差值小就不 setState
    frames = 0; last = now
  }
  raf = requestAnimationFrame(loop)
}
```

两个细节：

- **抖动过滤**：帧率天然在 59/60/61 之间跳，每秒都 setState 是自己给自己添乱。差 2 帧以内不更新。
- **切后台就停**：监听 `visibilitychange`，标签页隐藏时 `cancelAnimationFrame`。后台标签页的 rAF 本来就会被节流到几乎不跑，但显式停掉更干净。

分级和配色：

| 条件 | 级别 | 颜色 |
|---|---|---|
| 断线 / 还没测到 | 离线 | 红 |
| `ms > 300` 或 `fps < 25` | 拥堵 | 橙 |
| `ms > 120` 或 `fps < 45` | 一般 | 黄 |
| 其余 | 流畅 | 绿 |

**注意 ms 和 fps 是两回事**：ms 差是网络/后端的问题，fps 差是自己前端的问题。放在一起显示，出问题时一眼能分清该查哪边。

组件本身用 `memo` 包住，且**采样逻辑全部关在组件内部**——它每秒重渲染一次，不能让这个节奏波及底栏其它按钮。

---

## 7. 排查清单

| 现象 | 先查这里 |
|---|---|
| 页面不更新，但状态显示 live | 重连后**漏了重放订阅**；或者 `onmessage` 里抛过异常 |
| 后端看到大量闪断 | 连接生命周期被绑在组件上了（StrictMode / 切页） |
| 后端重启后雪崩 | 重连没有退避，或者有退避但**没加抖动** |
| 断网恢复后要等几十秒 | 没有心跳超时检测，在等 TCP 超时 |
| 明明只订了一个币，却收到别人的数据 | `channelOf` 的映射或后端扇出有问题 |
| 数据对但页面卡 | 问题不在 WS，在渲染层 → 看 `01-nextjs-性能与工程化.md` 第三部分 |
| 切回标签页瞬间卡一下 | 后台堆积的消息一次性涌入，需要合批 / 丢帧 |
