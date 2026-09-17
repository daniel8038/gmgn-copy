/**
 * ═══════════════════════════════════════════════════════════════════════════
 * TradingView Charting Library — Datafeed（数据源适配层）
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * 【什么是 datafeed】
 *   TV 不直接连你的 HTTP/WS。它只认你实现的这套回调对象（类似 UDF / JS API）：
 *   图表要数据 → 调你的 getBars / subscribeBars / getMarks → 你回调给它 OHLC / marks。
 *
 * 【调用顺序（首次打开图表）】
 *   1. onReady          — 告诉 TV 支持哪些周期、是否支持 marks
 *   2. resolveSymbol    — 把 symbol 字符串解析成 symbolInfo（pricescale、时区等）
 *   3. getBars          — 拉历史 K 线（HTTP /klines?interval=1m）
 *   4. subscribeBars    — 订阅实时（WS kline 频道，带 id + interval）
 *   5. getMarks         — 拉 K 线下方买卖标记（HTTP 首屏 + WS type=mark 增量）
 *
 * 【和 React 的关系】
 *   本文件纯 JS，没有 React。在 TvChart 里 `new widget({ datafeed: createDatafeed(...) })` 注入。
 *   K 线 tick 在 iframe 内更新，不触发 TvChart re-render。
 *   只有 marks 增量时会调 ctx.onMarksChange → 父组件 refreshMarks()。
 *
 * 【Y 轴 / 计价（价格·USD、市值·BNB…）】
 *   后端/mock 只存「USD 单价」OHLC。切轴 = 换 symbol（见 chartView.ts）→ 重新 getBars。
 *   显示时用 scaleMultiplier 乘 OHLC，不存两套 K 线数据。
 *
 * 【K 线数据来源 — 周期由后端负责】
 *   历史  GET /klines?id=tok_0&interval=1m&from=&to=&countBack=
 *   实时  WS  subscribe { channel:"kline:tok_0:1m", id:"tok_0", interval:"1m" }
 *         推送 { type:"kline", id, interval, bar:{...}, closed:false }
 *
 *   后端按 interval 返回/推送完整 OHLC，前端不做聚合：
 *   收到 bar → applyScale（价格/市值缩放）→ onTick(bar)，由 TV 自己判断
 *   bar.time 与当前最后一根相同就更新、不同就新增一根。
 *
 *   TV 的周期字符串（"1"/"1S"/"D"）和后端 interval（"1m"/"1s"/"1d"）不一样，
 *   转换集中在 resolution.ts 的 toBackendInterval，换后端只改那张表。
 *
 * 【闭包内状态】
 *   subscribers  — Map<listenerGuid, Sub>   TV 实时订阅表（含 interval / view）
 *   klineRefs    — Map<interval, number>    同一周期被订阅几次
 *   klineStops   — Map<interval, unsub>     feed 退订句柄，换周期时释放
 *   stopMarks    — token:id 频道（只取 mark，与 K 线分开）
 *   cachedMarks / marksLoad                 marks 缓存 + 首屏 single-flight
 *
 * 【订阅管理 — 三层】
 *   1. TV → datafeed：subscribeBars / unsubscribeBars，用 listenerGuid 标识
 *   2. datafeed → feed：按 interval 引用计数，换周期 = 退旧频道 + 订新频道
 *   3. feed → 后端：频道级引用计数（feed.ts），断线重连自动重放
 *
 * 【相关文件】
 *   chartView.ts   — chartSymbol / scaleMultiplier / pricescaleFor
 *   resolution.ts  — TV resolution ↔ 后端 interval 映射
 *   feed.ts        — WS 单例、频道路由、带参数订阅
 *   TvChart.tsx    — refreshMarks / setSymbol
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { feed, klineChannel, type FeedMsg } from "@/lib/feed"
import {
  chartSymbol,
  parseChartSymbol,
  pricescaleFor,
  scaleMultiplier,
  scaleOhlc,
  type ChartView,
} from "@/lib/tv/chartView"
import { toBackendInterval, TV_RESOLUTIONS } from "@/lib/tv/resolution"
import { avatarUrl } from "@/lib/format"

/**
 * 传给 TV 的 K 线结构（LibrarySymbolInfo.format = "price" 时的 bar 形状）。
 *
 * - time   毫秒时间戳；getBars / subscribeBars 回调里必须是 ms（TV 文档要求）
 * - open/high/low/close  已按当前 view 缩放后的显示值（USD 单价 × scaleMultiplier）
 * - volume  可选；mock 有推，TV 会在副图显示成交量
 */
export type TvBar = {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume?: number
}

