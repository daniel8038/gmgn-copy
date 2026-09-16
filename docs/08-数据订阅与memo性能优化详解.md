# 数据订阅 + memo：性能优化详解

这份文档专门讲一件事：**WebSocket 把数据推进来之后，怎么让 React 尽量少重渲染。**

如果你看 `07-性能优化总览.md` 里「订阅下沉」「结构共享」「memo」那几段觉得跳得太快，
按这份的顺序读：先懂 React 为什么会重渲染 → 懂 memo 需要什么 → 懂 Query 在中间干什么 →
再看项目里两个完整例子（首页扫链、详情页行情）。

对应代码：

```
src/components/providers.tsx          QueryClient 默认配置（结构共享）
src/hooks/useScanner.ts               首页：WS → 缓存 → 三列卡片
src/hooks/useTokenTicker.ts           详情页：拆成 Sync / Ticker / Meta 三个 hook
src/components/token/TokenWorkspace.tsx   工作台只读 meta，不订阅价格
src/components/token/TokenHeader.tsx      叶子自己订阅价格
src/components/scanner/TokenCard.tsx      memo + 结构共享
src/components/scanner/TokenColumn.tsx
src/components/token/TokenTape.tsx        稳定引用 + memo
```

---

## 1. 先搞懂：React 什么时候会重渲染？

React 组件会在这些情况下重新执行（re-render）：

1. **自己的 state 变了**（`useState` / `useReducer`）
2. **自己的 props 变了**（父组件传下来的值变了）
3. **Context 变了**（自己 `useContext` 的那个值变了）
4. **父组件重渲染了**（默认会带着所有子组件一起重渲染，除非子组件被 memo 拦住）

重点：**父组件重渲染，子组件默认也会重渲染**，哪怕子组件的 props 其实没变。

```
TokenWorkspace 重渲染
  ├─ TokenHeader      ← 跟着重渲染
  ├─ TvChart          ← 跟着重渲染（很贵！）
  ├─ TokenTape        ← 跟着重渲染
  └─ TradePanel       ← 跟着重渲染
```

详情页每 120ms 推一条 bar，大约 **每秒 8 次价格更新**。
如果工作台顶层订阅了完整行情，就是 **每秒 8 次整页重渲染**——图表、成交表、挂单面板全跟着动，
而它们里大部分根本不在乎「价格从 91476 变成 91477」。

---

## 2. memo 是什么？它到底拦什么？

`React.memo(组件)` 的意思是：

> 父组件重渲染时，**先比一下 props**。如果每个 prop 都和上次一样，就**跳过**这个组件的重渲染。

「一样」用的是 **浅比较（shallow compare）**：

```ts
// React 内部大致等价于：
function shallowEqual(a, b) {
  if (Object.is(a, b)) return true
  // 对象/数组：比的是「引用」是不是同一个，不会递归比里面的字段
}
```

### 2.1 例子：memo 能拦住的情况

```tsx
// 父组件每秒重渲染，但 row 引用没变
<TokenCard row={rowA} quote="mcap" showKol={true} />

// TokenCard 包了 memo → 跳过
```

### 2.2 例子：memo 拦不住的情况

```tsx
// 每次父组件渲染都造一个新对象
<TokenCard row={{ ...rowA }} quote="mcap" showKol={true} />

// memo 比较：上次的 row !== 这次的 row → 必须重渲染
```

```tsx
// 每次渲染都造一个新函数
<VirtualRows renderRow={(row) => <ActivityRow row={row} />} />

// memo 拦不住 VirtualRows 内部的行，因为 renderRow 引用每次都变
```

**结论：memo 不是魔法。** 它只在你传给它的 props **引用稳定** 时才有用。

---

## 3. TanStack Query 在中间扮演什么角色？

可以把 Query 理解成 **React 外面的一个数据仓库（缓存）**：

```
WebSocket 推送
      ↓
setQueryData（写进缓存）
      ↓
useQuery（从缓存读）  ← 只有「订阅了这份数据的组件」会收到通知
      ↓
组件重渲染
```

和「直接在组件里 `useState` + WS 回调里 `setState`」相比，Query 多了几件事：

