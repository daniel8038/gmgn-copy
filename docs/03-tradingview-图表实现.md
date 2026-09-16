# TradingView Charting Library 实现笔记

对应代码：

```
src/components/token/TvChart.tsx      React 容器：widget 生命周期、尺寸、换品种
src/lib/tv/loadChartingLibrary.ts     脚本加载（单飞）
src/lib/tv/createDatafeed.ts          Datafeed：历史、实时、标记
src/lib/tv/chartView.ts               显示层状态：价格/市值、USD/BNB、乘数、pricescale
src/lib/tv/mountChartHeader.ts        把自定义开关注入图表自带顶栏
src/lib/tv/resolution.ts              周期字符串 → 毫秒
src/lib/tv/limitOrder.ts              假限价单：类型、USD ↔ 图表价换算
src/components/token/VSplit.tsx       图表/成交表的可拖分栏（见 06 号文档）
mock-ws/server.mjs                    /klines、/marks + WS 的 bar / mark
```

先说清楚一件事：**GMGN 上那些「价格/市值」「USD/BNB」「KOL 头像」开关，都不是 Charting Library 自带的功能。**
底层就是官方库 + 一套自己实现的 datafeed，所有花样都是在 datafeed 和 Marks API 上做出来的。

---

## 1. 库从哪来、怎么加载

Charting Library 不在 npm 上（要申请授权），是一个解压到 `public/charting_library/` 的文件夹。所以加载方式是插 `<script>`，不是 import。

```ts
let loading: Promise<void> | null = null

export function loadChartingLibrary() {
  if (window.TradingView?.widget) return Promise.resolve()   // 已加载
  if (loading) return loading                                 // 正在加载：复用同一个 Promise
  loading = new Promise((resolve, reject) => { /* 插 script */ })
  return loading
}
```

这个模式叫 **single-flight（单飞）**：同时有多个调用方时只发一次请求，其余的等同一个 Promise。
失败时记得把 `loading` 置回 `null`，否则重试永远拿到那个已 reject 的 Promise。

配套工程化（见 `next.config.ts`）：给 `/charting_library/:path*` 配 `Cache-Control: immutable`。这个库有几 MB、上百个 chunk，默认的弱缓存等于每次刷新都要协商一遍。

React 这边用 `next/dynamic` 把 `TvChart` 整个拆成独立 chunk，`ssr: false`：它必须摸 `window`，而且只有详情页用得上。

---

## 2. Widget 的生命周期

```ts
const widget = new window.TradingView.widget({ symbol, interval: "1S", container, datafeed, ... })
await widget.headerReady()          // 顶栏 DOM 就绪 → 才能 createButton
widget.onChartReady(() => {         // 图表就绪 → 才能 activeChart()
  chartRef.current = widget.activeChart()
})
// 卸载
widget.remove()
host.innerHTML = ""
```

**两个 ready 不是一回事**，顺序也不能换：`headerReady` 只保证顶栏能插按钮，`onChartReady` 才保证 `activeChart()` 可用。

`TvChart` 里用 `disposed` 标志位挡住异步竞态：

```ts
let disposed = false
const boot = async () => {
  await loadChartingLibrary()
  if (disposed || !hostRef.current) return     // 组件已经卸载了，别再建 widget
  ...
}
return () => { disposed = true; widgetRef.current?.remove(); host.innerHTML = "" }
```

没有这个守卫，快速切换 token 时会留下孤儿 widget（还在跑、还在订阅 WS）。

### 建 widget 的 effect 依赖只有 `[tokenId, symbol]`

这是整个组件最重要的设计决定。**重建 widget 很贵**（重新加载 iframe、重新拉历史、丢掉用户的缩放和指标）。所以除了换币，任何 props 变化都不能重建。

其它 props 用 ref 镜像进去：

```ts
const viewRef = useRef(view)
const scaleRef = useRef({ supply, bnbUsd })
const onViewChangeRef = useRef(onViewChange)
viewRef.current = view                   // 每次渲染同步一下
scaleRef.current = { supply, bnbUsd }
onViewChangeRef.current = onViewChange

// datafeed 拿到的是 getter，不是当时的值
datafeed: createDatafeed({
  getView: () => viewRef.current,
  getSupply: () => scaleRef.current.supply,
  getBnbUsd: () => scaleRef.current.bnbUsd,
})
```

**传 getter 而不是值**，datafeed 就永远读得到最新状态，又不需要重建。这个技巧在对接任何命令式第三方库时都适用。

---

## 3. Datafeed：库要求你实现的那套接口