/**
 * createDatafeed 工厂入参（TvChart boot 时组装）。
 *
 * - tokenId      mock 里的 token id，也是 WS 频道 token:id 的后缀
 * - displayName  resolveSymbol 里 description 展示用（如 "PEPE"）
 * - getView()    读最新 ChartView（yAxis/quote/showKol/showMine）；用函数避免闭包陈旧
 * - getSupply()  市值轴 = price × supply；切 token 后 supply 会变，必须动态读
 * - getBnbUsd()  BNB 计价 = USD / 汇率；顶栏汇率变时 Y 轴要跟着变
 * - onMarksChange  WS 新 mark → TvChart 调 chart.refreshMarks() 的唯一桥梁
 */
type DatafeedCtx = {
  tokenId: string
  displayName: string
  getView: () => ChartView
  getSupply: () => number
  getBnbUsd: () => number
  onMarksChange?: () => void
}

/** 内部 marks 缓存格式（HTTP / WS 统一成这个再 toTvMark） */
type RawMark = {
  id: string // 去重用；同 id upsert 覆盖
  kind: "kol" | "mine" // kol=头像圆点，mine=「我」字标记
  time: number // 成交时刻；秒或毫秒都行，过滤前 toUnixSec
  seed?: string // kol 头像 deterministic seed → /avatar?seed=
  text: string // hover  tooltip 文案
  side: "buy" | "sell" // 决定红/绿颜色
}

/** 标记缓存上限：WS 长连一直推 mark，不封顶会内存涨 */
const MAX_MARKS = 800

/** TV 有时给秒、有时给毫秒；统一成毫秒（getBars / subscribeBars 回调要求 ms） */
function toMs(ts: number) {
  return ts < 1e12 ? ts * 1000 : ts
}

/**
 * 后端返回的一根 K 线 → TvBar（未缩放，仍是 USD 单价）。
 * WS 推送形如 { bar: {...} }，HTTP 直接就是 {...}，两种都能进来。
 */
function toTvBar(raw: unknown): TvBar | null {
  if (!raw || typeof raw !== "object") return null
  const b = raw as Record<string, unknown>
  const close = Number(b.close)
  const time = Number(b.time)
  if (!Number.isFinite(close) || !Number.isFinite(time)) return null
  return {
    time: toMs(time),
    open: Number(b.open ?? close),
    high: Number(b.high ?? close),
    low: Number(b.low ?? close),
    close,
    volume: Number(b.volume ?? 0),
  }
}

/** 统一成 unix 秒（getMarks 过滤、toTvMark 用） */
function toUnixSec(ts: number) {
  return ts > 1e12 ? Math.floor(ts / 1000) : ts
}

/**
 * resolveSymbol 的返回值：LibrarySymbolInfo，描述「这个 symbol 怎么画」。
 *
 * 常用字段含义：
 * - ticker / name     必须稳定且 name===ticker，否则 TV 会把 "price.usd" 当外汇对解析
 * - full_name         展示用全名，前缀 GMGN: 只是命名空间
 * - pricescale        Y 轴精度：实际最小跳动 = minmov / pricescale（meme 价要 1e8 级）
 * - minmov            最小价格变动单位（和 pricescale 配合）
 * - session           "24x7" =  crypto 无休市
 * - timezone          坐标轴时间显示时区（不影响 bar.time 本身）
 * - has_seconds       是否显示秒级周期（1S/5S…）
 * - seconds_multipliers  秒周期可选值（要和 resolution.ts 一致）
 * - supported_resolutions  周期下拉菜单选项
 * - data_status       "streaming" 告诉 TV 有实时 subscribeBars
 * - format            "price" = OHLC 是价格序列（还有 "volume" 等，我们不用）
 */
function symbolInfo(symbolName: string, title: string, view: ChartView) {
  const axis = view.yAxis === "mcap" ? "市值" : "价格"
  const ccy = view.quote.toUpperCase()
  const ticker = chartSymbol(parseChartSymbol(symbolName).tokenId || symbolName, view)
  return {
    ticker,
    name: ticker, // name 必须等于 ticker，否则库会把「价格/USD」解析成外汇对
    full_name: `GMGN:${ticker}`,
    description: `${title} ${axis} ${ccy}`,
    type: "crypto",
    session: "24x7",
    timezone: "Asia/Shanghai",
    exchange: "GMGN",
    listed_exchange: "GMGN",
    minmov: 1,
    pricescale: pricescaleFor(view),
    has_intraday: true,
    has_seconds: true,
    seconds_multipliers: ["1", "5", "15", "30"],
    has_weekly_and_monthly: true,
    supported_resolutions: [...TV_RESOLUTIONS],
    volume_precision: 2,
    data_status: "streaming",
    format: "price" as const,
  }
}

