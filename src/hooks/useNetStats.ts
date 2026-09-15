"use client"

/**
 * 底栏网络指示灯的数据源：
 * - ms：WS ping/pong 往返时延（feed 单例统一测，页面里开多少个组件都只有一条心跳）
 * - fps：rAF 累计帧数，每秒结算一次；标签页切到后台就停采样，避免白烧一个 rAF
 */
import { useEffect, useState } from "react"
import { useFeedStatus } from "@/hooks/useFeed"
import { feed } from "@/lib/feed"

export type NetLevel = "good" | "fair" | "poor" | "offline"

export type NetStats = {
  ms: number | null
  fps: number
  level: NetLevel
  label: string
}

const LABEL: Record<NetLevel, string> = {
  good: "流畅",
  fair: "一般",
  poor: "拥堵",
  offline: "离线",
}

function levelOf(ms: number | null, fps: number, online: boolean): NetLevel {
  if (!online || ms === null) return "offline"
  if (ms > 300 || fps < 25) return "poor"
  if (ms > 120 || fps < 45) return "fair"
  return "good"
}

export function useNetStats(): NetStats {
  const status = useFeedStatus()
  const [ms, setMs] = useState<number | null>(() => feed.getLatency())
  const [fps, setFps] = useState(60)

  useEffect(() => feed.onLatency(setMs), [])

  useEffect(() => {
    let raf = 0
    let frames = 0
    let last = performance.now()

    const loop = (now: number) => {
      frames += 1
      const span = now - last
      if (span >= 1000) {
        const next = Math.round((frames * 1000) / span)
        // 只有肉眼能看出的变化才 setState，别每秒都推一次相同值下去
        setFps((prev) => (Math.abs(prev - next) >= 2 ? next : prev))
        frames = 0
        last = now
      }
      raf = requestAnimationFrame(loop)
    }

    const start = () => {
      if (raf) return
      frames = 0
      last = performance.now()
      raf = requestAnimationFrame(loop)
    }
    const stop = () => {
      if (!raf) return
      cancelAnimationFrame(raf)
      raf = 0
    }
    const onVisibility = () => (document.hidden ? stop() : start())

    start()
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      stop()
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [])

  const level = levelOf(ms, fps, status === "live")
  return { ms, fps, level, label: LABEL[level] }
}