```
onReady(cb)                                     告诉库支持哪些周期、支不支持 marks
resolveSymbol(name, onResolve, onError)         品种元信息：pricescale、session、时区
getBars(symbolInfo, resolution, periodParams, onResult, onError)   历史 K 线
subscribeBars(symbolInfo, resolution, onTick, guid)                订阅实时
unsubscribeBars(guid)                                              退订
getMarks(symbolInfo, from, to, onDataCallback)                     K 线上的圆点/头像
```

### 3.1 时间单位：最容易踩的坑

库里三套单位混着用，记牢：

| 位置 | 单位 |
|---|---|
| `getBars` 的 `periodParams.from` / `to` | **秒** |
| 返回给库的 `bar.time` | **毫秒** |
| `getMarks` 的 `from` / `to`，以及 mark 的 `time` | **秒** |

代码里两个转换函数就是干这个的：

```ts
function toMs(ts: number)     { return ts < 1e12 ? ts * 1000 : ts }
function toUnixSec(ts: number){ return ts > 1e12 ? Math.floor(ts / 1000) : ts }
```

搞错的典型症状：K 线全挤在 1970 年，或者图上一根都不显示。

### 3.2 `countBack` 优先于 `from`

```ts
// createDatafeed.ts
const bars = await fetchKlines(tokenId, resolution, periodParams.from, periodParams.to, periodParams.countBack)
```

库请求历史时会同时给 `from/to` 和 `countBack`（「我要 N 根」）。**`countBack` 优先**：切周期或者往左拖的时候，`from` 经常落在一段没有数据的区间，只按时间过滤会返回空数组，图上就出现空洞或者「no data」。

后端对应处理（`aggregateBars`）：先按时间段取；如果不够 `countBack` 根，就放宽成「`to` 之前的所有数据」再取最后 N 根。

### 3.3 空数据要显式说

```ts
if (!bars.length) { onResult([], { noData: true }); return }
```

不给 `noData: true`，库会以为还有更早的数据，往左拖时无限重复请求。

---

## 4. 一套 K 线画四种 Y 轴（价格/市值 × USD/BNB）

**绝对不要存四套 K 线。** 底层永远只有一种真实价格（这里是 USD 单价），显示层只是乘一个数：

| 显示 | 乘数 |
|---|---|
| 价格 / USD | `1` |
| 价格 / BNB | `1 / bnbUsd` |
| 市值 / USD | `supply`（= `mcap / price`） |
| 市值 / BNB | `supply / bnbUsd` |

```ts
// chartView.ts
export function scaleMultiplier(view, supply, bnbUsd) {
  const axis = view.yAxis === "mcap" ? supply : 1
  const ccy = view.quote === "bnb" ? 1 / Math.max(bnbUsd, 1e-9) : 1
  return axis * ccy
}
```

OHLC 四个值全乘，volume 不动。

### 4.1 把模式编进 ticker

切换时**不重建 widget**，调 `setSymbol`：

```ts
export function chartSymbol(tokenId, view) {
  return `${tokenId}.${view.yAxis}.${view.quote}`     // 例：tok_1.mcap.bnb
}
```

为什么要编进 ticker 而不是存在外部变量里：`setSymbol` 会触发库重新调 `resolveSymbol` 和 `getBars`，而这两个回调**只拿得到 symbol 字符串**。把模式编进去，它们才能解析出当前该乘多少、`pricescale` 该给多少。

```ts
function viewFromSymbol(symbolName: string, fallback: ChartView): ChartView {
  const parsed = parseChartSymbol(symbolName)
  return { ...fallback, yAxis: parsed.yAxis, quote: parsed.quote }
}
```

⚠️ **分隔符不能用 `|` 或 `/`**：库会把带 `/` 的 ticker 当外汇对解析，`|` 在某些版本里是保留字符。这里用 `.`。

### 4.2 pricescale 必须跟着换

```ts
export function pricescaleFor(view) {
  if (view.yAxis === "mcap") return 100              // 市值：两位小数够了
  return view.quote === "bnb" ? 1_000_000_000 : 100_000_000   // 单价：meme 币要很多位
}
```

`pricescale` 是「1 单位价格分成多少份」，决定 Y 轴显示几位小数。市值用 `1e8` 会显示一堆没意义的零；meme 单价用 `100` 会全部显示成 `0.00`。

### 4.3 切换时保住用户的视野

