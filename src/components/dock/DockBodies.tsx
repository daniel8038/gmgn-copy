"use client"

/** 工具窗内容全部占位，不接真实接口。 */
import Link from "next/link"
import type { DockId } from "@/lib/dock"

const FAKE_WATCH = [
  { id: "tok_0", symbol: "convic", mcap: "71.27K", chg: "+11.4K%", up: true },
  { id: "tok_1", symbol: "COFFEE", mcap: "295", chg: "-35.04%", up: false },
  { id: "tok_2", symbol: "BREW", mcap: "16.78K", chg: "-45.88%", up: false },
  { id: "tok_3", symbol: "memes", mcap: "468", chg: "-3.04%", up: false },
]

function WatchBody() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-white/8 px-3 py-2 text-[11px] text-white/45">
        <span className="rounded border border-white/10 px-1.5 py-0.5">高级</span>
        <span className="rounded bg-white/10 px-1.5 py-0.5 text-white">P1</span>
        <span className="px-1.5 py-0.5">P2</span>
        <span className="px-1.5 py-0.5">P3</span>
        <input
          readOnly
          placeholder="搜索代币"
          className="ml-auto w-[110px] rounded bg-[#0b0e11] px-2 py-1 text-[11px] outline-none"
        />
      </div>
      <div className="flex shrink-0 gap-3 px-3 py-2 text-[12px]">
        <span className="text-white">全部</span>
        <span className="text-white/35">默认</span>
      </div>
      <div className="flex shrink-0 justify-between px-3 pb-1 text-[11px] text-white/35">
        <span>币种 / 交易数</span>
        <span>价格 / 24h %</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {FAKE_WATCH.map((row) => (
          <Link
            key={row.id}
            href={`/token/${row.id}`}
            className="flex items-center justify-between px-3 py-2 hover:bg-white/5"
          >
            <div>
              <div className="text-[13px] text-white">{row.symbol}</div>
              <div className="text-[11px] text-white/35">{row.mcap}</div>
            </div>
            <div className={`text-right text-[12px] ${row.up ? "text-emerald-400" : "text-red-400"}`}>
              {row.chg}
            </div>
          </Link>
        ))}
      </div>
    </div>
  )
}

function Placeholder({ text }: { text: string }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-[12px] text-white/35">
      {text}
    </div>
  )
}

export function DockBody({ id }: { id: DockId }) {
  if (id === "watchlist") return <WatchBody />
  if (id === "positions") return <Placeholder text="仓位占位，没有链上仓位数据。" />
  if (id === "orders") return <Placeholder text="委托单占位，没有真实下单。" />
  if (id === "analysis") return <Placeholder text="分析占位。" />
  return <Placeholder text="交易者占位。" />
}
