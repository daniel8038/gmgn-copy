"use client"

/** 假交易面板：选限价即用现价出预览线，拖线改输入；挂单才进列表。 */
import { memo, useEffect, useMemo, useRef, useState } from "react"
import { useTokenTicker } from "@/hooks/useTokenTicker"
import { fmtMcap, fmtPrice } from "@/lib/format"
import { createLimitOrder, makeDraft, orderLineColor, type LimitDraft, type LimitOrder, type LimitSide } from "@/lib/tv/limitOrder"

type TradePanelProps = {
  id: string
  symbol: string
  orders: LimitOrder[]
  draft: LimitDraft | null
  onDraftChange: (draft: LimitDraft | null) => void
  onPlace: (order: LimitOrder) => void
  onCancel: (id: string) => void
}

export const TradePanel = memo(function TradePanel({
  id,
  symbol,
  orders,
  draft,
  onDraftChange,
  onPlace,
  onCancel,
}: TradePanelProps) {
  const price = useTokenTicker(id).data?.price ?? 0
  const [side, setSide] = useState<LimitSide>("buy")
  const [kind, setKind] = useState<"market" | "limit">("limit")
  const [pay, setPay] = useState("0.1")
  const [limitPrice, setLimitPrice] = useState("")
  const seededPrice = useRef(false)

  const applyLimitPrice = (usd: number) => {
    if (!(usd > 0)) return
    setLimitPrice(fmtPrice(usd))
    onDraftChange(makeDraft(side, usd, Number(pay) || 0))
  }

  useEffect(() => {
    seededPrice.current = false
    setLimitPrice("")
    onDraftChange(null)
  }, [id, onDraftChange])

  useEffect(() => {
    if (kind !== "limit") {
      onDraftChange(null)
      return
    }
    if (price > 0 && !seededPrice.current) {
      seededPrice.current = true
      applyLimitPrice(price)
    }
    // 只在第一次有现价时写入，避免行情跳动把拖好的线拽回去
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seed once per token/limit mode
  }, [kind, price])

  useEffect(() => {
    if (kind !== "limit" || !draft) return
    const typed = Number(limitPrice)
    if (Math.abs(typed - draft.priceUsd) <= Math.max(Math.abs(draft.priceUsd) * 1e-8, 1e-12)) return
    setLimitPrice(fmtPrice(draft.priceUsd))
  }, [draft, kind, limitPrice])

  const payNum = Number(pay) || 0
  const limitNum = Number(limitPrice) || 0
  const usePrice = kind === "limit" && limitNum > 0 ? limitNum : price

  const quote = useMemo(() => {
    if (usePrice <= 0) return { receive: 0, receiveLabel: "—" }
    if (side === "buy") {
      return { receive: payNum / usePrice, receiveLabel: symbol }
    }
    return { receive: payNum * usePrice, receiveLabel: "BNB" }
  }, [payNum, usePrice, side, symbol])

  const canPlace = kind === "limit" && limitNum > 0 && payNum > 0

  return (
    <aside className="flex min-h-[1400px] w-[300px] shrink-0 flex-col border-l border-[#1e2329] bg-[#0e1114] p-3">
      <div className="mb-3 text-[12px] text-white/40">交易（假限价，未接链）</div>
      <div className="mb-2 grid grid-cols-2 rounded-md bg-[#1a1f24] p-0.5 text-[13px]">
        <button
          type="button"
          onClick={() => {
            setSide("buy")
            if (kind === "limit" && limitNum > 0) onDraftChange(makeDraft("buy", limitNum, payNum))
          }}
          className={`rounded py-1.5 ${side === "buy" ? "bg-emerald-500/20 text-emerald-400" : "text-white/45"}`}
        >
          买入
        </button>
        <button
          type="button"
          onClick={() => {
            setSide("sell")
            if (kind === "limit" && limitNum > 0) onDraftChange(makeDraft("sell", limitNum, payNum))
          }}
          className={`rounded py-1.5 ${side === "sell" ? "bg-red-500/20 text-red-400" : "text-white/45"}`}
        >
          卖出
        </button>
      </div>

      <div className="mb-3 grid grid-cols-2 rounded-md bg-[#1a1f24] p-0.5 text-[12px]">
        <button
          type="button"
          onClick={() => {
            seededPrice.current = true
            setKind("market")
            onDraftChange(null)
          }}
          className={`rounded py-1.5 ${kind === "market" ? "bg-white/10 text-white" : "text-white/45"}`}
        >
          市价
        </button>
        <button
          type="button"
          onClick={() => {
            setKind("limit")
            seededPrice.current = false
            if (price > 0) {
              seededPrice.current = true
              applyLimitPrice(price)
            }
          }}
          className={`rounded py-1.5 ${kind === "limit" ? "bg-white/10 text-white" : "text-white/45"}`}
        >
          限价
        </button>
      </div>

      {kind === "limit" && (
        <>
          <label className="text-[11px] text-white/40">限价（USD），可拖图上的线</label>
          <input
            value={limitPrice}
            onChange={(e) => {
              const next = e.target.value
              setLimitPrice(next)
              const n = Number(next)
              onDraftChange(n > 0 ? makeDraft(side, n, payNum) : null)
            }}
            className="mt-1 mb-2 rounded-md border border-white/10 bg-[#12161a] px-3 py-2 font-mono text-sm outline-none"
          />
        </>
      )}

      <label className="text-[11px] text-white/40">{side === "buy" ? "支付 BNB" : `支付 ${symbol}`}</label>
      <input
        value={pay}
        onChange={(e) => {
          const next = e.target.value
          setPay(next)
          if (kind === "limit" && limitNum > 0) onDraftChange(makeDraft(side, limitNum, Number(next) || 0))
        }}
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
        disabled={!canPlace}
        onClick={() => {
          const order = createLimitOrder(side, limitNum, payNum)
          if (order) onPlace(order)
        }}
        className={`mt-4 rounded-md py-2 text-sm ${
          canPlace
            ? side === "buy"
              ? "bg-emerald-500/80 text-black"
              : "bg-red-500/80 text-black"
            : "bg-white/10 text-white/35"
        }`}
      >
        {kind === "market" ? `${side === "buy" ? "买入" : "卖出"}（市价未接）` : `挂限价${side === "buy" ? "买" : "卖"}`}
      </button>

      <div className="mt-4 flex-1 rounded-md border border-white/5 bg-[#12161a] p-3 text-[12px]">
        <div className="mb-2 text-white/45">挂单 {orders.length ? `(${orders.length})` : ""}</div>
        {orders.length === 0 ? (
          <p className="text-white/30">图上那条线是预览：拖它改限价。点挂单后才会进列表，列表里的线也能拖。</p>
        ) : (
          <ul className="space-y-2">
            {orders.map((o) => (
              <li
                key={o.id}
                className="flex items-start justify-between gap-2 rounded border border-white/10 px-2 py-1.5"
                style={{ borderLeftColor: orderLineColor(o.side), borderLeftWidth: 3 }}
              >
                <div>
                  <div className={o.side === "buy" ? "text-emerald-400" : "text-red-400"}>
                    限价{o.side === "buy" ? "买" : "卖"}
                  </div>
                  <div className="font-mono text-white/80">{fmtPrice(o.priceUsd)}</div>
                  <div className="text-white/35">
                    {o.tokenQty.toLocaleString(undefined, { maximumFractionDigits: 4 })} {symbol}
                  </div>
                </div>
                <button type="button" onClick={() => onCancel(o.id)} className="shrink-0 text-white/40 hover:text-white">
                  撤
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  )
})