| 能力 | 作用 |
|---|---|
| **按 key 存数据** | `["token", "tok_0"]` 全站一份，多个组件读同一份 |
| **结构共享** | 新数据和旧数据逐层比对，没变的子对象保留旧引用 |
| **`select`** | 只从缓存里「切」出你关心的字段再交给组件 |
| **`staleTime`** | 短时间内多个组件挂载，不会各发一次 HTTP |

**性能优化的核心思路**：

1. **写**：WS 只负责 `setQueryData` 更新缓存
2. **读**：只有真正要显示这份数据的**叶子组件**才 `useQuery`
3. **引用**：靠结构共享 + 稳定写法，让 memo 能拦住

---

## 4. 结构共享：memo 能生效的地基

在 `providers.tsx` 里：

```ts
structuralSharing: true,   // 默认就是 true，别关
```

### 4.1 它做什么？

每次 `setQueryData` 写入新数据时，Query 会用 `replaceEqualDeep` 把**新对象和旧对象逐层比对**：

- 某个字段内容没变 → **继续用旧对象/旧数组的引用**
- 某个字段变了 → 用新值，但**没变的兄弟字段**仍可能保留旧引用

### 4.2 用扫链页举例

一批推送 36 个 token，只有 3 个价格变了：

```
旧缓存 rows: [row0, row1, row2, ... row35]   // 每个 row 是一个对象引用
新数据       [row0, row1', row2, ... row35]  // 只有 row1 变了

结构共享之后：
  row0  → 还是旧引用 ✓
  row1  → 新引用（价格变了）
  row2~35 → 还是旧引用 ✓
```

于是 `TokenCard` 收到 props 时：

```tsx
<TokenCard row={row0} ... />   // row === 上次的 row → memo 跳过
<TokenCard row={row1} ... />   // row !== 上次的 row → 重渲染（应该渲）
<TokenCard row={row2} ... />   // memo 跳过
...
```

**33 张卡跳过重渲染，3 张更新。** 这就是「结构共享 + memo」配合的第一层。

### 4.3 如果关掉结构共享会怎样？

每次 `setQueryData` 整个 `rows` 数组和所有 row 对象全是新引用 →
**36 张卡每张都重渲染**，memo 完全失效。

---

## 5. 详情页：订阅下沉（三个 hook）

文件：`src/hooks/useTokenTicker.ts`、`TokenWorkspace.tsx`、`TokenHeader.tsx`

### 5.1 错误写法（容易理解，但性能差）

```tsx
function TokenWorkspace({ id }) {
  const { data: token } = useTokenTicker(id)   // ← 订阅了完整行情（含 price）

  return (
    <>
      <TokenHeader token={token} />
      <TvChart supply={token.mcap / token.price} ... />   // 图表其实不需要 price
      <TokenTape tokenId={id} />
      <TradePanel id={id} ... />
    </>
  )
}
```

数据流：

```
WS 推 price
  → useTokenTicker 的 useQuery 收到通知
  → TokenWorkspace 重渲染
  → TokenHeader / TvChart / TokenTape / TradePanel 全部重渲染
```

图表 `TvChart` 包了 `memo`，但父组件一渲，子组件默认还是要渲——
除非 props 引用全没变。而 `token` 对象每次 tick 都是新的，`supply` 浮点也算出来新值，
**图表每秒被无意义地重渲染 8 次**。

### 5.2 正确写法：拆成三个 hook

```ts
useTokenTickerSync(id)   // 只写缓存，自己不 useQuery → 不会引起重渲染
useTokenTicker(id)       // 读完整行情 → 给要显示价格的组件
useTokenMeta(id)         // select 出静态字段 → 给图表等工作台
```

#### `useTokenTickerSync` —— 只写，不读

```ts
export function useTokenTickerSync(id: string) {
  const queryClient = useQueryClient()
  const onMsg = useCallback((msg) => {
    queryClient.setQueryData(["token", id], (prev) => {
      if (price === prev.price) return prev   // 没变就返回旧引用，连通知都不发
      return { ...prev, price, mcap: ... }
    })
  }, [id, queryClient])
  useFeedChannel(`token:${id}`, onMsg)
  // 注意：这里没有 useQuery！
}
```

挂在 `TokenWorkspace` 上：**WS 消息照样进缓存，但这个组件不会因为价格变而重渲染。**

#### `useTokenTicker` —— 谁显示价格，谁用

```ts
export function useTokenTicker(id: string) {
  return useQuery(tokenQuery(id))   // 完整 TokenRow，含 price / mcap
}
```

