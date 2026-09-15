"use client"

/**
 * 详情页代币行情：
 * 1. HTTP GET /tokens/:id 拿快照（价格、市值、供给推算用）
 * 2. WS token:id 的 trade/bar 打补丁，只改 price，市值按价比缩放（供给当常数）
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

export function useTokenTicker(id: string) {
  const queryClient = useQueryClient()

  const query = useQuery({
    queryKey: ["token", id],
    queryFn: () => fetchToken(id),
    staleTime: 5_000,
  })

  const onMsg = useCallback(
    (msg: FeedMsg) => {
      if (msg.type !== "trade" && msg.type !== "bar") return
      queryClient.setQueryData(["token", id], (prev: TokenRow | undefined) => {
        if (!prev) return prev
        const price = Number(msg.price ?? msg.close ?? prev.price)
        // 列表/顶栏 MC 是展示值；图表市值轴另用 supply = mcap/price 去乘 K 线
        return { ...prev, price, mcap: prev.mcap * (price / Math.max(prev.price, 1e-12)) }
      })
    },
    [id, queryClient],
  )

  useFeedChannel(`token:${id}`, onMsg)
  return query
}
