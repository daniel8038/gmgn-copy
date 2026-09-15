"use client"

/**
 * 官方 Charting Library 容器。
 *
 * - 开关画在图表 iframe 顶栏（headerReady + createButton），不是页面外一条工具条
 * - 切价格/市值、USD/BNB：setSymbol 换 ticker，并恢复可视区间 + 自动缩放 Y 轴
 * - 切 KOL/我的成交：只 refreshMarks，不重建图
 * - 新标记：datafeed 收到 WS mark → onMarksChange → refreshMarks
 */
import { memo, useEffect, useRef } from "react"
import { chartSymbol, type ChartView } from "@/lib/tv/chartView"
import { createDatafeed } from "@/lib/tv/createDatafeed"
import { loadChartingLibrary } from "@/lib/tv/loadChartingLibrary"
import { mountChartHeader } from "@/lib/tv/mountChartHeader"

type VisibleRange = { from: number; to: number }

type ChartApi = {
  setSymbol: (symbol: string, callback?: () => void) => void
  refreshMarks: () => void
  getPanes: () => Array<{ getMainSourcePriceScale: () => { setAutoScale: (v: boolean) => void } | null }>
  getVisibleRange: () => VisibleRange
  setVisibleRange: (range: VisibleRange) => Promise<void>
}

type WidgetApi = {
  remove: () => void
  onChartReady: (cb: () => void) => void
  headerReady: () => Promise<void>
  activeChart: () => ChartApi
  createButton: (options?: { align?: "left" | "right"; useTradingViewStyle?: boolean }) => HTMLElement
  resize?: (width?: number, height?: number) => void
}

/** 市值数量级和价格差很多，不自动缩放会飞出画面。 */
function fitPriceScale(chart: ChartApi) {
  chart.getPanes()[0]?.getMainSourcePriceScale()?.setAutoScale(true)
}

function restoreRange(chart: ChartApi, range: VisibleRange | undefined) {
  if (range && range.from > 0 && range.to > range.from) {
    void chart.setVisibleRange(range).finally(() => fitPriceScale(chart))
    return
  }
  fitPriceScale(chart)
}

type TvChartProps = {
  tokenId: string
  symbol: string
  view: ChartView
  onViewChange: (next: ChartView) => void
  supply: number
  bnbUsd: number
}

export const TvChart = memo(function TvChart({ tokenId, symbol, view, onViewChange, supply, bnbUsd }: TvChartProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const widgetRef = useRef<WidgetApi | null>(null)
  const chartRef = useRef<ChartApi | null>(null)
  const viewRef = useRef(view)
  const scaleRef = useRef({ supply, bnbUsd })
  const onViewChangeRef = useRef(onViewChange)
  const paintHeaderRef = useRef<(() => void) | null>(null)
  const symbolRef = useRef(chartSymbol(tokenId, view))
  viewRef.current = view
  scaleRef.current = { supply, bnbUsd }
  onViewChangeRef.current = onViewChange

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false

    const boot = async () => {
      await loadChartingLibrary()
      if (disposed || !hostRef.current || !window.TradingView) return

      const widget = new window.TradingView.widget({
        symbol: chartSymbol(tokenId, viewRef.current),
        interval: "1S",
        container: hostRef.current,
        library_path: "/charting_library/",
        locale: "zh",
        timezone: "Asia/Shanghai",
        autosize: true,
        fullscreen: false,
        theme: "dark",
        datafeed: createDatafeed({
          tokenId,
          displayName: symbol,
          getView: () => viewRef.current,
          getSupply: () => scaleRef.current.supply,
          getBnbUsd: () => scaleRef.current.bnbUsd,
          onMarksChange: () => chartRef.current?.refreshMarks(),
        }),
        time_frames: [
          { text: "1m", resolution: "1S", description: "秒" },
          { text: "5m", resolution: "5S" },
          { text: "15m", resolution: "15S" },
          { text: "1h", resolution: "1" },
          { text: "4h", resolution: "5" },
          { text: "1d", resolution: "15" },
        ],
        enabled_features: ["seconds_resolution"],
        disabled_features: [
          "header_compare",
          "header_saveload",
          "header_screenshot",
          "display_market_status",
          "header_symbol_search",
        ],
        overrides: {
          "paneProperties.background": "#0b0e11",
          "paneProperties.backgroundType": "solid",
        },
      }) as unknown as WidgetApi

      widgetRef.current = widget
      await widget.headerReady()
      if (disposed) return
      // 顶栏在图表 iframe 里，和 GMGN 一样叠在 K 线上
      paintHeaderRef.current = mountChartHeader(widget, () => viewRef.current, (next) => onViewChangeRef.current(next))

      widget.onChartReady(() => {
        if (disposed) return
        chartRef.current = widget.activeChart()
        const pending = chartSymbol(tokenId, viewRef.current)
        if (pending !== symbolRef.current) {
          symbolRef.current = pending
          chartRef.current.setSymbol(pending, () => {
            if (!disposed && chartRef.current) fitPriceScale(chartRef.current)
          })
        } else {
          fitPriceScale(chartRef.current)
        }
        chartRef.current.refreshMarks()
      })

      const host = hostRef.current
      if (host && typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(() => {
          const w = Math.floor(host.clientWidth)
          const h = Math.floor(host.clientHeight)
          if (w < 8 || h < 8) return
          const iframe = host.querySelector("iframe")
          if (iframe) {
            iframe.style.position = "absolute"
            iframe.style.inset = "0"
            iframe.style.width = "100%"
            iframe.style.height = "100%"
            iframe.style.maxHeight = "100%"
            iframe.style.border = "0"
          }
        })
        ro.observe(host)
        ;(widget as WidgetApi & { __ro?: ResizeObserver }).__ro = ro
      }
    }

    void boot()

    return () => {
      disposed = true
      chartRef.current = null
      paintHeaderRef.current = null
      const ro = (widgetRef.current as (WidgetApi & { __ro?: ResizeObserver }) | null)?.__ro
      ro?.disconnect()
      widgetRef.current?.remove()
      widgetRef.current = null
      host.innerHTML = ""
    }
  }, [tokenId, symbol])

  // 换轴等于换品种：先记下时间窗口，数据回来再 setVisibleRange，否则 1s 历史不够会像跳空。
  // 依赖只取 yAxis/quote 两个字段（不是整个 view），showKol 变化不该触发 setSymbol。
  const { yAxis, quote } = view
  useEffect(() => {
    paintHeaderRef.current?.()
    const next = chartSymbol(tokenId, { yAxis, quote })
    if (next === symbolRef.current) return
    const chart = chartRef.current
    if (!chart) return
    const range = chart.getVisibleRange()
    symbolRef.current = next
    chart.setSymbol(next, () => restoreRange(chart, range))
  }, [tokenId, yAxis, quote])

  // 只过滤标记，不必 setSymbol
  useEffect(() => {
    paintHeaderRef.current?.()
    chartRef.current?.refreshMarks()
  }, [view.showKol, view.showMine])

  return (
    <div className="relative h-full min-h-0 w-full overflow-hidden [contain:strict]">
      <div ref={hostRef} className="absolute inset-0 overflow-hidden" />
    </div>
  )
})
