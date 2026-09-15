"use client"

import { useCallback, useRef, useState, type PointerEvent, type ReactNode } from "react"

const HANDLE = 5
const MIN_CHART = 200
const MIN_TAPE = 140
const INIT_CHART = 420

type VSplitProps = {
  top: ReactNode
  bottom: ReactNode
}

/**
 * 上图下表，中间是 GMGN 那种 1px 分隔线（命中区域约 5px）。
 * 用 grid 锁死两行高度，图表 iframe 必须 overflow:hidden，否则会盖到表格上。
 */
export function VSplit({ top, bottom }: VSplitProps) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [chartPx, setChartPx] = useState(INIT_CHART)
  const drag = useRef<{ startY: number; startChart: number } | null>(null)

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = { startY: e.clientY, startChart: chartPx }
    },
    [chartPx],
  )

  const onPointerMove = useCallback((e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !boxRef.current) return
    const total = boxRef.current.clientHeight
    const maxChart = Math.max(MIN_CHART, total - MIN_TAPE - HANDLE)
    const next = drag.current.startChart + (e.clientY - drag.current.startY)
    setChartPx(Math.round(Math.min(maxChart, Math.max(MIN_CHART, next))))
  }, [])

  const onPointerUp = useCallback(() => {
    drag.current = null
  }, [])

  return (
    <div
      ref={boxRef}
      className="grid min-h-[1400px] min-w-0 flex-1 overflow-hidden"
      style={{ gridTemplateRows: `${chartPx}px ${HANDLE}px minmax(${MIN_TAPE}px, 1fr)` }}
    >
      <div className="relative z-0 min-h-0 min-w-0 overflow-hidden [contain:strict]">{top}</div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="拖动调整图表和列表高度"
        className="relative z-20 cursor-row-resize select-none touch-none bg-[#1e2329] hover:bg-emerald-500/80 active:bg-emerald-400"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />
      <div className="relative z-10 min-h-0 min-w-0 overflow-hidden bg-[#0b0e11]">{bottom}</div>
    </div>
  )
}
