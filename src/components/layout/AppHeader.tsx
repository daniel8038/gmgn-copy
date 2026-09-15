"use client"

import Link from "next/link"
import { useDock } from "@/components/dock/DockProvider"

/** 全站顶栏。WS live 表示单例 feed 已连上 8787，不是每个页面自己连。 */
type AppHeaderProps = {
  wsLive: boolean
}

export function AppHeader({ wsLive }: AppHeaderProps) {
  const dock = useDock()
  return (
    <header className="flex h-12 shrink-0 items-center gap-4 border-b border-[#1e2329] bg-[#0e1114] px-4 text-[13px]">
      <Link href="/" className="flex items-center gap-2">
        <span className="text-base font-bold tracking-tight text-white">GMGN</span>
        <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-400">LAB</span>
      </Link>
      <nav className="hidden items-center gap-4 text-white/55 md:flex">
        <Link href="/" className="text-white">
          战壕
        </Link>
        <span>热门</span>
        <button
          type="button"
          onClick={() => dock.toggle("watchlist")}
          className={dock.panels.watchlist.open ? "text-white" : ""}
        >
          收藏
        </button>
        <span>跟单</span>
        <span>监控</span>
        <span>追踪</span>
        <span>资产</span>
      </nav>
      <div className="ml-auto flex items-center gap-3">
        <span
          className={`rounded px-2 py-0.5 text-[11px] ${
            wsLive ? "bg-emerald-500/15 text-emerald-400" : "bg-amber-500/15 text-amber-300"
          }`}
        >
          {wsLive ? "WS live" : "等待 8787"}
        </span>
        <div className="hidden h-8 w-56 items-center rounded-md bg-[#1a1f24] px-3 text-white/35 lg:flex">
          搜索代币名、合约、钱包
        </div>
        <span className="hidden text-white/50 sm:inline">BSC</span>
        <button type="button" className="rounded-md bg-[#1a1f24] px-3 py-1.5 text-white/80">
          连接
        </button>
      </div>
    </header>
  )
}
