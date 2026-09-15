"use client"

/**
 * 工具窗状态。只在「开关 / 抬离贴边 / 松手落位 / 改尺寸」这四个时刻 setState，
 * 拖动过程一次都不 setState（见 DockPanel），所以帧率不受 React 影响。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import {
  clampFloat,
  defaultDock,
  DOCK_TABS,
  loadDock,
  saveDock,
  type DockId,
  type DockPanel,
  type DockZone,
} from "@/lib/dock"

type DockContextValue = {
  panels: Record<DockId, DockPanel>
  mounted: boolean
  hintLeftRef: React.RefObject<HTMLDivElement | null>
  hintRightRef: React.RefObject<HTMLDivElement | null>
  toggle: (id: DockId) => void
  close: (id: DockId) => void
  raise: (id: DockId) => void
  /** 从贴边抬起：就地变浮窗，坐标沿用当前视觉位置，避免跳动 */
  liftToFloat: (id: DockId, at: { x: number; y: number }) => void
  /** 松手落位 */
  drop: (id: DockId, at: { x: number; y: number }, zone: DockZone) => void
  setSize: (id: DockId, box: { x: number; y: number; w: number; h: number }) => void
  showHint: (zone: DockZone | null) => void
}

const DockContext = createContext<DockContextValue | null>(null)

export function DockProvider({ children }: { children: ReactNode }) {
  const [panels, setPanels] = useState(defaultDock)
  const [mounted, setMounted] = useState(false)
  const zRef = useRef(DOCK_TABS.length)
  const hintLeftRef = useRef<HTMLDivElement | null>(null)
  const hintRightRef = useRef<HTMLDivElement | null>(null)

  // localStorage 只能在客户端读，所以首帧必须先用默认布局渲染再补水；
  // 这是「从外部存储同步一次」，不是派生 state，规则在这里不适用。
  useEffect(() => {
    const saved = loadDock()
    zRef.current = Math.max(zRef.current, ...DOCK_TABS.map((t) => saved[t.id].z))
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPanels(saved)
    setMounted(true)
  }, [])

  // 持久化放在提交后并防抖：localStorage 是同步 IO，不能在 setState 更新函数里做，
  // 否则点一下窗口就卡一次主线程（StrictMode 下还会写两遍）
  const dirtyRef = useRef(false)
  useEffect(() => {
    if (!dirtyRef.current) return
    const t = setTimeout(() => saveDock(panels), 150)
    return () => clearTimeout(t)
  }, [panels])

  const write = useCallback(
    (fn: (prev: Record<DockId, DockPanel>) => Record<DockId, DockPanel>) => {
      dirtyRef.current = true
      setPanels(fn)
    },
    [],
  )

  /** 同一侧只能停一个，把原来的挤回浮窗 */
  const evict = useCallback(
    (state: Record<DockId, DockPanel>, zone: DockZone, keep: DockId) => {
      if (zone === "float") return
      for (const tab of DOCK_TABS) {
        const p = state[tab.id]
        if (tab.id !== keep && p.open && p.zone === zone) {
          state[tab.id] = { ...p, zone: "float" }
        }
      }
    },
    [],
  )

  // 已经在最上层就整个跳过，避免「点一下面板 = 一次全局 setState + 一次落盘」
  const raise = useCallback(
    (id: DockId) => {
      write((prev) => {
        if (prev[id].z === zRef.current) return prev
        zRef.current += 1
        return { ...prev, [id]: { ...prev[id], z: zRef.current } }
      })
    },
    [write],
  )

  const toggle = useCallback(
    (id: DockId) => {
      zRef.current += 1
      const z = zRef.current
      write((prev) => {
        if (prev[id].open) return { ...prev, [id]: { ...prev[id], open: false } }
        const next = { ...prev, [id]: { ...prev[id], open: true, z } }
        evict(next, next[id].zone, id)
        return next
      })
    },
    [evict, write],
  )

  const close = useCallback(
    (id: DockId) => {
      write((prev) => ({ ...prev, [id]: { ...prev[id], open: false } }))
    },
    [write],
  )

  const liftToFloat = useCallback(
    (id: DockId, at: { x: number; y: number }) => {
      write((prev) => ({
        ...prev,
        [id]: { ...prev[id], zone: "float", x: at.x, y: at.y },
      }))
    },
    [write],
  )

  const drop = useCallback(
    (id: DockId, at: { x: number; y: number }, zone: DockZone) => {
      write((prev) => {
        const cur = prev[id]
        const next = { ...prev }
        // 贴边也记住浮窗坐标，下次拉出来才落在合理位置
        const box = clampFloat({ ...cur, x: at.x, y: at.y })
        next[id] = { ...cur, ...box, zone }
        evict(next, zone, id)
        return next
      })
    },
    [evict, write],
  )

  const setSize = useCallback(
    (id: DockId, box: { x: number; y: number; w: number; h: number }) => {
      write((prev) => ({ ...prev, [id]: { ...prev[id], ...clampFloat(box) } }))
    },
    [write],
  )

  const showHint = useCallback((zone: DockZone | null) => {
    if (hintLeftRef.current) hintLeftRef.current.style.opacity = zone === "left" ? "1" : "0"
    if (hintRightRef.current) hintRightRef.current.style.opacity = zone === "right" ? "1" : "0"
  }, [])

  const value = useMemo<DockContextValue>(
    () => ({
      panels,
      mounted,
      hintLeftRef,
      hintRightRef,
      toggle,
      close,
      raise,
      liftToFloat,
      drop,
      setSize,
      showHint,
    }),
    [panels, mounted, toggle, close, raise, liftToFloat, drop, setSize, showHint],
  )

  return <DockContext.Provider value={value}>{children}</DockContext.Provider>
}

export function useDock() {
  const ctx = useContext(DockContext)
  if (!ctx) throw new Error("useDock 必须在 DockProvider 内使用")
  return ctx
}
