/**
 * 图表「显示层」状态。K 线底层永远是 USD 单价，这里只决定怎么乘、筛哪些标记。
 *
 * - yAxis 价格 vs 市值：市值 = 价格 × 流通供给
 * - quote USD vs BNB：BNB = USD / 汇率
 * - showKol / showMine：过滤 getMarks，然后 refreshMarks()
 */
export type YAxisMode = "price" | "mcap"
export type QuoteCcy = "usd" | "bnb"

export type ChartView = {
  yAxis: YAxisMode
  quote: QuoteCcy
  showKol: boolean
  showMine: boolean
}

export const DEFAULT_CHART_VIEW: ChartView = {
  yAxis: "price",
  quote: "usd",
  showKol: true,
  showMine: true,
}

export const MOCK_BNB_USD = 600

/** ticker 里带上轴/计价，setSymbol 时库会重新 resolveSymbol（才能换 pricescale）。不要用 | 或 /，会被当成交易对。 */
export function chartSymbol(tokenId: string, view: Pick<ChartView, "yAxis" | "quote">) {
  return `${tokenId}.${view.yAxis}.${view.quote}`
}

export function parseChartSymbol(symbol: string): {
  tokenId: string
  yAxis: YAxisMode
  quote: QuoteCcy
} {
  const cleaned = symbol.replace(/^GMGN:/, "")
  const [tokenId, yAxis, quote] = cleaned.split(/[.|]/)
  return {
    tokenId,
    yAxis: yAxis === "mcap" ? "mcap" : "price",
    quote: quote === "bnb" ? "bnb" : "usd",
  }
}

/** 同一根价格 K 线换成市值或 BNB 时用的乘数。 */
export function scaleMultiplier(view: Pick<ChartView, "yAxis" | "quote">, supply: number, bnbUsd: number) {
  const axis = view.yAxis === "mcap" ? supply : 1
  const ccy = view.quote === "bnb" ? 1 / Math.max(bnbUsd, 1e-9) : 1
  return axis * ccy
}

export function scaleOhlc<T extends { open: number; high: number; low: number; close: number }>(bar: T, mul: number): T {
  return {
    ...bar,
    open: bar.open * mul,
    high: bar.high * mul,
    low: bar.low * mul,
    close: bar.close * mul,
  }
}

/** Y 轴最小跳动：市值两位小数；单价要很多位否则 meme 价会显示成 0。 */
export function pricescaleFor(view: Pick<ChartView, "yAxis" | "quote">) {
  if (view.yAxis === "mcap") return view.quote === "bnb" ? 100 : 100
  return view.quote === "bnb" ? 1_000_000_000 : 100_000_000
}
