/**
 * 底栏工具窗：浮窗 / 贴左 / 贴右，位置写 localStorage。
 * 拖动几何全部是视口坐标（面板永远 position:fixed），所以拖动中不需要换父节点。
 */

export type DockId = "watchlist" | "positions" | "orders" | "analysis" | "traders"

export type DockZone = "float" | "left" | "right"

export type DockPanel = {
  open: boolean
  zone: DockZone
  x: number
  y: number
  w: number
  h: number
  z: number
}

export const DOCK_TABS: { id: DockId; title: string }[] = [
  { id: "positions", title: "仓位" },
  { id: "orders", title: "订单" },
  { id: "watchlist", title: "收藏" },
  { id: "analysis", title: "分析" },
  { id: "traders", title: "交易者" },
]

export const DOCK_SIDE_W = 300
/** 指针离左/右边缘多近算吸附 */
export const DOCK_SNAP = 72
export const DOCK_MIN_W = 260
export const DOCK_MAX_W = 620
export const DOCK_MIN_H = 200
export const DOCK_HEADER_H = 36
const DOCK_KEY = "gmgn-lab:dock-v3"

export function defaultDock(): Record<DockId, DockPanel> {
  const out = {} as Record<DockId, DockPanel>
  DOCK_TABS.forEach((tab, i) => {
    out[tab.id] = {
      open: false,
      zone: "float",
      x: 120 + i * 28,
      y: 120 + i * 24,
      w: 360,
      h: 480,
      z: i + 1,
    }
  })
  return out
}

export function resolveZone(clientX: number): DockZone {
  if (clientX <= DOCK_SNAP) return "left"
  if (clientX >= window.innerWidth - DOCK_SNAP) return "right"
  return "float"
}

/** 浮窗必须留在视口里，至少露出一截标题栏，避免拖到看不见 */
export function clampFloat(box: { x: number; y: number; w: number; h: number }) {
  const w = Math.min(DOCK_MAX_W, Math.max(DOCK_MIN_W, box.w))
  const h = Math.min(Math.max(DOCK_MIN_H, window.innerHeight - 64), Math.max(DOCK_MIN_H, box.h))
  return {
    w,
    h,
    x: Math.min(window.innerWidth - 120, Math.max(120 - w, box.x)),
    y: Math.min(window.innerHeight - DOCK_HEADER_H - 8, Math.max(0, box.y)),
  }
}

export function loadDock(): Record<DockId, DockPanel> {
  const base = defaultDock()
  try {
    const raw = localStorage.getItem(DOCK_KEY)
    if (!raw) return base
    const saved = JSON.parse(raw) as Partial<Record<DockId, Partial<DockPanel>>>
    for (const tab of DOCK_TABS) {
      const prev = saved[tab.id]
      if (!prev) continue
      const zone: DockZone = prev.zone === "left" || prev.zone === "right" ? prev.zone : "float"
      base[tab.id] = { ...base[tab.id], ...prev, zone }
    }
    // 每侧只留一个
    const seen = new Set<DockZone>()
    for (const tab of DOCK_TABS) {
      const p = base[tab.id]
      if (p.zone === "float" || !p.open) continue
      if (seen.has(p.zone)) base[tab.id] = { ...p, zone: "float" }
      else seen.add(p.zone)
    }
  } catch {
    return defaultDock()
  }
  return base
}

export function saveDock(state: Record<DockId, DockPanel>) {
  try {
    localStorage.setItem(DOCK_KEY, JSON.stringify(state))
  } catch {
    /* 隐身模式写不了就算了 */
  }
}
