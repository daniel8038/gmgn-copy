"use client";

/**
 * 图表下方：活动（成交流）+ 持有者。
 * 新成交 WS 插入；持有者 HTTP。两表都虚拟滚动。
 */
import { memo, useMemo, useState } from "react";
import { useTapeTab } from "@/components/layout/TapeTabContext";
import { VirtualRows } from "@/components/token/VirtualRows";
import { useTokenHolders } from "@/hooks/useTokenHolders";
import { useTokenTrades } from "@/hooks/useTokenTrades";
import {
  fmtCompact,
  fmtMcap,
  pctClass,
  shortAddr,
  timeAgo,
} from "@/lib/format";
import type { HolderRow, TradeRow } from "@/lib/types";

type TradeFilter = "all" | "kol";

// 模块级常量：传给虚拟列表的函数必须是稳定引用，否则每次渲染都会重建测量器
const EMPTY: never[] = [];
const tradeKey = (row: TradeRow) => row.id;
const holderKey = (row: HolderRow) => row.id;
const renderTrade = (row: TradeRow) => <ActivityRow row={row} />;
const renderHolder = (row: HolderRow, i: number) => (
  <HolderRowView row={row} rank={i + 1} />
);

// 每来一笔成交整张表都会重渲；memo 之后只有新行真正渲染，老行按 key 原地复用
const ActivityRow = memo(function ActivityRow({ row }: { row: TradeRow }) {
  const tone = row.side === "buy" ? "text-emerald-400" : "text-red-400";
  return (
    <div className="grid h-9 grid-cols-[52px_44px_72px_72px_80px_64px_1fr] items-center gap-2 px-3 text-[12px]">
      <span className="text-white/40">{timeAgo(row.ts)}</span>
      <span
        className={row.side === "buy" ? "text-emerald-400" : "text-red-400"}
      >
        {row.side === "buy" ? "买入" : "卖出"}
      </span>
      <span className="text-white/80">{fmtMcap(row.mcap)}</span>
      <span className="text-white/55">{fmtCompact(row.amount)}</span>
      <span className={tone}>{fmtMcap(row.usd)}</span>
      <span className="text-white/40">${row.gas.toFixed(3)}</span>
      <span className="flex min-w-0 items-center justify-end gap-1 truncate text-white/55">
        {row.tag === "kol" && (
          <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-300">
            KOL
          </span>
        )}
        {row.label || shortAddr(row.wallet)}
      </span>
    </div>
  );
});

const HolderRowView = memo(function HolderRowView({
  row,
  rank,
}: {
  row: HolderRow;
  rank: number;
}) {
  return (
    <div className="grid h-11 grid-cols-[1.4fr_0.9fr_1.1fr_0.9fr_0.9fr_0.8fr] items-center gap-2 border-b border-white/[0.04] px-3 text-[12px]">
      <span className="flex min-w-0 items-center gap-2 truncate">
        <span className="w-5 text-white/30">{rank}</span>
        <span className="truncate text-white/80">
          {row.label || shortAddr(row.wallet)}
        </span>
      </span>
      <span>
        {fmtMcap(row.usd)}
        <span className="ml-1 text-white/35">
          {(row.pct * 100).toFixed(2)}%
        </span>
      </span>
      <span className="text-white/45">
        {fmtMcap(row.bought)} / {fmtMcap(row.sold)}
      </span>
      <span className={pctClass(row.pnl)}>
        {row.pnl >= 0 ? "+" : ""}
        {fmtMcap(Math.abs(row.pnl))}
      </span>
      <span className="text-white/40">${row.bnb.toFixed(3)}</span>
      <span className="text-right text-white/35">
        {Math.max(1, Math.round(row.holdMs / 36e5))}h
      </span>
    </div>
  );
});

export const TokenTape = memo(function TokenTape({
  tokenId,
}: {
  tokenId: string;
}) {
  const { tab } = useTapeTab();
  const [filter, setFilter] = useState<TradeFilter>("all");
  const trades = useTokenTrades(tokenId);
  const holders = useTokenHolders(tokenId);

  const rows = useMemo(() => {
    const list = trades.data ?? EMPTY;
    if (filter === "kol") return list.filter((t) => t.tag === "kol");
    return list;
  }, [trades.data, filter]);
  const holderRows = holders.data?.holders ?? EMPTY;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[#0b0e11]">
      {tab === "activity" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-8 shrink-0 items-center gap-2 border-b border-[#1e2329] bg-[#0b0e11] px-3 text-[11px] text-white/40">
            {(["all", "kol"] as const).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={filter === id ? "text-white" : ""}
              >
                {id === "all" ? "全部" : "KOL"}
              </button>
            ))}
          </div>
          <div className="grid h-7 shrink-0 grid-cols-[52px_44px_72px_72px_80px_64px_1fr] gap-2 bg-[#0b0e11] px-3 text-[11px] text-white/35">
            <span>时间</span>
            <span>类型</span>
            <span>市值</span>
            <span>数量</span>
            <span>总额 USD</span>
            <span>Gas</span>
            <span className="text-right">交易者</span>
          </div>
          <VirtualRows
            items={rows}
            rowHeight={36}
            getKey={tradeKey}
            renderRow={renderTrade}
          />
        </div>
      )}

      {tab === "holders" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex h-8 shrink-0 items-center gap-4 overflow-hidden whitespace-nowrap border-b border-[#1e2329] bg-[#0b0e11] px-3 text-[11px] text-white/45">
            <span>人数 {fmtCompact(holders.data?.stats.count ?? holders.data?.holders.length ?? 0)}</span>
            <span>
              Top10{" "}
              {(holders.data ? holders.data.stats.top10 * 100 : 0).toFixed(1)}%
            </span>
            <span>
              人均 {holders.data ? fmtMcap(holders.data.stats.avgUsd) : "—"}
            </span>
          </div>
          <div className="grid h-7 shrink-0 grid-cols-[1.4fr_0.9fr_1.1fr_0.9fr_0.9fr_0.8fr] gap-2 bg-[#0b0e11] px-3 text-[11px] text-white/35">
            <span>钱包</span>
            <span>持仓</span>
            <span>买入 / 卖出</span>
            <span>未实现</span>
            <span>BNB</span>
            <span className="text-right">持仓时长</span>
          </div>
          <VirtualRows
            items={holderRows}
            rowHeight={44}
            getKey={holderKey}
            renderRow={renderHolder}
          />
        </div>
      )}
    </div>
  );
});
