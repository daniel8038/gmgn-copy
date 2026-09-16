"use client"

/**
 * 上图下表，中间是 GMGN 那种细分隔条（命中区域 5px）。
 *
 * 高度用 CSS Grid 的第一行锁死，拖动时**直接改 DOM 的 gridTemplateRows**，
 * 全程不 setState：分隔条本来就要触发一次布局，再叠一层 React 渲染只会更卡。
 * 组件因此是「无状态」的——尺寸的真相在 DOM + ref，React 只负责首帧和结构。
 */
import {
  useCallback,
  useEffect,
  useRef,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react"

const HANDLE = 5
const MIN_CHART = 200
const MIN_TAPE = 140
const INIT_CHART = 420
const KEY = "gmgn-lab:vsplit-v1"

type VSplitProps = {
  top: ReactNode
  bottom: ReactNode
}

/** 第一行 = 图表高度，第二行 = 分隔条，第三行吃掉剩下的 */
function rowsOf(chartPx: number) {
  return `${chartPx}px ${HANDLE}px minmax(${MIN_TAPE}px, 1fr)`
}

function loadChartPx() {
  try {
    const raw = localStorage.getItem(KEY)
    const n = raw ? Number(raw) : NaN
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

export function VSplit({ top, bottom }: VSplitProps) {
  const boxRef = useRef<HTMLDivElement>(null)
  /** 已提交的图表高度；拖动中的实时值也写在这里，不进 state */
  const chartPxRef = useRef(INIT_CHART)

  /** 上界取决于容器当前高度，所以每次都要重新算，不能缓存 */
  const clamp = useCallback((px: number) => {
    const total = boxRef.current?.clientHeight ?? 0
    const maxChart = Math.max(MIN_CHART, total - MIN_TAPE - HANDLE)
    return Math.round(Math.min(maxChart, Math.max(MIN_CHART, px)))
  }, [])

  const apply = useCallback((px: number) => {
    chartPxRef.current = px
    if (boxRef.current) boxRef.current.style.gridTemplateRows = rowsOf(px)
  }, [])

  // 补水：localStorage 只能在客户端读。这里走 DOM 而不是 setState，
  // 既避免首帧 SSR/CSR 内联样式不一致（hydration 报错），也省掉一次级联渲染
  useEffect(() => {
    const saved = loadChartPx()
    if (saved != null) apply(clamp(saved))

    // 窗口变矮时重新收敛，否则下面的列表会被挤没
    const box = boxRef.current
    if (!box || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(() => {
      const next = clamp(chartPxRef.current)
      if (next !== chartPxRef.current) apply(next)
    })
    ro.observe(box)
    return () => ro.disconnect()
  }, [apply, clamp])

  const commit = useCallback((px: number) => {
    apply(px)
    try {
      localStorage.setItem(KEY, String(px))
    } catch {
      /* 隐身模式写不了就算了 */
    }
  }, [apply])

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      // 指针捕获：拖出分隔条范围（甚至拖到 iframe 上）也照样收得到 move
      e.currentTarget.setPointerCapture(e.pointerId)
      const startY = e.clientY
      const startPx = chartPxRef.current
      const pointerId = e.pointerId
      const handle = e.currentTarget

      const onMove = (ev: globalThis.PointerEvent) => {
        if (ev.pointerId !== pointerId) return
        apply(clamp(startPx + (ev.clientY - startY)))
      }
      const onUp = (ev: globalThis.PointerEvent) => {
        if (ev.pointerId !== pointerId) return
        handle.removeEventListener("pointermove", onMove)
        handle.removeEventListener("pointerup", onUp)
        handle.removeEventListener("pointercancel", onUp)
        commit(chartPxRef.current) // 只在松手时落盘
      }

      handle.addEventListener("pointermove", onMove)
      handle.addEventListener("pointerup", onUp)
      handle.addEventListener("pointercancel", onUp)
    },
    [apply, clamp, commit],
  )

  // 分隔条可聚焦，方向键也能调（原生 separator 的无障碍约定）
  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 40 : 10
      if (e.key === "ArrowUp") commit(clamp(chartPxRef.current - step))
      else if (e.key === "ArrowDown") commit(clamp(chartPxRef.current + step))
      else return
      e.preventDefault()
    },
    [clamp, commit],
  )

  return (
    <div
      ref={boxRef}
      className="grid min-h-[1400px] min-w-0 flex-1 overflow-hidden"
      // 这个内联样式只用于首帧；之后由拖动直接改 DOM。
      // 值是常量，所以父组件重渲染时 React diff 不到变化，不会把拖好的高度冲掉。
      style={{ gridTemplateRows: rowsOf(INIT_CHART) }}
    >
      <div className="relative z-0 min-h-0 min-w-0 overflow-hidden [contain:strict]">{top}</div>
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="horizontal"
        aria-label="拖动调整图表和列表高度"
        className="relative z-20 cursor-row-resize select-none touch-none bg-[#1e2329] outline-none hover:bg-emerald-500/80 focus-visible:bg-emerald-400 active:bg-emerald-400"
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
      />
      <div className="relative z-10 min-h-0 min-w-0 overflow-hidden bg-[#0b0e11]">{bottom}</div>
    </div>
  )
}
