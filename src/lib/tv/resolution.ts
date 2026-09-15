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
