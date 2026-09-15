"use client"

/**
 * 详情工作台：上图下表，中间横条可拖，改两边高度。
 */
import { useState } from "react"
import { DockShell } from "@/components/dock/DockShell"
import { AppHeader } from "@/components/layout/AppHeader"
import { TokenHeader } from "@/components/token/TokenHeader"
import { TokenTape } from "@/components/token/TokenTape"
import { TradePanel } from "@/components/token/TradePanel"
import { TvChart } from "@/components/token/TvChart"
import { VSplit } from "@/components/token/VSplit"
import { useFeedStatus } from "@/hooks/useFeed"
import { useTokenTicker } from "@/hooks/useTokenTicker"
import { DEFAULT_CHART_VIEW, MOCK_BNB_USD } from "@/lib/tv/chartView"

export function TokenWorkspace({ id }: { id: string }) {
  const status = useFeedStatus()
  const { data: token, isError, isPending } = useTokenTicker(id)
  const [view, setView] = useState(DEFAULT_CHART_VIEW)
  // 供给当常数：图表切市值 = 每根价格 K × supply
  const supply = token ? token.mcap / Math.max(token.price, 1e-12) : 0

  return (
    <div className="min-h-full bg-[#0b0e11] text-[#eaecef]">
      <div className="sticky top-0 z-50 bg-[#0e1114]">
        <AppHeader wsLive={status === "live"} />
      </div>
      {isPending && <div className="p-6 text-sm text-white/40">加载代币…</div>}
      {isError && <div className="p-6 text-sm text-red-400">拉不到代币，请先 npm run mock:ws</div>}
      {token && (
        <>
          <div className="sticky top-12 z-40 bg-[#0b0e11]">
            <TokenHeader token={token} />
          </div>
          <DockShell className="min-h-[1400px]">
            <VSplit
              top={
                <TvChart
                  tokenId={token.id}
                  symbol={token.symbol}
                  view={view}
                  onViewChange={setView}
                  supply={supply}
                  bnbUsd={MOCK_BNB_USD}
                />
              }
              bottom={<TokenTape tokenId={token.id} />}
            />
            <TradePanel symbol={token.symbol} price={token.price} />
          </DockShell>
        </>
      )}
    </div>
  )
}
