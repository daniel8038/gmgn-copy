/**
 * TradingView Charting Library 的 datafeed（官方要求实现的那套接口）。
 *
 * 功能点对照：
 * - getBars：历史 K 线走 REST /klines，返回前按当前价格/市值、USD/BNB 乘一档
 * - subscribeBars：实时 K 线走同一条 WS token:id 的 type=bar；1s tick 再聚合成当前周期
 * - getMarks：KOL / 我的成交；历史 HTTP，新点 WS type=mark 后 refreshMarks()
 * - 不存两套市值 K 线，只乘供给
 */
import { feed, type FeedMsg } from "@/lib/feed"
import {
  chartSymbol,
  parseChartSymbol,
  pricescaleFor,
  scaleMultiplier,
  scaleOhlc,
  type ChartView,
} from "@/lib/tv/chartView"
import { resolutionToMs, TV_RESOLUTIONS } from "@/lib/tv/resolution"
import { avatarUrl } from "@/lib/format"

export type TvBar = {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume?: number
}

type DatafeedCtx = {
  tokenId: string
  displayName: string
  getView: () => ChartView
  getSupply: () => number
  getBnbUsd: () => number
  onMarksChange?: () => void
}

type RawMark = {
  id: string
  kind: "kol" | "mine"
  time: number
  seed?: string
  text: string
  side: "buy" | "sell"
}

/** 标记缓存上限：WS 会一直推，超了就丢最老的 */
const MAX_MARKS = 800

function toMs(ts: number) {
  return ts < 1e12 ? ts * 1000 : ts
}

