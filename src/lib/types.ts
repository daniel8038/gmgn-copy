export type TokenStatus = "new" | "soon" | "graduated"
export type QuoteMode = "price" | "mcap"

/** 扫链卡片 + 详情顶栏共用。mcap 是后端（mock）给的展示值，不是图表用的 K 线。 */
export type TokenRow = {
  id: string
  name: string
  symbol: string
  contract: string
  price: number
  mcap: number
  progress: number
  status: TokenStatus
  createdAt: number
  holders: number
  comments: number
  volume: number
  changePct: number
  kol: string
  quote: string
  ts: number
  slot: number
}

export type ScannerBatchMsg = {
  type: "scanner_batch"
  rows: TokenRow[]
  ts: number
}

export type TradeTag = "kol" | "sniper" | "fresh" | "smart" | ""

/** 图表下方「活动」一行。新成交走 WS type=trade，不要轮询。 */
export type TradeRow = {
  id: string
  ts: number
  side: "buy" | "sell"
  mcap: number
  amount: number
  usd: number
  gas: number
  wallet: string
  label: string
  tag: TradeTag
}

export type HolderRow = {
  id: string
  wallet: string
  label: string
  pct: number
  usd: number
  bought: number
  sold: number
  pnl: number
  pnlPct: number
  bnb: number
  lastActive: number
  source: string
  holdMs: number
}

export type HolderStats = {
  count: number
  top10: number
  avgUsd: number
}