/** 按当前 view（价格/市值、USD/BNB）乘 OHLC。历史 getBars 与实时 subscribe 必须用同一套 mul。 */
function applyScale(bar: TvBar, ctx: DatafeedCtx, view = ctx.getView()): TvBar {
  const mul = scaleMultiplier(view, ctx.getSupply(), ctx.getBnbUsd())
  return scaleOhlc(bar, mul)
}

/**
 * 历史 K 线：interval 由后端聚合，from/to 是 unix 秒，countBack 是「至少给我几根」。
 * 返回的 bar 已经是该 interval 的完整 OHLC，前端不再合并。
 */
async function fetchKlines(id: string, interval: string, from: number, to: number, countBack?: number) {
  const q = new URLSearchParams({ id, interval, from: String(from), to: String(to) })
  if (countBack) q.set("countBack", String(countBack))
  const res = await fetch(`/api/mock/klines?${q}`)
  if (!res.ok) throw new Error("klines")
  const bars = ((await res.json()) as { bars?: unknown[] }).bars ?? []
  return bars.map(toTvBar).filter((b): b is TvBar => b !== null)
}

/** 首屏 marks：进页拉一次；之后靠 WS type=mark 增量 upsert */
async function fetchMarks(id: string) {
  const res = await fetch(`/api/mock/marks?id=${encodeURIComponent(id)}`)
  if (!res.ok) return [] as RawMark[]
  return ((await res.json()) as { marks: RawMark[] }).marks ?? []
}

/**
 * RawMark → TV getMarks 回调格式（Mark 对象）。
 *
 * - id            唯一标识，TV 用来 diff / 去重
 * - time          unix 秒（marks 用秒，bars 用毫秒，别混）
 * - color         圆点边框/背景色
 * - text          鼠标悬停 tooltip
 * - label         圆点上的短文字（K / 我）
 * - minSize       最小像素直径
 * - imageUrl      KOL 头像；必须同源 URL（iframe 里外链常被 CSP 拦）
 * - showLabelWhenImageLoaded  mine 标记：即使有图也显示 label
 */
function toTvMark(m: RawMark) {
  const buy = m.side === "buy"
  return {
    id: m.id,
    time: toUnixSec(m.time),
    color: {
      border: buy ? "#0ecb81" : "#f6465d",
      background: buy ? "#0ecb81" : "#f6465d",
    },
    text: m.text,
    label: m.kind === "mine" ? "我" : "K",
    labelFontColor: "#fff",
    minSize: 24,
    imageUrl: m.kind === "kol" ? avatarUrl(m.seed ?? m.id) : undefined,
    showLabelWhenImageLoaded: m.kind === "mine",
  }
}

/** symbol 字符串里编码了 yAxis/quote（tok_0.mcap.usd），解析出当前轴设置 */
function viewFromSymbol(symbolName: string, fallback: ChartView): ChartView {
  const parsed = parseChartSymbol(symbolName)
  return { ...fallback, yAxis: parsed.yAxis, quote: parsed.quote }
}

/**
 * 工厂：返回 TV widget 需要的 datafeed 对象。
 * 每个详情页 token 创建一个实例（在 TvChart boot 时传入）。
 */
