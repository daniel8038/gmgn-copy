/**
 * 假限价单：只活在前端，用来在图上挂可拖的线。价格一律记 USD 单价。
 *
 * 数据流（和 TvChart / TradePanel 的分工）：
 *   TradePanel 输入 → makeDraft → TokenWorkspace draft state → TvChart 画虚线
 *   点挂单 → createLimitOrder → orders[] → TvChart 画实线 + onCancel
 *   拖线松手 → onMove/onDraftMove → orderWithPrice / makeDraft 更新 state
 *
 * chartPriceToUsd / usdToChartPrice：OrderLine 用 Y 轴显示价，state 存 USD 单价。
 */

export type LimitSide = "buy" | "sell"

export type LimitOrder = {
  id: string
  side: LimitSide
  /** 限价，USD 单价（和 K 线底层同一套） */
  priceUsd: number
  /** 下单输入：买是 BNB，卖是代币数量 */
  pay: number
  /** 代币数量：买 = pay / price，卖 = pay */
  tokenQty: number
}

/** 限价输入框对应的预览线，还没点挂单。 */
export type LimitDraft = {
  side: LimitSide
  priceUsd: number
  pay: number
  tokenQty: number
}

export const DRAFT_LINE_ID = "__draft__"

export function makeDraft(side: LimitSide, priceUsd: number, pay: number): LimitDraft | null {
  if (!(priceUsd > 0)) return null
  const qty = pay > 0 ? (side === "buy" ? pay / priceUsd : pay) : 0
  return { side, priceUsd, pay, tokenQty: qty }
}

export function createLimitOrder(side: LimitSide, priceUsd: number, pay: number): LimitOrder | null {
  if (!(priceUsd > 0) || !(pay > 0)) return null
  return {
    id: `lo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    side,
    priceUsd,
    pay,
    tokenQty: side === "buy" ? pay / priceUsd : pay,
  }
}

export function orderWithPrice(order: LimitOrder, priceUsd: number): LimitOrder {
  if (!(priceUsd > 0) || priceUsd === order.priceUsd) return order
  return {
    ...order,
    priceUsd,
    tokenQty: order.side === "buy" ? order.pay / priceUsd : order.pay,
  }
}

export function orderLineColor(side: LimitSide) {
  return side === "buy" ? "#34d399" : "#f87171"
}

/** 图表 Y 轴显示价 → 底层 USD 单价（和 scaleMultiplier 互逆） */
export function chartPriceToUsd(displayPrice: number, mul: number) {
  if (!(displayPrice > 0) || !(mul > 0)) return null
  return displayPrice / mul
}

/** 底层 USD 单价 → 图表 Y 轴显示价 */
export function usdToChartPrice(priceUsd: number, mul: number) {
  if (!(priceUsd > 0) || !(mul > 0)) return priceUsd
  return priceUsd * mul
}
