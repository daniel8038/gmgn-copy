"use client"

/**
 * 贴边不是把面板塞进 flex 列，而是「留一个占位 + 面板 fixed 盖上去」。
 * 这样拖动时永远不需要移动 DOM 节点，也就没有跳变。
 */
import { useEffect, useRef, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { DockPanel } from "@/components/dock/DockPanel"
import { useDock } from "@/components/dock/DockProvider"
import { DOCK_SIDE_W, DOCK_TABS } from "@/lib/dock"

export function DockShell({ children, className = "" }: { children: ReactNode; className?: string }) {
  const { panels, mounted, hintLeftRef, hintRightRef } = useDock()
  const shellRef = useRef<HTMLDivElement | null>(null)

  const ids = DOCK_TABS.map((t) => t.id)
  const open = ids.filter((id) => panels[id].open)
  const leftId = open.find((id) => panels[id].zone === "left")
  const rightId = open.find((id) => panels[id].zone === "right")

  // 贴边面板的纵向范围 = 本区域在视口里的可见部分，用 CSS 变量传，避免重渲染
  useEffect(() => {
    const el = shellRef.current
    if (!el) return
    let raf = 0
    const apply = () => {
      raf = 0
      const r = el.getBoundingClientRect()
      const top = Math.max(0, r.top)
      const bottom = Math.min(window.innerHeight, r.bottom)
      const root = document.documentElement
      root.style.setProperty("--dock-top", `${top}px`)
      root.style.setProperty("--dock-h", `${Math.max(160, bottom - top)}px`)
    }
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(apply)
    }
    const scrollOpts = { capture: true, passive: true } as const
    apply()
    window.addEventListener("resize", schedule, { passive: true })
    window.addEventListener("scroll", schedule, scrollOpts)
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      window.removeEventListener("resize", schedule)
      window.removeEventListener("scroll", schedule, scrollOpts)
      ro.disconnect()
    }
  }, [])

  return (
    <div ref={shellRef} className={`relative flex min-h-0 min-w-0 flex-1 items-stretch ${className}`}>
      {leftId && <div className="shrink-0" style={{ width: DOCK_SIDE_W }} aria-hidden />}
      <div className="flex min-h-0 min-w-0 flex-1">{children}</div>
      {rightId && <div className="shrink-0" style={{ width: DOCK_SIDE_W }} aria-hidden />}

      {mounted &&
        createPortal(
          <>
            <div
              ref={hintLeftRef}
              aria-hidden
              className="pointer-events-none fixed left-0 z-55 border-r-2 border-dashed border-emerald-400 bg-emerald-500/12 opacity-0 transition-opacity duration-100"
              style={{ width: DOCK_SIDE_W, top: "var(--dock-top, 0px)", height: "var(--dock-h, 100vh)" }}
            />
            <div
              ref={hintRightRef}
              aria-hidden
              className="pointer-events-none fixed right-0 z-55 border-l-2 border-dashed border-emerald-400 bg-emerald-500/12 opacity-0 transition-opacity duration-100"
              style={{ width: DOCK_SIDE_W, top: "var(--dock-top, 0px)", height: "var(--dock-h, 100vh)" }}
            />
            {open.map((id) => (
              <DockPanel key={id} id={id} panel={panels[id]} />
            ))}
          </>,
          document.body,
        )}
    </div>
  )
}
