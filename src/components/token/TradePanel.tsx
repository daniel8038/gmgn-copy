"use client"

/** 买卖 UI 占位：只按现价换算数量，按钮 disabled，没有真正下单。 */
import { memo, useMemo, useState } from "react"
import { useTokenTicker } from "@/hooks/useTokenTicker"
import { fmtMcap, fmtPrice } from "@/lib/format"

type TradePanelProps = {
  id: string
  symbol: string
}

export const TradePanel = memo(function TradePanel({ id, symbol }: TradePanelProps) {
  const price = useTokenTicker(id).data?.price ?? 0
  const [side, setSide] = useState<"buy" | "sell">("buy")
  const [pay, setPay] = useState("0.1")

  const payNum = Number(pay) || 0
  const quote = useMemo(() => {
    if (price <= 0) return { receive: 0, receiveLabel: "—" }
    if (side === "buy") {
      return { receive: payNum / price, receiveLabel: symbol }
    }
    return { receive: payNum * price, receiveLabel: "BNB" }
  }, [payNum, price, side, symbol])

  return (
    <aside className="flex min-h-[1400px] w-[300px] shrink-0 flex-col border-l border-[#1e2329] bg-[#0e1114] p-3">
      <div className="mb-3 text-[12px] text-white/40">交易（占位，未接链）</div>
      <div className="mb-3 grid grid-cols-2 rounded-md bg-[#1a1f24] p-0.5 text-[13px]">
        <button
          type="button"
          onClick={() => setSide("buy")}
          className={`rounded py-1.5 ${side === "buy" ? "bg-emerald-500/20 text-emerald-400" : "text-white/45"}`}
        >
          买入
        </button>
        <button
          type="button"
          onClick={() => setSide("sell")}
          className={`rounded py-1.5 ${side === "sell" ? "bg-red-500/20 text-red-400" : "text-white/45"}`}
        >
          卖出
        </button>
      </div>

      <label className="text-[11px] text-white/40">{side === "buy" ? "支付 BNB" : `支付 ${symbol}`}</label>
      <input
        value={pay}
        onChange={(e) => setPay(e.target.value)}
        className="mt-1 rounded-md border border-white/10 bg-[#12161a] px-3 py-2 font-mono text-sm outline-none"
      />

      <div className="mt-3 rounded-md bg-[#12161a] px-3 py-2 text-[12px]">
        <div className="text-white/40">现价</div>
        <div className="font-mono text-white">{fmtPrice(price)}</div>
        <div className="mt-2 text-white/40">预计得到</div>
        <div className="font-mono text-emerald-400">
          {quote.receive.toLocaleString(undefined, { maximumFractionDigits: 6 })} {quote.receiveLabel}
        </div>
        <div className="mt-1 text-white/30">市值参考 {fmtMcap(price * 1_000_000_000)}</div>
      </div>

      <button
        type="button"
        disabled
        className="mt-4 rounded-md bg-white/10 py-2 text-sm text-white/35"
      >
        {side === "buy" ? "买入" : "卖出"}（下一步）
      </button>

      <div className="mt-4 flex-1 rounded-md border border-white/5 bg-[#12161a] p-3 text-[12px] text-white/30">
        <div className="mb-2 text-white/45">持仓观点（占位）</div>
        <p>分享你的持仓观点…</p>
      </div>
    </aside>
  )
})
