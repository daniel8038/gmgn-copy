"use client"

import Link from "next/link"
import { memo } from "react"
import { useTokenTicker } from "@/hooks/useTokenTicker"
import { fmtMcap, fmtPrice, shortAddr } from "@/lib/format"

/**
 * 详情顶栏现价/MC 来自 token ticker（HTTP 快照 + WS 打补丁），和图表 Y 轴开关无关。
 * 自己订阅缓存，这样价格刷新只重渲染这一条，不会牵动工作台。
 */
export const TokenHeader = memo(function TokenHeader({ id }: { id: string }) {
  const { data: token } = useTokenTicker(id)
  if (!token) return <div className="h-14 shrink-0 border-b border-[#1e2329]" />

  return (
    <div className="flex h-14 shrink-0 items-center gap-4 border-b border-[#1e2329] px-4">
      <Link href="/" className="text-[12px] text-white/40 hover:text-white">
        ← 战壕
      </Link>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-[15px] font-semibold text-white">{token.symbol}</span>
          <span className="truncate text-[12px] text-white/40">{token.name}</span>
        </div>
        <div className="text-[11px] text-white/35">{shortAddr(token.contract)}</div>
      </div>
      <div className="ml-auto text-right">
        <div className="font-mono text-[15px] tabular-nums text-white">{fmtPrice(token.price)}</div>
        <div className="text-[11px] tabular-nums text-white/40">MC {fmtMcap(token.mcap)}</div>
      </div>
    </div>
  )
})
