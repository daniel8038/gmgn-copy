"use client"

/** 三列之一。行数靠 TokenCard 的 content-visibility 兜住，真盘量级再上虚拟滚动。 */
import { memo } from "react"
import type { QuoteMode, TokenRow } from "@/lib/types"
import { TokenCard } from "./TokenCard"

type TokenColumnProps = {
  title: string
  rows: TokenRow[]
  quote: QuoteMode
  showKol: boolean
  emptyHint: string
}

export const TokenColumn = memo(function TokenColumn({ title, rows, quote, showKol, emptyHint }: TokenColumnProps) {
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col border-r border-[#1e2329] last:border-r-0">
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#1e2329] px-3 text-[12px]">
        <span className="font-medium text-white">{title}</span>
        <div className="flex items-center gap-2 text-white/35">
          <span>MC</span>
          <span>P1</span>
          <span>P2</span>
          <span>P3</span>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {rows.length === 0 ? (
          <p className="px-3 py-10 text-center text-[12px] text-white/30">{emptyHint}</p>
        ) : (
          rows.map((row) => (
            <TokenCard key={row.id} row={row} quote={quote} showKol={showKol} />
          ))
        )}
      </div>
    </section>
  )
})