```ts
const range = chart.getVisibleRange()          // 先记下来
chart.setSymbol(next, () => restoreRange(chart, range))   // 数据回来再恢复

function restoreRange(chart, range) {
  if (range && range.from > 0 && range.to > range.from) {
    void chart.setVisibleRange(range).finally(() => fitPriceScale(chart))
    return
  }
  fitPriceScale(chart)
}

function fitPriceScale(chart) {
  chart.getPanes()[0]?.getMainSourcePriceScale()?.setAutoScale(true)
}
```

- 不恢复 `visibleRange`：秒级图历史不够长，换完轴会看起来像跳空
- 不 `setAutoScale(true)`：价格量级（`0.0000123`）和市值量级（`1234567`）差十几个数量级，Y 轴直接飞出画面

### 4.4 实时 tick 必须用同一套乘数

```ts
subscribers.set(listenerGuid, {
  resolution, onTick,
  view: viewFromSymbol(symbolInfo.ticker ?? symbolInfo.name ?? tokenId, ctx.getView()),
  last: last ? { ...last } : undefined,
})
```

每个订阅者记住**自己**那份 view。否则会出现「历史是市值、最新一根是价格」，图表末端突然掉到地板上。

---

## 5. 秒级 K 线

### 5.1 开关和周期表示

```ts
enabled_features: ["seconds_resolution"],
interval: "1S",
supported_resolutions: ["1S","5S","15S","30S","1","5","15","60","240","D"]
```

⚠️ **`"1"` 是 1 分钟，`"1S"` 才是 1 秒。**

```ts
// resolution.ts
export function resolutionToMs(res: string) {
  const u = res.toUpperCase()
  if (u === "D" || u === "1D") return 86_400_000
  if (u.endsWith("S")) return (Number.parseInt(u, 10) || 1) * 1000     // 秒
  return (Number.parseInt(u, 10) || 1) * 60_000                        // 分
}
```

### 5.2 把 1s 推送折进当前周期

后端每 120ms 推一条 `bar`（就是最新那根 1s K 线）。前端看的可能是 5S、1m、甚至 1h，所以要在客户端聚合：

```ts
function foldTick(prev: TvBar | undefined, tick: TvBar, resolution: string): TvBar {
  const bucket = resolutionToMs(resolution)
  const time = Math.floor(toMs(tick.time) / bucket) * bucket    // 对齐到桶的左边界
  if (!prev || prev.time !== time) {
    return { time, open: tick.open ?? tick.close, high: ..., low: ..., close: tick.close, volume: ... }
  }
  return {
    time,
    open: prev.open,                                   // open 锁死
    high: Math.max(prev.high, tick.high ?? tick.close),
    low:  Math.min(prev.low,  tick.low  ?? tick.close),
    close: tick.close,                                 // close 一直追最新
    volume: (prev.volume ?? 0) + (tick.volume ?? 0),
  }
}
```

**给库的 `bar.time` 必须是桶的左边界**。时间戳一样 = 更新这根；时间戳变大 = 开新的一根。库就是靠这个判断的。

### 5.3 存「未缩放」的那一根

```ts
const lastUnscaled = new Map<string, TvBar>()   // resolution → 最后一根（原始价格）
```

聚合必须在**原始价格**上做，缩放只在交给库的最后一步。存缩放后的值，换轴之后接着聚合就会串味。
`getBars` 和 `subscribeBars` 都会维护它，所以换轴重新订阅时能接着上一根画，不会跳空。

---

## 6. Marks：K 线上的 KOL 头像和「我的成交」

### 6.1 没有 push 通道，只能 refresh

库提供的是**拉模型**：`getMarks(symbolInfo, from, to, cb)`，没有「推一个新 mark 进去」的 API。
新成交到达时的链路是：

```
WS type=mark  →  datafeed 写进本地 cachedMarks  →  ctx.onMarksChange()
              →  TvChart: chart.refreshMarks()  →  库反过来调 getMarks  →  返回含新点的全量
```

```ts
// createDatafeed.ts
if (msg.type === "mark" && msg.id === tokenId) {
  upsertMark({ ... })      // 按 id upsert，重连重放不会重复
  ctx.onMarksChange?.()    // → chartRef.current?.refreshMarks()
  return
}
```

历史部分在第一次 `getMarks` 时懒加载。这里**存的是 Promise 而不是布尔标志**：

```ts
let marksLoad: Promise<void> | null = null
// ...
marksLoad ??= fetchMarks(tokenId).then((remote) => {
  const seen = new Set(cachedMarks.map((m) => m.id))
  for (const m of remote) if (!seen.has(m.id)) upsertMark(m)
})
await marksLoad
```

