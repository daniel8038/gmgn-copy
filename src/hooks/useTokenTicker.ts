"use client"

/**
 * 详情页代币行情：
 * 1. HTTP GET /tokens/:id 拿快照（价格、市值、供给推算用）
 * 2. WS token:id 的 trade/bar 打补丁，只改 price，市值按价比缩放（供给当常数）
 *
 * 价格每秒跳好几次，所以刻意拆成三个 hook：
 * - useTokenTickerSync 只写缓存，本身不订阅数据，挂在工作台上不会引发重渲染
 * - useTokenTicker 给真正要显示价格的叶子组件（顶栏、交易面板）
 * - useTokenMeta 只取不随价格变化的部分，靠 select + 结构共享挡住每次 tick
 *   （图表拿的 supply 就走这条，否则每笔成交都要把 K 线整棵子树重渲一遍）
 */
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"
import { useFeedChannel } from "@/hooks/useFeed"
import type { FeedMsg } from "@/lib/feed"
import type { TokenRow } from "@/lib/types"

async function fetchToken(id: string) {
  const res = await fetch(`/api/mock/tokens/${id}`)
  if (!res.ok) throw new Error("token")
  return res.json() as Promise<TokenRow>
}

function tokenQuery(id: string) {
  return { queryKey: ["token", id] as const, queryFn: () => fetchToken(id), staleTime: 5_000 }
}

/** WS → 缓存。整页只该调一次。 */
export function useTokenTickerSync(id: string) {
  const queryClient = useQueryClient()

  const onMsg = useCallback(
    (msg: FeedMsg) => {
      if (msg.type !== "trade" && msg.type !== "bar") return
      queryClient.setQueryData(["token", id], (prev: TokenRow | undefined) => {
        if (!prev) return prev
        const price = Number(msg.price ?? msg.close ?? prev.price)
        if (price === prev.price) return prev
        // 列表/顶栏 MC 是展示值；图表市值轴另用 supply = mcap/price 去乘 K 线
        return { ...prev, price, mcap: prev.mcap * (price / Math.max(prev.price, 1e-12)) }
      })
    },
    [id, queryClient],
  )

  useFeedChannel(`token:${id}`, onMsg)
}

/** 完整行情，会跟着每次 tick 重渲染。 */
export function useTokenTicker(id: string) {
  return useQuery(tokenQuery(id))
}

export type TokenMeta = {
  id: string
  name: string
  symbol: string
  contract: string
  supply: number
}

/** 静态部分。supply 取整是为了抹掉浮点漂移，让结构共享能命中。 */
export function useTokenMeta(id: string) {
  return useQuery({
    ...tokenQuery(id),
    select: (t: TokenRow): TokenMeta => ({
      id: t.id,
      name: t.name,
      symbol: t.symbol,
      contract: t.contract,
      supply: Math.round(t.mcap / Math.max(t.price, 1e-12)),
    }),
  })
}
