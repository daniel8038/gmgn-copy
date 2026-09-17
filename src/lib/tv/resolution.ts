/**
 * TradingView 周期字符串 ↔ 后端 interval 的转换。
 *
 * 两边命名不一样，这层映射是对接真实行情后端时必须有的：
 * - TV：纯数字是「分钟」（"1"=1m、"60"=1h、"240"=4h），秒要带 S（"1S"），天是 "D"
 * - 后端 / 交易所：统一 "1s" "1m" "1h" "1d" 这种带单位的写法
 *
 * 换后端只要改 TV_TO_INTERVAL 这张表，datafeed 主流程不用动。
 */

/** TV 周期字符串 → 毫秒。注意 "1" 是 1 分钟，"1S" 才是 1 秒。 */
export function resolutionToMs(res: string) {
  const u = res.toUpperCase()
  if (u === "D" || u === "1D") return 86_400_000
  if (u.endsWith("S")) {
    const n = Number.parseInt(u, 10)
    return (Number.isFinite(n) ? n : 1) * 1000
  }
  const n = Number.parseInt(u, 10)
  return (Number.isFinite(n) ? n : 1) * 60_000
}

export const TV_RESOLUTIONS = ["1S", "5S", "15S", "30S", "1", "5", "15", "60", "240", "D"] as const

/** 图表周期菜单 → 后端 interval 参数（HTTP /klines 和 WS kline 频道都用这个值） */
const TV_TO_INTERVAL: Record<string, string> = {
  "1S": "1s",
  "5S": "5s",
  "15S": "15s",
  "30S": "30s",
  "1": "1m",
  "3": "3m",
  "5": "5m",
  "15": "15m",
  "30": "30m",
  "60": "1h",
  "120": "2h",
  "240": "4h",
  "360": "6h",
  "720": "12h",
  D: "1d",
  "1D": "1d",
  W: "1w",
  "1W": "1w",
}

/**
 * TV resolution → 后端 interval。
 * 表里没有的周期（用户自定义分钟数）按「分钟」兜底拼出 "<n>m"，避免直接请求失败。
 */
export function toBackendInterval(resolution: string): string {
  const key = resolution.toUpperCase()
  const mapped = TV_TO_INTERVAL[key] ?? TV_TO_INTERVAL[resolution]
  if (mapped) return mapped
  if (key.endsWith("S")) return `${Number.parseInt(key, 10) || 1}s`
  const minutes = Number.parseInt(key, 10)
  return Number.isFinite(minutes) ? `${minutes}m` : "1m"
}