用 `let marksReady = false` + `if (!marksReady) { await fetch...; marksReady = true }` 是有 bug 的：
`getMarks` 是异步的，而库在初始化时经常**连续调好几次**（不同时间窗口）。第二次进来时第一次的 `await` 还没回来、
标志还是 `false`，于是又发一次请求。存 Promise 就是前面第 1 节那个 **single-flight** 模式，请求只会有一发，
后到的调用等同一个 Promise。

还有一点容易忽略：`cachedMarks` 是被 WS 一直往里 push 的，页面开几小时就是个纯内存泄漏。所以封了顶：

```ts
const MAX_MARKS = 800
// upsertMark 里
if (cachedMarks.length > MAX_MARKS) cachedMarks.splice(0, cachedMarks.length - MAX_MARKS)
```

丢最老的那批没有副作用——图表只会请求可视区间附近的 mark，滚很远的历史本来也要重新拉。

### 6.2 过滤开关也走 getMarks

「显示 KOL 头像 / 我的成交」这两个勾选不需要动数据，只是在 `getMarks` 里过滤：

```ts
const marks = cachedMarks
  .filter((m) => { const t = toUnixSec(m.time); return t >= fromSec - 2 && t <= toSec + 5 })
  .filter((m) => (m.kind === "kol" ? view.showKol : view.showMine))
  .map(toTvMark)
```

所以切开关时**只调 `refreshMarks()`**，不用 `setSymbol`、更不用重建图：

```ts
useEffect(() => {
  paintHeaderRef.current?.()
  chartRef.current?.refreshMarks()
}, [view.showKol, view.showMine])
```

时间范围两端各放宽几秒，是因为库给的 from/to 和桶边界不总是严丝合缝，卡太死会导致边缘的点闪烁。

### 6.3 mark 对象的字段

```ts
{
  id, time: toUnixSec(m.time),           // 秒！
  color: { border: "#0ecb81", background: "#0ecb81" },
  text: m.text,                           // hover 的气泡文字
  label: m.kind === "mine" ? "我" : "K",  // 圆点里的字
  labelFontColor: "#fff",
  minSize: 24,
  imageUrl: m.kind === "kol" ? avatarUrl(m.seed) : undefined,
  showLabelWhenImageLoaded: m.kind === "mine",
}
```

⚠️ **`imageUrl` 必须同源**。图表跑在 iframe 里，外链头像经常被 CSP 或防盗链拦掉，表现为「圆点在但头像不出来」。
这里统一走 `/api/mock/avatar?seed=xxx`（Next rewrites 代理到 mock 后端，返回 SVG）：

```ts
export function avatarUrl(seed: string) {
  return `/api/mock/avatar?seed=${encodeURIComponent(seed)}`
}
```

另外，mark 要打在**当前默认周期看得见的位置**。默认是 1S 图、屏幕上大概几分钟的跨度，如果把历史 mark 打在一小时前，看起来就像「功能没生效」。mock 里 `markAt(t, offset)` 就是按最近 N 根 1s K 线来放点的。

---

## 7. 自定义顶栏：把开关做进图表里

GMGN 的开关是叠在 K 线顶部的，不是页面上另起一条工具条。实现方式是库的 `createButton`：

```ts
await widget.headerReady()
const btn = widget.createButton({ align: "left", useTradingViewStyle: false })
btn.innerHTML = `<span>显示</span>`
btn.addEventListener("click", ...)
```

四个注意点：

1. **必须在 `headerReady()` 之后**，否则拿不到容器
2. **iframe 里没有 Tailwind**，样式只能写 inline（`mountChartHeader.ts` 里那一堆 `cssText` 就是这个原因）
3. `useTradingViewStyle: false` 才能完全自己控制样式
4. **下拉面板不能待在顶栏里**，见下面 7.1

### 7.1 下拉面板必须挂到 iframe 的 body 上

"显示"那个下拉面板一开始是 `position:absolute` 放在按钮内部的，结果是：
**点按钮毫无反应**——其实 `display` 已经变成 `block` 了，面板也有正常尺寸，
只是被顶栏裁掉了，完全看不见。

顶栏是按「横向滚动的工具条」设计的，按钮到 body 之间有五层裁剪：

```
DIV.group-MBOVGQRI          overflow: hidden
DIV.scrollWrap-wXGVFOC9     overflow: auto hidden  +  contain: content
DIV.wrap-wXGVFOC9           overflow: hidden
DIV.wrapOverflow-wXGVFOC9   overflow: hidden
DIV.overflowWrap-qqNP9X6e   overflow: hidden
```

