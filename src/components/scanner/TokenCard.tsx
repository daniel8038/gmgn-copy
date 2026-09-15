"use client"

/**
 * 点卡片进 /token/[id]。KOL 小头像可关；MC/价格跟工具条 quote 走。
 *
 * 扫链每批推 30+ 行，但真正变动的只有几行；Query 的结构共享会保留没变的行对象，
 * 配合这里的 memo，一批推送只重渲染真正跳动的那几张卡。
 */
import Link from "next/link"
import { memo } from "react"
import { avatarUrl, fmtMcap, fmtPrice, pctClass, shortAddr, timeAgo } from "@/lib/format"
import type { QuoteMode, TokenRow } from "@/lib/types"

type TokenCardProps = {
  row: TokenRow
  quote: QuoteMode
  showKol: boolean
}

export const TokenCard = memo(function TokenCard({ row, quote, showKol }: TokenCardProps) {
  const quoteValue = quote === "mcap" ? fmtMcap(row.mcap) : fmtPrice(row.price)

  // content-visibility：滚出视口的卡片浏览器直接跳过布局/绘制，省掉一套虚拟列表
  return (
    <Link
      href={`/token/${row.id}`}
      className="flex gap-2.5 border-b border-[#1e2329] px-3 py-2.5 [contain-intrinsic-size:auto_96px] [content-visibility:auto] hover:bg-white/[0.03]"
    >
      <div className="relative shrink-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={avatarUrl(row.id)}
          alt=""
          width={44}
          height={44}
          loading="lazy"
          decoding="async"
          className="h-11 w-11 rounded-lg bg-[#1a1f24] object-cover"
        />
        {showKol && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl(row.kol)}
            alt=""
            width={16}
            height={16}
            loading="lazy"
            decoding="async"
            className="absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full border border-[#111] bg-[#222]"
          />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 truncate">
              <span className="truncate text-[13px] font-semibold text-white">{row.symbol}</span>
              <span className="truncate text-[12px] text-white/40">{row.name}</span>
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-white/35">
              <span>{timeAgo(row.createdAt)}</span>
              <span className="truncate">{row.quote}</span>
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-[13px] font-medium text-white">
              {quote === "mcap" ? "MC " : ""}
              {quoteValue}
            </div>
            <div className={`text-[11px] ${pctClass(row.changePct)}`}>
              {row.changePct >= 0 ? "+" : ""}
              {row.changePct.toFixed(1)}%
            </div>
          </div>
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-white/40">
          <span>{shortAddr(row.contract)}</span>
          <span>👥 {row.holders}</span>
          <span>💬 {row.comments}</span>
          <span>Vol {fmtMcap(row.volume)}</span>
        </div>

        <div className="mt-1.5 flex items-center gap-2">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full bg-emerald-500"
              style={{ width: `${Math.min(100, row.progress * 100)}%` }}
            />
          </div>
          <span className="w-8 text-right text-[10px] text-white/35">
            {Math.round(row.progress * 100)}%
          </span>
          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-400">
            买入
          </span>
        </div>
      </div>
    </Link>
  )
})
