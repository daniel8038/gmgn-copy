"use client"

/**
 * 详情工作台：上图下表，中间横条可拖，改两边高度。
 *
 * 这一层只读 meta（不含价格），价格跳动由 TokenHeader / TradePanel 各自订阅。
 * 后端 120ms 推一条 bar，如果在这里 useQuery 全量行情，就是每秒 8 次
 * 把图表 + 成交表整棵树重渲染一遍。
 */
import dynamic from "next/dynamic"
import { useState } from "react"
import { DockShell } from "@/components/dock/DockShell"
import { AppHeader } from "@/components/layout/AppHeader"
import { TokenHeader } from "@/components/token/TokenHeader"
import { TokenTape } from "@/components/token/TokenTape"
import { TradePanel } from "@/components/token/TradePanel"
import { VSplit } from "@/components/token/VSplit"
import { useFeedStatus } from "@/hooks/useFeed"
import { useTokenMeta, useTokenTickerSync } from "@/hooks/useTokenTicker"
import { DEFAULT_CHART_VIEW, MOCK_BNB_USD } from "@/lib/tv/chartView"

// 图表容器 + datafeed 只有详情页用得上，而且它必须在浏览器里跑（要摸 window.TradingView）。
// 拆成独立 chunk：首页的包里不再带这坨，详情页也能先把顶栏和成交表画出来。
const TvChart = dynamic(() => import("@/components/token/TvChart").then((m) => m.TvChart), {
  ssr: false,
  loading: () => <div className="h-full w-full bg-[#0b0e11]" />,
})

export function TokenWorkspace({ id }: { id: string }) {
  const status = useFeedStatus()
  useTokenTickerSync(id)
  const { data: meta, isError, isPending } = useTokenMeta(id)
  const [view, setView] = useState(DEFAULT_CHART_VIEW)

  return (
    <div className="min-h-full bg-[#0b0e11] text-[#eaecef]">
      <div className="sticky top-0 z-50 bg-[#0e1114]">
        <AppHeader wsLive={status === "live"} />
      </div>
      {isPending && <div className="p-6 text-sm text-white/40">加载代币…</div>}
      {isError && <div className="p-6 text-sm text-red-400">拉不到代币，请先 npm run mock:ws</div>}
      {meta && (
        <>
          <div className="sticky top-12 z-40 bg-[#0b0e11]">
            <TokenHeader id={meta.id} />
          </div>
          <DockShell className="min-h-[1400px]">
            <VSplit
              top={
                <TvChart
                  tokenId={meta.id}
                  symbol={meta.symbol}
                  view={view}
                  onViewChange={setView}
                  supply={meta.supply}
                  bnbUsd={MOCK_BNB_USD}
                />
              }
              bottom={<TokenTape tokenId={meta.id} />}
            />
            <TradePanel id={meta.id} symbol={meta.symbol} />
          </DockShell>
        </>
      )}
    </div>
  )
}