注意 `scrollWrap` 上那个 `contain: content`——它连 `position: fixed` 都会拦住
（`contain` 会创建新的包含块），所以光把 `absolute` 改成 `fixed` 也救不了，
**必须把节点挪出这棵子树**：

```ts
const doc = showBtn.ownerDocument   // iframe 里的 document
doc.body.appendChild(panel)         // 挂到 body，脱离顶栏的裁剪链

// fixed 定位，坐标每次打开时按按钮的 rect 现算（顶栏能横向滚，位置会变）
const place = () => {
  const r = showBtn.getBoundingClientRect()
  panel.style.top = `${Math.round(r.bottom + 8)}px`
  const left = Math.min(r.left, doc.documentElement.clientWidth - panel.offsetWidth - 8)
  panel.style.left = `${Math.round(Math.max(8, left))}px`
}
const setOpen = (open: boolean) => {
  panel.style.display = open ? "block" : "none"
  if (open) place()    // 必须先 display:block，offsetWidth 才量得到
}
```

这其实就是 React 里 `createPortal` 解决的同一个问题（下拉/弹层要脱离祖先的
`overflow` 和包含块），只不过这里是原生 DOM 版本。

**事件也要挂在 iframe 自己的 `document` 上**。点外面收起来不能用
`document.addEventListener`——那是外层页面的 document，图表里的点击根本传不出来：

```ts
doc.addEventListener("pointerdown", (e) => {
  if (panel.style.display === "none") return
  const target = e.target as Node | null
  // 面板已经不是按钮的后代了，两个都要放过
  if (target && (showBtn.contains(target) || panel.contains(target))) return
  setOpen(false)
})
// 坐标是打开那一刻算的，布局一变就过期，直接收起来最省事
doc.defaultView?.addEventListener("resize", () => setOpen(false))
```

这两个监听没有手动解绑：`widget.remove()` 会把整个 iframe 文档销毁，监听跟着一起没。
如果挂在外层 document 上就必须自己解绑，否则切币会越积越多。

顺带一提，`mountChartHeader` 里所有节点都改成用 `doc.createElement` 建
（而不是外层的 `document.createElement`）。跨文档 `appendChild` 会自动 adopt、能用，
但显式一点少踩坑。

### 7.2 怎么定位这类「点了没反应」

这个 bug 光看代码看不出来，因为逻辑完全正确。有效的查法是**去问 DOM 实际发生了什么**：

```js
// 在外层页面的控制台跑（iframe 同源，可以直接摸进去）
const d = document.querySelector('iframe').contentDocument
const panel = /* 找到面板 */
panel.style.display            // "block" → 说明点击生效了，问题在可见性
const r = panel.getBoundingClientRect()   // 有正常尺寸 → 不是没渲染
d.elementFromPoint(r.left + r.width / 2, r.top + 12)   // 返回的不是面板 → 被裁了/被盖住
```

`elementFromPoint` 是这类问题的关键工具：**"元素有尺寸"和"元素真的在那儿能点"是两件事**。
返回值不是你的元素，就去查祖先链的 `overflow` / `contain` / `z-index`：

```js
let n = panel, chain = []
while (n && n !== d.documentElement) {
  const cs = d.defaultView.getComputedStyle(n)
  chain.push([n.className, cs.overflow, cs.contain, cs.position, cs.zIndex])
  n = n.parentElement
}
console.table(chain)
```

`mountChartHeader` 返回一个 `paint()` 函数，外部状态变化时调它把按钮的选中态刷新一遍——因为这些按钮是原生 DOM，不在 React 的管辖范围内：

```ts
paintHeaderRef.current = mountChartHeader(widget, () => viewRef.current, (next) => onViewChangeRef.current(next))
// 之后每次 view 变化
paintHeaderRef.current?.()
```

这就是典型的「React 状态 ↔ 命令式 DOM」双向同步：读用 getter，写用 paint。

---

## 8. 尺寸与性能

```tsx
<div className="relative h-full min-h-0 w-full overflow-hidden [contain:strict]">
  <div ref={hostRef} className="absolute inset-0 overflow-hidden" />
</div>
```

- `autosize: true` 让 widget 自己跟容器；但容器必须有**确定高度**，flex 布局里记得 `min-h-0`
- `[contain:strict]` 把图表的布局/绘制和外面隔离：图表内部每秒重绘不会引起外层重排
- `ResizeObserver` 里把 iframe 的样式钉死（`position:absolute; inset:0; max-height:100%`），否则拖动分隔条时 iframe 会短暂溢出，盖住下面的成交表

React 层面还有两件事（细节见 `01-nextjs-性能与工程化.md`）：