只在 `TokenHeader`、`TradePanel` 这类**真正要画价格**的叶子里调用。

#### `useTokenMeta` —— 只要不变的字段

```ts
export function useTokenMeta(id: string) {
  return useQuery({
    ...tokenQuery(id),
    select: (t): TokenMeta => ({
      id: t.id,
      name: t.name,
      symbol: t.symbol,
      contract: t.contract,
      supply: Math.round(t.mcap / Math.max(t.price, 1e-12)),
    }),
  })
}
```

`select` 的结果**也走结构共享**。价格 tick 时：

- 底层 `TokenRow` 变了（price、mcap 变）
- 但 `select` 出来的 `{ id, name, symbol, contract, supply }` 如果内容一样 → **返回上次的 meta 引用**
- `useTokenMeta` 的订阅者**不会重渲染**

### 5.3 工作台现在的结构

```tsx
// TokenWorkspace.tsx
export function TokenWorkspace({ id }) {
  useTokenTickerSync(id)                    // 写缓存，不触发本组件重渲染
  const { data: meta } = useTokenMeta(id)   // 只有 meta 真变才重渲染（很少）

  return meta && <TokenBody key={meta.id} meta={meta} />
}

function TokenBody({ meta }) {
  return (
    <>
      <TokenHeader id={meta.id} />          // 内部自己 useTokenTicker
      <TvChart supply={meta.supply} ... />    // props 稳定，memo 有效
      <TokenTape tokenId={meta.id} />
      <TradePanel id={meta.id} ... />         // 内部自己 useTokenTicker
    </>
  )
}
```

数据流（价格 tick 时）：

```
WS 推 price
  → useTokenTickerSync 写缓存
  → useTokenTicker 的订阅者：TokenHeader、TradePanel 重渲染 ✓（它们要显示价格）
  → useTokenMeta：select 结果没变 → TokenWorkspace / TokenBody 不重渲染 ✓
  → TvChart：props 没变 → memo 跳过 ✓
  → TokenTape：不订阅 token 价格 → 不动 ✓
```

**口诀：谁显示，谁订阅。中间层只负责把数据搬进缓存。**

### 5.4 那个 `Math.round(supply)` 是干什么的？

```ts
supply: Math.round(t.mcap / Math.max(t.price, 1e-12))
```

数学上 `mcap / price` 应该恒定（供给不变），但 JavaScript 浮点除法每次差一点点：

```
tick1: mcap/price = 1000000.0000001
tick2: mcap/price = 1000000.0000002   // 肉眼一样，但 !== 上次
```

不取整的话，结构共享认为 `supply` 每次都变 → `useTokenMeta` 每次 tick 都通知 →
`TokenBody` 重渲染 → `TvChart` 的 `supply` prop 变 → **memo 失效**。

取整后 supply 稳定，这是**专门为了骗过浅比较、让结构共享能命中**的技巧。

---

## 6. 首页扫链：分组写进缓存，而不是 `useMemo`

文件：`src/hooks/useScanner.ts`、`TokenColumn.tsx`、`TokenCard.tsx`

### 6.1 数据结构

```ts
type ScannerData = {
  rows: TokenRow[]                              // 全部 36 行
  byStatus: {
    new: TokenRow[]
    soon: TokenRow[]
    graduated: TokenRow[]
  }
}
```

页面三列：

```tsx
<TokenColumn title="新创建" rows={byStatus.new} ... />
<TokenColumn title="即将打满" rows={byStatus.soon} ... />
<TokenColumn title="已开盘" rows={byStatus.graduated} ... />
```

`TokenColumn` 和 `TokenCard` 都包了 `memo`。

### 6.2 错误写法：渲染时 `useMemo` 分组

```tsx
function useScanner() {
  const { data } = useQuery({ queryKey: ["scanner"], ... })

  const byStatus = useMemo(() => {
    const g = { new: [], soon: [], graduated: [] }
    for (const row of data.rows) g[row.status].push(row)
    return g
  }, [data.rows])

  return { byStatus }
}
```

问题：`useMemo` 的结果**不经过 Query 的结构共享**。

即使「已开盘」那一列 20 行完全没变，`useMemo` 每次也会 `push` 出一个**新数组**：

