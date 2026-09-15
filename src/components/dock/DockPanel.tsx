"use client"

/**
 * 一个工具窗。永远是 position:fixed，贴边只是换几何值，拖动中不换父节点。
 *
 * 跟手的关键：拖动期间只写 node.style.transform = translate3d(Δ指针)，
 * 位移严格等于指针位移 → 光标和窗口零误差，且全程不触发 React 渲染。
 */
import dynamic from "next/dynamic"
import { useRef } from "react"
import { useDock } from "@/components/dock/DockProvider"
import {
  DOCK_MAX_W,
  DOCK_MIN_H,
  DOCK_MIN_W,
  DOCK_SIDE_W,
  DOCK_TABS,
  resolveZone,
  type DockId,
  type DockPanel as Panel,
} from "@/lib/dock"

// 工具窗内容不开窗就永远用不到，单独切一个 chunk，别压在首屏包里
const DockBody = dynamic(() => import("@/components/dock/DockBodies").then((m) => m.DockBody), {
  ssr: false,
})

export function DockPanel({ id, panel }: { id: DockId; panel: Panel }) {
  const { close, raise, liftToFloat, drop, setSize, showHint } = useDock()
  const nodeRef = useRef<HTMLDivElement | null>(null)
  const title = DOCK_TABS.find((t) => t.id === id)?.title ?? id
  const docked = panel.zone !== "float"

  const geometry: React.CSSProperties = docked
    ? {
        top: "var(--dock-top, 0px)",
        height: "var(--dock-h, 100vh)",
        width: DOCK_SIDE_W,
        ...(panel.zone === "left" ? { left: 0 } : { right: 0 }),
      }
    : { left: panel.x, top: panel.y, width: panel.w, height: panel.h }

  const startDrag = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    if ((e.target as HTMLElement).closest("[data-dock-static]")) return
    const node = nodeRef.current
    if (!node) return

    e.preventDefault()
    node.setPointerCapture(e.pointerId)
    raise(id)

    const rect = node.getBoundingClientRect()
    const baseX = rect.left
    const baseY = rect.top
    const startX = e.clientX
    const startY = e.clientY
    let dx = 0
    let dy = 0

    // 贴边 → 就地变浮窗：左上角不动，光标相对标题栏的位置不变，所以不会跳
    if (docked) liftToFloat(id, { x: baseX, y: baseY })

    node.style.willChange = "transform"
    node.style.transition = "none"
    node.dataset.dragging = "true"

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return
      dx = ev.clientX - startX
      dy = ev.clientY - startY
      node.style.transform = `translate3d(${dx}px, ${dy}px, 0)`
      showHint(resolveZone(ev.clientX))
    }

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return
      node.removeEventListener("pointermove", onMove)
      node.removeEventListener("pointerup", onUp)
      node.removeEventListener("pointercancel", onUp)
      node.style.transform = ""
      node.style.willChange = ""
      node.style.removeProperty("transition")
      delete node.dataset.dragging
      showHint(null)
      drop(id, { x: baseX + dx, y: baseY + dy }, resolveZone(ev.clientX))
    }

    node.addEventListener("pointermove", onMove)
    node.addEventListener("pointerup", onUp)
    node.addEventListener("pointercancel", onUp)
  }

  const startResize = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const node = nodeRef.current
    if (!node) return
    e.preventDefault()
    e.stopPropagation()
    node.setPointerCapture(e.pointerId)
    raise(id)

    const startX = e.clientX
    const startY = e.clientY
    let w = panel.w
    let h = panel.h

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return
      w = Math.min(DOCK_MAX_W, Math.max(DOCK_MIN_W, panel.w + (ev.clientX - startX)))
      h = Math.min(
        window.innerHeight - 64,
        Math.max(DOCK_MIN_H, panel.h + (ev.clientY - startY)),
      )
      node.style.width = `${w}px`
      node.style.height = `${h}px`
    }
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return
      node.removeEventListener("pointermove", onMove)
      node.removeEventListener("pointerup", onUp)
      node.removeEventListener("pointercancel", onUp)
      setSize(id, { x: panel.x, y: panel.y, w, h })
    }

    node.addEventListener("pointermove", onMove)
    node.addEventListener("pointerup", onUp)
    node.addEventListener("pointercancel", onUp)
  }

  return (
    <div
      ref={nodeRef}
      data-dock-panel={id}
      className={`fixed flex flex-col overflow-hidden border-[#2b3139] bg-[#161a1e] ${
        docked
          ? panel.zone === "left"
            ? "border-r"
            : "border-l"
          : "rounded-xl border shadow-[0_16px_48px_rgba(0,0,0,0.55)]"
      }`}
      style={{ ...geometry, zIndex: 60 + panel.z }}
      onPointerDown={() => raise(id)}
    >
      <div
        className="flex h-9 shrink-0 cursor-grab touch-none select-none items-center gap-2 border-b border-white/8 px-3 text-[13px] active:cursor-grabbing"
        onPointerDown={startDrag}
      >
        <span className="text-white/30">⋮⋮</span>
        <span className="truncate font-medium text-white">{title}</span>
        <button
          type="button"
          data-dock-static
          aria-label="关闭"
          className="ml-auto rounded px-1.5 text-white/45 hover:bg-white/10 hover:text-white"
          onClick={() => close(id)}
        >
          ×
        </button>
      </div>

      <div data-dock-static className="min-h-0 flex-1 overflow-hidden">
        <DockBody id={id} />
      </div>

      {!docked && (
        <div
          data-dock-static
          className="absolute bottom-0 right-0 h-4 w-4 cursor-se-resize touch-none"
          onPointerDown={startResize}
        >
          <div className="absolute bottom-1 right-1 h-2 w-2 border-b border-r border-white/25" />
        </div>
      )}
    </div>
  )
}