- `TvChart` 用 `memo` 包住
- 传给它的 `supply` 必须**稳定**。`supply = mcap / price` 在数学上恒定，但浮点除法每次都差一点点，会让 memo 永远失效。所以在 `useTokenMeta` 的 `select` 里 `Math.round` 了一下。这个坑很隐蔽：功能完全正常，只是每秒白白重渲染八次。

---

## 9. 踩坑清单

| 现象 | 原因 |
|---|---|
| K 线全在 1970 年 / 一根都没有 | 时间单位错了。`getBars` 入参是秒，返回的 `bar.time` 要毫秒 |
| 往左拖无限请求 | 没数据时忘了 `onResult([], { noData: true })` |
| 切周期后中间一段空白 | 忽略了 `countBack`，只按 `from/to` 过滤 |
| 换成市值后图飞出屏幕 | 没有 `setAutoScale(true)` |
| Y 轴显示成 `0.00` 或一堆零 | `pricescale` 没跟着模式换 |
| 最新一根和历史对不上 | 实时 tick 用的乘数和历史不一致 |
| ticker 被当成外汇对 | 分隔符用了 `/` 或 `|` |
| 圆点在、头像不显示 | `imageUrl` 跨域了，要同源 |
| 新成交不出现在图上 | 只写了缓存，忘了 `refreshMarks()` |
| 切个开关整个图重建、闪一下 | 把 view 放进了建 widget 那个 effect 的依赖里 |
| 图表区域每秒疯狂重渲染 | 父组件订阅了价格；或者传下来的 `supply` 浮点漂移 |
| 拖分隔条时 iframe 盖住下面 | 没在 ResizeObserver 里钉死 iframe 样式 |
| 快速切币后有孤儿 widget | 异步 boot 里缺 `disposed` 守卫 |
| 挂单后图上有两条重叠线 | 预览线（draft）没清；应在 `onPlace` 里 `setDraft(null)` |
| 拖限价线时页面卡顿 | `onMoving` 里每帧 `setState`；应只在 `onMove`（松手）提交 React |
| 拖线时线在手里抖 | 没有 `draggingIdRef`，React 旧值把线回写了 |
| 切到市值轴后拖线，线飞走 | 拖动回调闭包捕获了建线时的旧 `mul`，要在回调里重算 |
| 点顶栏"显示"按钮完全没反应 | 面板被顶栏五层 `overflow:hidden` 裁掉了，要挂到 iframe 的 `body` 上（§7.1） |
| 面板改成 `position:fixed` 还是被裁 | 祖先有 `contain: content`，它会创建新的包含块，`fixed` 也拦得住 |
| 图表顶栏下拉面板点外面不收 | 监听挂在外层 `document`，要用 `showBtn.ownerDocument` |
| 开着页面几小时越来越卡 | `cachedMarks` 没封顶，WS 一直往里 push |
| 初始化时 `/marks` 被请求好几次 | 懒加载用了布尔标志，应该存 Promise（single-flight） |

---

## 10. 假限价单（Order Line）

GMGN 图上那条可拖的限价线，用的是 Charting Library 的 **`createOrderLine()`** API（不是 Marks，也不是 Broker API 真下单）。

### 10.1 数据流：React 管状态，图表管线

```
TokenWorkspace（状态中枢）
  orders: LimitOrder[]     ← 已挂单
  draft: LimitDraft|null  ← 预览线（还没点「挂单」）
       │
       ├─ TradePanel     改 side/pay/限价输入 → onDraftChange
       └─ TvChart        createOrderLine 画线，拖线 → onDraftMove / onOrderMove
```

**原则：订单真相在 React，线只是视图。** 图表里不存业务状态，只根据 `orders` + `draft` 同步线条。

相关文件：

| 文件 | 职责 |
|---|---|
| `src/lib/tv/limitOrder.ts` | 类型、`makeDraft` / `createLimitOrder`、颜色、USD ↔ 图表价换算 |
| `src/components/token/TokenWorkspace.tsx` | `orders` / `draft` 状态与回调 |
| `src/components/token/TradePanel.tsx` | 买卖面板、输入框、挂单按钮 |
| `src/components/token/TvChart.tsx` | `syncOrderLines`：创建/更新/删除 Order Line |

### 10.2 两种线：预览 vs 已挂单

