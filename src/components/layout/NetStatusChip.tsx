"use client"

/**
 * 底栏右下角网络稳定性指示灯：小圆点 + 延迟 + 帧率。
 * 采样都关在这个组件里，每秒的 fps 刷新不会波及底栏其它按钮。
 */
import { memo } from "react"
import { useNetStats, type NetLevel } from "@/hooks/useNetStats"

const TONE: Record<NetLevel, { dot: string; text: string; ring: string }> = {
  good: { dot: "bg-emerald-400", text: "text-emerald-400", ring: "shadow-[0_0_0_3px_rgba(52,211,153,0.15)]" },
  fair: { dot: "bg-amber-400", text: "text-amber-400", ring: "shadow-[0_0_0_3px_rgba(251,191,36,0.15)]" },
  poor: { dot: "bg-orange-500", text: "text-orange-400", ring: "shadow-[0_0_0_3px_rgba(249,115,22,0.15)]" },
  offline: { dot: "bg-red-500", text: "text-red-400", ring: "shadow-[0_0_0_3px_rgba(239,68,68,0.15)]" },
}

export const NetStatusChip = memo(function NetStatusChip() {
  const { ms, fps, level, label } = useNetStats()
  const tone = TONE[level]

  return (
    <div
      title={`网络 ${label} · 延迟 ${ms ?? "—"}ms · 渲染 ${fps}fps`}
      className={`flex shrink-0 items-center gap-1.5 rounded-md bg-white/[0.04] px-2 py-1 text-[11px] tabular-nums ${tone.text}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${tone.dot} ${tone.ring}`} />
      <span>{label}</span>
      <span>{ms === null ? "--" : ms} MS</span>
      <span className="text-white/20">|</span>
      <span>{fps} FPS</span>
    </div>
  )
})
