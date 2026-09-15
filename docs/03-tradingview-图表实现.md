# TradingView Charting Library 实现笔记

对应代码：

```
src/components/token/TvChart.tsx      React 容器：widget 生命周期、尺寸、换品种
src/lib/tv/loadChartingLibrary.ts     脚本加载（单飞）
src/lib/tv/createDatafeed.ts          Datafeed：历史、实时、标记
src/lib/tv/chartView.ts               显示层状态：价格/市值、USD/BNB、乘数、pricescale
src/lib/tv/mountChartHeader.ts        把自定义开关注入图表自带顶栏
src/lib/tv/resolution.ts              周期字符串 → 毫秒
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

历史部分在第一次 `getMarks` 时懒加载，用 `marksReady` 标志只拉一次：

```ts
if (!marksReady) {
  const remote = await fetchMarks(tokenId)
  const seen = new Set(cachedMarks.map((m) => m.id))
  for (const m of remote) if (!seen.has(m.id)) cachedMarks.push(m)
  marksReady = true
}
```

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

三个注意点：

1. **必须在 `headerReady()` 之后**，否则拿不到容器
2. **iframe 里没有 Tailwind**，样式只能写 inline（`mountChartHeader.ts` 里那一堆 `cssText` 就是这个原因）
3. `useTradingViewStyle: false` 才能完全自己控制样式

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