| | 预览线 `DRAFT_LINE_ID` | 已挂单（每条 order.id） |
|---|---|---|
| 何时出现 | 选「限价」、填价格/数量 | 点「挂限价买/卖」 |
| 虚线 | `setLineStyle(2)` 虚线 | `setLineStyle(0)` 实线 |
| 取消按钮 | `setCancellable(false)` | `setCancellable(true)`，点 × 撤单 |
| 撤单 | 切市价 / 换币 / 挂单成功后清 draft | `onCancel` 从 `orders` 删除 |

### 10.3 价格单位：一律记 USD 单价

和 K 线底层一致：**内存里只存 `priceUsd`（USD 单价）**。  
切「价格/市值」「USD/BNB」时，用 `scaleMultiplier` 乘到 Y 轴：

```ts
// limitOrder.ts
usdToChartPrice(priceUsd, mul)   // 写进 setPrice
chartPriceToUsd(displayPrice, mul) // 从 getPrice() 读回 USD
```

这样换轴后线还在正确位置，和 `getBars` / `subscribeBars` 同一套乘数。

### 10.4 同步线条：`syncOrderLines`

这是典型的「**声明式 React 状态 → 命令式图表对象**」调和（reconcile）问题，写法和写一个迷你 diff 差不多。

`TvChart` 里用一个 Map 缓存图表对象，**value 不只是线，还带上次刷样式用的 `side`**：

```ts
type LineEntry = { line: OrderLineApi; side: LimitSide }
const linesRef = useRef(new Map<string, LineEntry>())
```

每次同步四步：

1. **摘线**：遍历 Map，`orders`/`draft` 里已经没有的 id（撤单、预览转正式）`line.remove()` 并从 Map 删掉
2. **建线**：新 id 走 `createOrderLine({ disableUndo: true })`，建完立刻绑拖动/撤单回调
3. **刷样式**：只在**建线时**刷一次，或者 `side` 变了再刷
4. **写值**：每次同步只写 `setPrice` + `setQuantity`

第 3、4 步分开是个实打实的优化。以前是一个 `paintLine` 把 15 个 setter 全刷一遍：

```ts
// 一次性的：颜色、虚实、能不能撤，只跟 side 和「是不是预览线」有关
function styleLine(line, side, isDraft) { /* ~15 个 setter */ }

// 每次同步的：只有这两项真的会变
function syncLineValue(line, priceUsd, tokenQty, mul) {
  line.setPrice(usdToChartPrice(priceUsd, mul)).setQuantity(fmtQty(tokenQty))
}
```

**每个 setter 都是一次跨 iframe 调用 + 一次可能的重绘。** 拖一条线的时候把所有线的 15 个属性全刷一遍，纯属白干。
唯一会变的是预览线的 `side`（用户在面板上切买/卖），所以 Map 里记着 `side`，不一样才 `styleLine`。

另外两个关键点：

- **`draggingIdRef`**：正在被拖的线跳过 `setPrice`。不跳过的话，React 状态里的旧值会把手里的线拽回去，表现为抖动
- 换轴（`yAxis` / `quote`）或 `supply` 变化时，effect 会再跑一遍同步，按新 `mul` 重算所有线的 Y 位置

### 10.5 拖动与右侧面板双向同步

**图表 → 面板**

- `onMove`（松手）时 `getPrice()` → `chartPriceToUsd` → `onDraftMove` / `onOrderMove`  
- **不在 `onMoving` 里 setState**：线由 TV 自己跟手（它在自己的 canvas 里重绘，完全不过 React），
  松手才提交一次 React。`onMoving` 里 setState = 每帧一次 re-render + 一轮 diff，拖起来肉眼可见地黏
- `onMoving` 里只做一件事：`draggingIdRef.current = id`，也就是打个"这条线正被人拿着"的标记

**乘数必须在回调触发的那一刻重算**，这是个很隐蔽的闭包坑：

```ts
// ❌ 错：mul 是建线时算的，用户后来切了市值/BNB，这里还在用旧乘数
const readUsd = (line) => chartPriceToUsd(line.getPrice(), mul)

// ✅ 对：回调触发时重新算
const readUsd = (line) =>
  chartPriceToUsd(
    line.getPrice(),
    scaleMultiplier(viewRef.current, scaleRef.current.supply, scaleRef.current.bnbUsd),
  )
```

`bindDrag` 只在建线时绑一次，闭包会把当时的 `mul` 永久捕获。切到市值轴之后拖一下线，
换算回去的 USD 价就会差 `supply` 倍——线瞬间飞走。所有"绑一次、用很久"的回调都要警惕这件事，
解法统一是：闭包里只捕获 ref，值在触发时现读。

**面板 → 图表**