```
byStatus.graduated 上次 → [rowA, rowB, ...]  引用 #1
byStatus.graduated 这次 → [rowA, rowB, ...]  引用 #2  （内容一样，但不是同一个数组！）
```

`TokenColumn` 的 memo 比较 `rows !== 上次的 rows` → **整列重渲染**，20 张卡全渲。

### 6.3 正确写法：在 `setQueryData` 里分组

```ts
const onMsg = useCallback((msg) => {
  if (msg.type === "scanner_batch" && msg.rows) {
    queryClient.setQueryData(["scanner"], group(msg.rows))
  }
}, [queryClient])

function group(rows: TokenRow[]): ScannerData {
  const byStatus = { new: [], soon: [], graduated: [] }
  for (const row of rows) byStatus[row.status]?.push(row)
  return { rows, byStatus }
}
```

`setQueryData` 写入后会走结构共享：

- 「新创建」列如果一行都没变 → **`byStatus.new` 数组引用不变**
- `TokenColumn` memo：`rows === 上次的 rows` → **整列跳过**

只有真正有行变动的那一列会重渲染，且列内只有引用变了的 `TokenCard` 会渲。

### 6.4 和详情页的对比

| | 详情页 | 首页扫链 |
|---|---|---|
| 问题 | 父组件不该订阅 price | 三列不该因为无关列变动而全渲 |
| 手段 | 拆 hook + `select` | 写缓存时分组 + 结构共享 |
| memo 拦谁 | `TvChart` 等 | `TokenColumn` / `TokenCard` |

---

## 7. 稳定引用：memo 的燃料

即使结构共享做对了，还有几种写法会把 memo 打穿：

### 7.1 空数组默认值

```tsx
// ❌ 每次渲染都是新数组
const list = trades.data ?? []

// ✅ 模块级常量，永远是同一个引用
const EMPTY: never[] = []
const list = trades.data ?? EMPTY
```

`TokenTape.tsx` 里就这么写的。

### 7.2 内联函数 / 内联对象

```tsx
// ❌ 每次新函数
<VirtualRows renderRow={(row) => <ActivityRow row={row} />} />

// ✅ 提到模块级
const renderTrade = (row: TradeRow) => <ActivityRow row={row} />
<VirtualRows renderRow={renderTrade} getKey={tradeKey} />
```

### 7.3 `useCallback` 包住 WS 回调

```ts
// useFeed.ts 的 effect 依赖 onMsg
useEffect(() => feed.subscribe(channel, onMsg), [channel, onMsg])
```

`onMsg` 不包 `useCallback` → 每次渲染新函数 → effect 反复退订/重订 →
额外开销 + 可能丢消息。

---

## 8. 串起来：一次价格 tick 的完整旅程（详情页）

```
1. mock-ws 每 120ms 推 { type: "bar", id: "tok_0", close: 91477, ... }

2. feed.subscribe("token:tok_0") 的回调触发
   → useTokenTickerSync 里的 onMsg

3. queryClient.setQueryData(["token", "tok_0"], updater)
   → 新 TokenRow：price 变了，mcap 按比例变
   → 结构共享：和旧对象合并

4. Query 通知所有订阅 ["token", "tok_0"] 的 useQuery：
   ├─ useTokenTicker（TokenHeader 内）     → 重渲染，更新价格文字 ✓
   ├─ useTokenTicker（TradePanel 内）      → 重渲染 ✓
   └─ useTokenMeta（TokenWorkspace 内）
        → select 跑一遍：id/name/symbol/contract/supply 没变
        → 返回旧 meta 引用 → 不重渲染 ✓

5. TokenBody 没重渲染 → TvChart props 不变 → memo 跳过 ✓

6. 图表里的 K 线：datafeed 通过 getSupply() 读 ref，不经过 React，照常更新 ✓
```

---

## 9. 串起来：一批 scanner_batch 的完整旅程（首页）

