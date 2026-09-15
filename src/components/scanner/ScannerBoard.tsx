"use client"

/** 战壕首页：三列扫链 + 市值/价格展示开关（只影响卡片数字，不是图表）。 */
import { useState } from "react"
import { useScanner } from "@/hooks/useScanner"
import type { QuoteMode } from "@/lib/types"
import { DockShell } from "@/components/dock/DockShell"
import { AppHeader } from "@/components/layout/AppHeader"
import { TickerBar } from "@/components/layout/TickerBar"
import { TrenchToolbar } from "./TrenchToolbar"
import { TokenColumn } from "./TokenColumn"

export function ScannerBoard() {
  const { rows, byStatus, wsState } = useScanner()
  const [quote, setQuote] = useState<QuoteMode>("mcap")
  const [showKol, setShowKol] = useState(true)
  const empty = wsState === "live" ? "这一列暂时没有" : "先运行 npm run mock:ws"

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[#0b0e11] text-[#eaecef]">
      <AppHeader wsLive={wsState === "live"} />
      <TickerBar rows={rows} />
      <TrenchToolbar quote={quote} onQuote={setQuote} showKol={showKol} onShowKol={setShowKol} />
      <DockShell>
        <TokenColumn title="新创建" rows={byStatus.new} quote={quote} showKol={showKol} emptyHint={empty} />
        <TokenColumn title="即将打满" rows={byStatus.soon} quote={quote} showKol={showKol} emptyHint={empty} />
        <TokenColumn title="已开盘" rows={byStatus.graduated} quote={quote} showKol={showKol} emptyHint={empty} />
      </DockShell>
    </div>
  )
}
