"use client"

/**
 * 活动成交：HTTP 拉历史，WS type=trade 往列表头插。
 * 真盘会一直涨，必须虚拟列表，不能每行一个 DOM。
 */
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"
import { useFeedChannel } from "@/hooks/useFeed"
import type { FeedMsg } from "@/lib/feed"
import type { TradeRow } from "@/lib/types"

async function fetchTrades(id: string) {
  const res = await fetch(`/api/mock/trades?id=${encodeURIComponent(id)}`)
  if (!res.ok) throw new Error("trades")
  return ((await res.json()) as { trades: TradeRow[] }).trades ?? []
}

export function useTokenTrades(id: string) {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: ["trades", id],
    queryFn: () => fetchTrades(id),
    staleTime: 10_000,
  })

  const onMsg = useCallback(
    (msg: FeedMsg) => {
      const row = msg.trade as TradeRow | undefined
      if (msg.type !== "trade" || msg.id !== id || !row?.id) return
      queryClient.setQueryData(["trades", id], (prev: TradeRow[] | undefined) => {
        const list = prev ?? []
        if (list.some((t) => t.id === row.id)) return list
        return [row, ...list].slice(0, 400)
      })
    },
    [id, queryClient],
  )

  useFeedChannel(`token:${id}`, onMsg)
  return query
}