```
1. mock-ws 每 120ms 推 36 行 scanner_batch

2. useScanner 的 onMsg → setQueryData(["scanner"], group(rows))

3. 结构共享：
   - rows 数组：可能新引用（顶层变了）
   - 但其中 33 个 row 对象：旧引用
   - byStatus.new：若这列无变动 → 旧数组引用
   - byStatus.soon：若 2 行变了 → 新数组，但只有 2 个 row 是新引用

4. useScanner 的 useQuery 通知 ScannerBoard 重渲染（它订阅了 scanner）

5. ScannerBoard 重渲染 → 三个 TokenColumn 收到 props
   ├─ byStatus.new 引用未变 → TokenColumn memo 跳过 → 0 张卡渲
   ├─ byStatus.soon 引用变了 → TokenColumn 重渲染 → 只有 row 引用变了的 TokenCard 渲
   └─ byStatus.graduated 未变 → 跳过

6. TickerBar 也订阅 rows，会重渲染，但它很轻；且 TokenCard 各自 memo
```

---

## 10. 自己怎么验证？

### 10.1 React DevTools → Highlight updates

1. 打开 DevTools → Components → 右上角齿轮 → **Highlight updates when components render**
2. 进详情页 `/token/tok_0`，看价格跳时：
   - **应该闪**：顶栏价格、右侧交易面板
   - **不应该闪**：图表区域大块、下方成交表（除非有新成交）
3. 进首页，看扫链推送时：
   - **应该闪**：少数几张 TokenCard
   - **不应该闪**：整屏所有卡一起闪

### 10.2 临时 log

在 `TokenBody` 和 `TokenHeader` 里各加一行：

```tsx
console.log("TokenBody render")
console.log("TokenHeader render")
```

价格 tick 时应该只有 Header 在刷，Body 不应刷。

---

## 11. 常见误区 FAQ

### Q1：包了 memo 为什么还是全渲？

按顺序查：

1. props 是不是每次新对象/新数组/新函数？
2. 结构共享有没有被关掉？
3. 派生数据是不是在渲染时 `useMemo` 而不是写缓存时做？
4. 浮点 / `Date.now()` 是不是让「其实没变」的值每次 !== 上次？

### Q2：memo 和 useMemo 有什么区别？

| | React.memo | useMemo |
|---|---|---|
| 包谁 | 整个组件 | 一个计算值 |
| 拦什么 | 父组件重渲染 | 重复计算 |
| 和 Query 关系 | 需要稳定 props 引用 | **不能替代** Query 的结构共享 |

### Q3：能不能在顶层用一个 Context 存行情，下面 memo？

可以，但 Context **一变，所有 `useContext` 的组件都会重渲染**，memo 拦不住 Context 消费者。
所以行情这种高频字段不适合放 Context，适合 Query + 叶子订阅。

### Q4：`useTokenTickerSync` 和直接在 WS 回调里 setState 有啥区别？

Sync 写的是 **Query 缓存**，好处：

- 多个组件读同一份，不用层层 props 传递
- 结构共享 + select 可以精细控制「谁该重渲染」
- 和 HTTP 首屏快照共用同一个 key，数据一致

### Q5：先做 memo 还是先做订阅下沉？

**先订阅下沉 + 结构共享，最后 memo。**

顺序反了会出现：memo 全加了，但 props 每次还是新的，白包一层。

推荐顺序（和 `07` 文档 §9 一致）：

1. Highlight updates 看谁在闪
2. 订阅下沉 / select
3. 写缓存时派生 + 稳定引用
4. 再加 memo

---

## 12. 一张图总结

```
                    ┌─────────────────────────────────┐
                    │     TanStack Query 缓存          │
                    │  key: ["scanner"] / ["token",id] │
                    │  structuralSharing: true          │
                    └────────────▲───────────┬──────────┘
                                 │           │
                          setQueryData    useQuery / select
                                 │           │
                    ┌────────────┴───┐   ┌───┴────────────────┐
                    │ WS 回调         │   │ 谁订阅，谁重渲染      │
                    │ useFeedChannel  │   │                     │
                    │ + useCallback   │   │ TokenHeader (价格)  │
                    └────────────────┘   │ TradePanel (价格)   │
                                         │ TokenWorkspace (meta)│
                                         │ ScannerBoard (scanner)│
                                         └──────────┬───────────┘
                                                    │
                                          props 引用稳定？
                                                    │
                                                    ▼
                                            React.memo
                                            TokenCard / TvChart / ...
                                            跳过无关重渲染
```

---

## 13. 相关文档

- 全项目性能清单（含本节索引）：`07-性能优化总览.md` §2、§3
- Next.js 运行时优化原文：`01-nextjs-性能与工程化.md` §3
- WebSocket 如何进缓存：`02-websocket-封装与使用.md`
