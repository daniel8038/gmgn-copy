"use client"

/**
 * 战壕扫链：数据只来自 WS `scanner_batch`，写入 TanStack Query 缓存。
 * 不用 SSE；queryFn 返回空数据，真正更新全靠 setQueryData。
 *
 * 分组在写缓存时就做掉，而不是渲染时 useMemo：
 * setQueryData 会走结构共享（replaceEqualDeep），没变的行对象和没变的那一列数组
 * 都会沿用旧引用，于是 TokenColumn / TokenCard 的 memo 才真的拦得住重渲染。
 */
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"
import { useFeedChannel, useFeedStatus } from "@/hooks/useFeed"
import type { FeedMsg } from "@/lib/feed"
import type { TokenRow, TokenStatus } from "@/lib/types"

type ScannerData = {
  rows: TokenRow[]
  byStatus: Record<TokenStatus, TokenRow[]>
}

const EMPTY: ScannerData = { rows: [], byStatus: { new: [], soon: [], graduated: [] } }

function group(rows: TokenRow[]): ScannerData {
  const byStatus: Record<TokenStatus, TokenRow[]> = { new: [], soon: [], graduated: [] }
  for (const row of rows) byStatus[row.status]?.push(row)
  return { rows, byStatus }
}

export function useScanner() {
  const queryClient = useQueryClient()
  const wsState = useFeedStatus()

  const { data } = useQuery({
    queryKey: ["scanner"],
    queryFn: async (): Promise<ScannerData> => EMPTY,
    initialData: EMPTY,
    staleTime: Infinity,
  })

  const onMsg = useCallback(
    (msg: FeedMsg) => {
      if (msg.type === "scanner_batch" && msg.rows) {
        queryClient.setQueryData(["scanner"], group(msg.rows))
      }
    },
    [queryClient],
  )

  useFeedChannel("scanner", onMsg)

  return { rows: data.rows, byStatus: data.byStatus, wsState }
}