- 输入框 `onChange` → `makeDraft` → `draft` 变化 → `syncOrderLines` 更新预览线  
- `TradePanel` 用 `seededPrice`：**只在进限价模式时**用现价填一次，避免 WS 每 tick 把拖好的价拽回去  

```tsx
// TradePanel：现价只 seed 一次
if (price > 0 && !seededPrice.current) {
  seededPrice.current = true
  applyLimitPrice(price)
}
```

**面板跟 draft**

```tsx
// draft 被拖线改掉时，反写输入框（带 epsilon，避免 fmtPrice 来回抖）
if (Math.abs(typed - draft.priceUsd) > epsilon) setLimitPrice(fmtPrice(draft.priceUsd))
```

### 10.6 挂单与撤单

```tsx
// TokenWorkspace
const onPlace = (order) => {
  setOrders((prev) => [...prev, order])
  setDraft(null)  // 预览线消失，只留列表里那条
}
const onCancel = (id) => setOrders((prev) => prev.filter((o) => o.id !== id))
```

图表上点 Order Line 的取消：`onCancel` 回调里 `remove()` + 调 `onOrderCancel`。

换币时上一枚代币的挂单当然不能残留。这里**不用 effect 清状态**，而是用 `key`：

```tsx
// TokenWorkspace：外层只负责取 meta，状态全在 TokenBody 里
{meta && <TokenBody key={meta.id} meta={meta} />}
```

```tsx
// ❌ 换币清状态的常见写法，React 19 的 lint 会直接报错
useEffect(() => { setOrders([]); setDraft(null) }, [id])
```

理由是 effect 里同步 setState 会触发**级联渲染**：先用旧 `orders` 渲一帧，effect 再把它清空、又渲一帧。
换成 `key` 之后 React 直接卸载旧子树、挂新的，所有 `useState` 天然回到初始值，一帧到位，
`view`（价格/市值那些开关）也顺带重置了。

> 规律：「某个 prop 变了就把一堆 state 清空」几乎总是 `key` 的活儿，不是 `useEffect` 的活儿。

### 10.7 使用步骤（本地试）

1. 进 `/token/tok_0`，右侧默认「限价」  
2. 图上出现**虚线**预览（现价）  
3. **拖动虚线**改价 → 右侧「限价」输入框跟着变  
4. 改「支付 BNB」→ 线上数量标签更新  
5. 点 **挂限价买** → 虚线变实线并进下方列表；预览线消失  
6. 再拖实线 / 点线上 × 撤单  
7. 切图表顶栏 **市值 / BNB** → 线仍贴在正确 Y 轴位置  

### 10.8 接真链时要改什么

当前是假单。接 Broker / 自有后端时：

- `createLimitOrder` 改为调 API，返回 server order id  
- `onMove` 防抖后调「改价」接口  
- `onCancel` 调撤单接口  
- 仍建议 **React 存订单列表 + TV 只负责画线**，和 GMGN 一致  

顺便说下为什么不用官方的 **Broker API / Trading Terminal**：那是另一套授权（Trading Terminal），
要实现一整套 `IBrokerConnectionAdapterHost` 接口（持仓、账户、DOM、订单生命周期），
链上交易的语义（滑点、优先费、部分成交、回滚）跟它那套传统券商模型对不上。
GMGN 这类产品也是只用 `createOrderLine` 画线、自己做下单面板。

---

## 11. 怎么调试跑在 iframe 里的图表

图表整个在 iframe 里，所以常规调试手感不太一样：

- **控制台要切 context**：DevTools Console 左上角的下拉框选那个 `charting_library` 的 frame，
  否则 `$0`、`document` 全是外层页面的
- **datafeed 打日志比看 UI 有效**：在 `getBars` / `subscribeBars` / `getMarks` 入口打点，
  直接能看出库要的时间窗口、周期、`countBack` 是多少。90% 的"图上没数据"都在这一步就看明白了
- **`enabled_features` / `disabled_features` 拼错不报错**，只是静默无效。改完没反应先查拼写
- 生产构建里 `console.log` 会被 `next.config.ts` 的 `removeConsole` 去掉（保留 `error`/`warn`），
  调试日志用 `console.warn` 能穿过去

本项目 `disabled_features` 关掉的几项及原因：

| feature | 为什么关 |
|---|---|
| `header_symbol_search` | 品种是 URL 决定的，搜索框会让用户切到不存在的 ticker |
| `header_compare` | 对比功能要多品种 datafeed，没实现 |
| `header_saveload` | 存图表布局要后端存储 |
| `header_screenshot` | 会把请求发到 TradingView 的服务 |
| `display_market_status` | 链上 24x7，没有开闭市概念 |