export function createDatafeed(ctx: DatafeedCtx) {
  const { tokenId, displayName } = ctx

  /**
   * TV 实时订阅表（第 1 层）。
   * 后端已按 interval 推完整 OHLC，这里只存回调 + 当时的坐标轴设置。
   */
  const subscribers = new Map<
    string,
    { interval: string; onTick: (bar: TvBar) => void; view: ChartView }
  >()

  /** 第 2 层：每个 interval 的 WS 频道引用计数 + 退订句柄 */
  const klineRefs = new Map<string, number>()
  const klineStops = new Map<string, () => void>()

  /** marks 内存缓存：HTTP 首屏 + WS 增量 upsert；getMarks 只读这里，不再重复 HTTP */
  const cachedMarks: RawMark[] = []

  /**
   * getMarks 首屏 HTTP 的 single-flight Promise。
   * 首次 getMarks 创建；后续并发 getMarks（缩放/refresh）await 同一个 promise。
   * 生命周期 = 整个 datafeed 实例（切 token 会 new 新 datafeed，自然重置）。
   */
  let marksLoad: Promise<void> | null = null

  const upsertMark = (m: RawMark) => {
    const i = cachedMarks.findIndex((x) => x.id === m.id)
    if (i >= 0) {
      cachedMarks[i] = m
      return
    }
    cachedMarks.push(m)
    if (cachedMarks.length > MAX_MARKS) cachedMarks.splice(0, cachedMarks.length - MAX_MARKS)
  }

  /**
   * WS kline 推送：后端给的已经是该 interval 的完整 OHLC。
   * 只做缩放后转给 TV；bar.time 与图上最后一根相同时 TV 更新，不同则新增。
   */
  const onKline = (msg: FeedMsg) => {
    if (msg.id !== tokenId) return
    const interval = String(msg.interval ?? "")
    const bar = toTvBar(msg.bar ?? msg)
    if (!interval || !bar) return
    subscribers.forEach((sub) => {
      // 换周期瞬间可能收到上一个周期的残余推送，按 interval 过滤掉
      if (sub.interval !== interval) return
      sub.onTick(applyScale(bar, ctx, sub.view))
    })
  }

  /** token:id 只收 mark；1s bar 给顶栏 ticker，图表不走这条 */
  const onMarkMsg = (msg: FeedMsg) => {
    if (msg.type !== "mark" || msg.id !== tokenId) return
    const raw = (msg.mark ?? msg) as RawMark
    if (!raw?.id || !raw.time) return
    upsertMark({
      id: String(raw.id),
      kind: raw.kind === "mine" ? "mine" : "kol",
      time: Number(raw.time),
      seed: raw.seed,
      text: String(raw.text ?? ""),
      side: raw.side === "sell" ? "sell" : "buy",
    })
    ctx.onMarksChange?.()
  }

  /** 首次订阅某 interval 才真正连 WS 频道；重复订阅只加引用 */
  const acquireKline = (interval: string) => {
    const next = (klineRefs.get(interval) ?? 0) + 1
    klineRefs.set(interval, next)
    if (next > 1) return
    const channel = klineChannel(tokenId, interval)
    // params 会随 subscribe 一起发给后端，断线重连时 feed 自动重放
    klineStops.set(channel, feed.subscribe(channel, onKline, { id: tokenId, interval }))
  }

  /** 引用归零才退订，避免换周期来回切时频繁断连 */
  const releaseKline = (interval: string) => {
    const next = (klineRefs.get(interval) ?? 0) - 1
    if (next > 0) {
      klineRefs.set(interval, next)
      return
    }
    klineRefs.delete(interval)
    const channel = klineChannel(tokenId, interval)
    klineStops.get(channel)?.()
    klineStops.delete(channel)
  }

  /** 图表存活期间挂 token:id 收 mark；与 kline 频道独立 */
  let stopMarks: (() => void) | undefined

  return {
    // ─── IDatafeed：onReady ───────────────────────────────────────────────
    /**
     * TV 第一个调用的方法。必须异步 cb（setTimeout 0 即可）。
     * supports_marks: true 才会在 K 线上画圆点/头像。
     */
    onReady: (
      cb: (cfg: {
        supported_resolutions: string[]
        supports_marks: boolean
        supports_timescale_marks: boolean
      }) => void,
    ) => {
      setTimeout(
        () =>
          cb({
            supported_resolutions: [...TV_RESOLUTIONS], // 周期菜单；要和 symbolInfo 里一致
            supports_marks: true, // false 则 getMarks 永远不会被调
            supports_timescale_marks: false, // 时间轴下方 marks（我们只用 K 线上的 marks）
          }),
        0,
      )
    },

    // ─── IDatafeed：searchSymbols（可选，我们不做品种搜索）────────────────
    searchSymbols: (_u: string, _e: string, _t: string, onResult: (items: unknown[]) => void) => {
      onResult([])
    },

    // ─── IDatafeed：resolveSymbol ─────────────────────────────────────────
    /**
     * 把 widget 的 symbol 字符串 → symbolInfo。
     * setSymbol 换轴后会再次调用；pricescale 在这里决定 Y 轴小数位。
     */
    resolveSymbol: (
      symbolName: string,
      onResolve: (info: ReturnType<typeof symbolInfo>) => void,
      onError: (reason: string) => void,
    ) => {
      setTimeout(() => {
        if (!tokenId) {
          onError("unknown symbol")
          return
        }
        onResolve(symbolInfo(symbolName, displayName || tokenId, viewFromSymbol(symbolName, ctx.getView())))
      }, 0)
    },

    // ─── IDatafeed：getBars（历史 K 线）──────────────────────────────────
    /**
     * periodParams 字段：
     * - from / to        unix 秒，TV 认为用户 viewport 需要的数据范围
     * - countBack        「至少给我 N 根」；有值时比 from 优先（左滑加载更多靠这个）
     * - firstDataRequest 首次打开为 true；可用于打点，我们 mock 不区分
     *
     * onResult meta：
     * - noData: true  这个区间没数据（TV 停止向左请求）
     * - noData: false 有数据；若 bars 为空且 noData false 会 confuse TV，别这么干
     */
    getBars: async (
      symbolInfo: { ticker?: string },
      resolution: string,
      periodParams: { from: number; to: number; countBack?: number; firstDataRequest?: boolean },
      onResult: (bars: TvBar[], meta: { noData?: boolean }) => void,
      onError: (reason: string) => void,
    ) => {
      try {
        const view = viewFromSymbol(symbolInfo.ticker ?? tokenId, ctx.getView())
        const bars = await fetchKlines(
          tokenId,
          toBackendInterval(resolution),
          periodParams.from,
          periodParams.to,
          periodParams.countBack,
        )
        if (!bars.length) {
          onResult([], { noData: true })
          return
        }
        // 后端可能不保证顺序，TV 要求按时间升序
        bars.sort((a, b) => a.time - b.time)
        onResult(
          bars.map((b) => applyScale(b, ctx, view)),
          { noData: false },
        )
      } catch (e) {
        onError(e instanceof Error ? e.message : "getBars")
      }
    },

    // ─── IDatafeed：getMarks（K 线标记）──────────────────────────────────
    /**
     * TV 在首屏、缩放、refreshMarks() 时调用。
     * 没有 subscribeMarks API → 新 mark 只能：缓存 upsert → onMarksChange → refreshMarks → 再进这里。
     * from/to 是 unix 秒；按 view.showKol / showMine 过滤。
     */
    getMarks: async (
      _symbolInfo: unknown,
      from: number,
      to: number,
      onDataCallback: (marks: unknown[]) => void,
    ) => {
      const view = ctx.getView()
      const fromSec = toUnixSec(from)
      const toSec = toUnixSec(to)
      marksLoad ??= fetchMarks(tokenId).then((remote) => {
        const seen = new Set(cachedMarks.map((m) => m.id))
        for (const m of remote) {
          if (!seen.has(m.id)) upsertMark(m)
        }
      })
      await marksLoad
      const marks = cachedMarks
        .filter((m) => {
          const t = toUnixSec(m.time)
          return t >= fromSec - 2 && t <= toSec + 5
        })
        .filter((m) => (m.kind === "kol" ? view.showKol : view.showMine))
        .map(toTvMark)
      onDataCallback(marks)
    },

    // ─── IDatafeed：subscribeBars / unsubscribeBars（实时 K 线）──────────
    /**
     * 图表开始跟实时后调用。
     *
     * 参数：
     * - symbolInfo   当前 symbol（ticker 里带 .price.usd 后缀）
     * - resolution   用户选的周期
     * - onTick       TV 内部回调；后端每推一根 bar 就调一次
     * - listenerGuid TV 分配的订阅 id（换周期：unsub 旧 guid → sub 新 guid）
     *
     * 生命周期示例（用户从 1 分钟切到 5 秒）：
     *   subscribeBars(..., "1", guid-A)    → 订阅 kline:tok_0:1m
     *   unsubscribeBars(guid-A)            → 退订 kline:tok_0:1m
     *   subscribeBars(..., "5S", guid-B)   → 订阅 kline:tok_0:5s
     */
    subscribeBars: (
      symbolInfo: { ticker?: string; name?: string },
      resolution: string,
      onTick: (bar: TvBar) => void,
      listenerGuid: string,
    ) => {
      const interval = toBackendInterval(resolution)
      subscribers.set(listenerGuid, {
        interval,
        onTick,
        view: viewFromSymbol(symbolInfo.ticker ?? symbolInfo.name ?? tokenId, ctx.getView()),
      })
      acquireKline(interval)
      // marks 走 token 频道，和 K 线周期无关，整个图表期间只挂一次
      if (!stopMarks) stopMarks = feed.subscribe(`token:${tokenId}`, onMarkMsg)
    },

    /**
     * TV 换周期、销毁图表、setSymbol 时会调。
     * 先按 interval 释放 K 线频道；所有 listener 都走了再断 marks 频道。
     */
    unsubscribeBars: (listenerGuid: string) => {
      const sub = subscribers.get(listenerGuid)
      subscribers.delete(listenerGuid)
      if (sub) releaseKline(sub.interval)
      if (subscribers.size === 0 && stopMarks) {
        stopMarks()
        stopMarks = undefined
      }
    },
  }
}
