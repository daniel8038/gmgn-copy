"use client"

/** 跑马灯：直接读扫链 Query 缓存里的 rows，没有第二条数据源。 */
import { memo } from "react"
import { fmtMcap, pctClass } from "@/lib/format"
import type { TokenRow } from "@/lib/types"

export const TickerBar = memo(function TickerBar({ rows }: { rows: TokenRow[] }) {
  const top = rows.slice(0, 8)
  if (top.length === 0) return null

  return (
    <div className="flex h-8 shrink-0 items-center gap-5 overflow-hidden border-b border-[#1e2329] bg-[#0b0e11] px-4 text-[12px]">
      {top.map((row) => (
        <span key={row.id} className="flex shrink-0 items-center gap-1.5 whitespace-nowrap tabular-nums">
          <span className="text-white/80">{row.symbol}</span>
          <span className="text-white/45">{fmtMcap(row.mcap)}</span>
          <span className={pctClass(row.changePct)}>
            {row.changePct >= 0 ? "+" : ""}
            {row.changePct.toFixed(1)}%
          </span>
        </span>
      ))}
    </div>
  )
})
