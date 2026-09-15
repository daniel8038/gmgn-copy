"use client"

/**
 * 战壕扫链：数据只来自 WS `scanner_batch`，写入 TanStack Query 缓存。
 * 不用 SSE；queryFn 返回空数组，真正更新全靠 setQueryData。
 */
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback, useMemo } from "react"
import { useFeedChannel, useFeedStatus } from "@/hooks/useFeed"
import type { FeedMsg } from "@/lib/feed"
import type { TokenRow, TokenStatus } from "@/lib/types"

export function useScanner() {
  const queryClient = useQueryClient()
  const wsState = useFeedStatus()

  const { data: rows = [] } = useQuery({
    queryKey: ["scanner"],
    queryFn: async (): Promise<TokenRow[]> => [],
    initialData: [],
    staleTime: Infinity,
  })

  const onMsg = useCallback(
    (msg: FeedMsg) => {
      if (msg.type === "scanner_batch" && msg.rows) {
        queryClient.setQueryData(["scanner"], msg.rows)
      }
    },
    [queryClient],
  )

  useFeedChannel("scanner", onMsg)

  // 三列战壕：新创建 / 即将打满 / 已开盘，只是前端按 status 分组
  const byStatus = useMemo(() => {
    const group: Record<TokenStatus, TokenRow[]> = { new: [], soon: [], graduated: [] }
    for (const row of rows) group[row.status].push(row)
    return group
  }, [rows])

  return { rows, byStatus, wsState }
}