function symbolInfo(symbolName: string, title: string, view: ChartView) {
  const axis = view.yAxis === "mcap" ? "市值" : "价格"
  const ccy = view.quote.toUpperCase()
  const ticker = chartSymbol(parseChartSymbol(symbolName).tokenId || symbolName, view)
  return {
    ticker,
    name: ticker,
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

/** 1s 推送按当前周期（1S/5S/1m…）折进同一根 K 线。last 必须是未缩放价格。 */
function foldTick(prev: TvBar | undefined, tick: TvBar, resolution: string): TvBar {
  const bucket = resolutionToMs(resolution)
  const time = Math.floor(toMs(tick.time) / bucket) * bucket
  if (!prev || prev.time !== time) {
    return {
      time,
      open: tick.open ?? tick.close,
      high: tick.high ?? tick.close,
      low: tick.low ?? tick.close,
      close: tick.close,
      volume: tick.volume ?? 0,
    }
  }
  return {
    time,
    open: prev.open,
    high: Math.max(prev.high, tick.high ?? tick.close),
    low: Math.min(prev.low, tick.low ?? tick.close),
    close: tick.close,
    volume: (prev.volume ?? 0) + (tick.volume ?? 0),
  }
}

/** 显示层缩放：历史和实时必须用同一乘数，否则最新一根和前面错位。 */
function applyScale(bar: TvBar, ctx: DatafeedCtx, view = ctx.getView()): TvBar {
  const mul = scaleMultiplier(view, ctx.getSupply(), ctx.getBnbUsd())
  return scaleOhlc(bar, mul)
}

async function fetchKlines(id: string, resolution: string, from: number, to: number, countBack?: number) {
  const q = new URLSearchParams({ id, resolution, from: String(from), to: String(to) })
  if (countBack) q.set("countBack", String(countBack))
  const res = await fetch(`/api/mock/klines?${q}`)
  if (!res.ok) throw new Error("klines")
  return ((await res.json()) as { bars: TvBar[] }).bars ?? []
}

async function fetchMarks(id: string) {
  const res = await fetch(`/api/mock/marks?id=${encodeURIComponent(id)}`)
  if (!res.ok) return [] as RawMark[]
  return ((await res.json()) as { marks: RawMark[] }).marks ?? []
}

function toUnixSec(ts: number) {
  return ts > 1e12 ? Math.floor(ts / 1000) : ts
}

/** 图表 iframe 里加载头像必须同源，否则外链常被拦。 */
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

function viewFromSymbol(symbolName: string, fallback: ChartView): ChartView {
  const parsed = parseChartSymbol(symbolName)
  return { ...fallback, yAxis: parsed.yAxis, quote: parsed.quote }
}

export function createDatafeed(ctx: DatafeedCtx) {
  const { tokenId, displayName } = ctx
  const lastUnscaled = new Map<string, TvBar>()
  // 每个周期记住「未缩放」的最后一根，subscribe 后接着画，避免换轴后最新一根跳空
  const subscribers = new Map<
    string,
    { resolution: string; onTick: (bar: TvBar) => void; view: ChartView; last?: TvBar }
  >()
  const cachedMarks: RawMark[] = []
  // 首屏历史标记只拉一次；并发的 getMarks 复用同一个 promise，别打两次
  let marksLoad: Promise<void> | null = null

  const upsertMark = (m: RawMark) => {
    const i = cachedMarks.findIndex((x) => x.id === m.id)
    if (i >= 0) {
      cachedMarks[i] = m
      return
    }
    cachedMarks.push(m)
    // WS 长连一直推 mark，不封顶的话开着页面几小时就是个内存泄漏
    if (cachedMarks.length > MAX_MARKS) cachedMarks.splice(0, cachedMarks.length - MAX_MARKS)
  }

  const onRealtime = (msg: FeedMsg) => {
    // 新 KOL/自己的成交：先入缓存，再让图表 refreshMarks → 再调 getMarks
    if (msg.type === "mark" && msg.id === tokenId) {
      const raw = (msg.mark ?? msg) as RawMark
      if (raw?.id && raw.time) {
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
      return
    }
    if (msg.type !== "bar" || msg.id !== tokenId) return
    const tick: TvBar = {
      time: Number(msg.time),
      open: Number(msg.open ?? msg.close),
      high: Number(msg.high ?? msg.close),
      low: Number(msg.low ?? msg.close),
      close: Number(msg.close),
      volume: Number(msg.volume ?? 0),
    }
    subscribers.forEach((sub) => {
      sub.last = foldTick(sub.last, tick, sub.resolution)
      lastUnscaled.set(sub.resolution, { ...sub.last })
      sub.onTick(applyScale(sub.last, ctx, sub.view))
    })
  }

  let stopWs: (() => void) | undefined

  return {
    onReady: (
      cb: (cfg: {
        supported_resolutions: string[]
        supports_marks: boolean
        supports_timescale_marks: boolean
      }) => void,
    ) => {
      // 必须异步回调；supports_marks 打开 K 线上的圆点/头像
      setTimeout(
        () =>
          cb({
            supported_resolutions: [...TV_RESOLUTIONS],
            supports_marks: true,
            supports_timescale_marks: false,
          }),
        0,
      )
    },

    searchSymbols: (_u: string, _e: string, _t: string, onResult: (items: unknown[]) => void) => {
      onResult([])
    },

    // ticker 决定 pricescale；name 必须等于 ticker，否则库会把「价格/USD」解析成外汇对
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

    // 历史：from/to 是 unix 秒；返回给库的 bar.time 必须是毫秒。countBack 优先于 from，避免换轴后中间空洞。
    getBars: async (
      symbolInfo: { ticker?: string },
      resolution: string,
      periodParams: { from: number; to: number; countBack?: number; firstDataRequest?: boolean },
      onResult: (bars: TvBar[], meta: { noData?: boolean }) => void,
      onError: (reason: string) => void,
    ) => {
      try {
        const view = viewFromSymbol(symbolInfo.ticker ?? tokenId, ctx.getView())
        const bars = await fetchKlines(tokenId, resolution, periodParams.from, periodParams.to, periodParams.countBack)
        if (!bars.length) {
          onResult([], { noData: true })
          return
        }
        const normalized = bars.map((b) => ({ ...b, time: toMs(b.time) }))
        lastUnscaled.set(resolution, { ...normalized[normalized.length - 1] })
        onResult(
          normalized.map((b) => applyScale(b, ctx, view)),
          { noData: false },
        )
      } catch (e) {
        onError(e instanceof Error ? e.message : "getBars")
      }
    },

    // 标记 time 是 unix 秒。库没有 subscribeMarks，新点只能 refreshMarks 再进这里。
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

    // 图表开始跟实时后，才挂 token 频道（和顶栏 ticker 共用同一条 WS）
    subscribeBars: (
      symbolInfo: { ticker?: string; name?: string },
      resolution: string,
      onTick: (bar: TvBar) => void,
      listenerGuid: string,
    ) => {
      const last = lastUnscaled.get(resolution)
      subscribers.set(listenerGuid, {
        resolution,
        onTick,
        view: viewFromSymbol(symbolInfo.ticker ?? symbolInfo.name ?? tokenId, ctx.getView()),
        last: last ? { ...last } : undefined,
      })
      if (!stopWs) stopWs = feed.subscribe(`token:${tokenId}`, onRealtime)
    },

    unsubscribeBars: (listenerGuid: string) => {
      subscribers.delete(listenerGuid)
      if (subscribers.size === 0 && stopWs) {
        stopWs()
        stopWs = undefined
      }
    },
  }
}
