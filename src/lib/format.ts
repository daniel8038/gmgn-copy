export function fmtMcap(n: number) {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`
  return `$${n.toFixed(0)}`
}

export function fmtPrice(n: number) {
  if (n >= 1) return n.toFixed(3)
  if (n >= 0.001) return n.toFixed(4)
  return n.toFixed(6)
}

export function fmtCompact(n: number) {
  if (!Number.isFinite(n)) return "0"
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return `${Math.round(n)}`
}

export function timeAgo(ts: number) {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  return `${Math.floor(h / 24)}d`
}

export function shortAddr(addr: string) {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`
}

/** 图表 iframe 用同源 SVG，避免外链头像被拦。 */
export function avatarUrl(seed: string) {
  return `/api/mock/avatar?seed=${encodeURIComponent(seed)}`
}

export function pctClass(n: number) {
  return n >= 0 ? "text-emerald-400" : "text-red-400"
}
