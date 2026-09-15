"use client"

/** 战壕工具条：链切换是假的；KOL/MC 只改列表展示，和详情图表开关不是同一份 state。 */
import type { QuoteMode } from "@/lib/types"

type TrenchToolbarProps = {
  quote: QuoteMode
  onQuote: (v: QuoteMode) => void
  showKol: boolean
  onShowKol: (v: boolean) => void
}

export function TrenchToolbar({ quote, onQuote, showKol, onShowKol }: TrenchToolbarProps) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-3 border-b border-[#1e2329] px-4 text-[13px]">
      <span className="text-white">战壕</span>
      <div className="flex items-center gap-1 rounded-md bg-[#1a1f24] p-0.5 text-[12px]">
        <span className="rounded px-2 py-0.5 text-white/40">SOL</span>
        <span className="rounded bg-white/10 px-2 py-0.5 text-white">BSC</span>
        <span className="rounded px-2 py-0.5 text-white/40">HOOD</span>
      </div>
      <span className="text-white/35">1d</span>
      <div className="ml-auto flex items-center gap-3 text-[12px] text-white/50">
        <label className="flex cursor-pointer items-center gap-1.5">
          <input type="checkbox" checked={showKol} onChange={(e) => onShowKol(e.target.checked)} />
          KOL
        </label>
        <div className="flex rounded bg-[#1a1f24] p-0.5">
          <button
            type="button"
            onClick={() => onQuote("mcap")}
            className={`rounded px-2 py-0.5 ${quote === "mcap" ? "bg-white/10 text-white" : ""}`}
          >
            MC
          </button>
          <button
            type="button"
            onClick={() => onQuote("price")}
            className={`rounded px-2 py-0.5 ${quote === "price" ? "bg-white/10 text-white" : ""}`}
          >
            价格
          </button>
        </div>
        <span>自定义</span>
      </div>
    </div>
  )
}
