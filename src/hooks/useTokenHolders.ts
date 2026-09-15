"use client"

/** 持有者快照：人数到 2.5K 也要虚拟滚动。本 lab 只 HTTP，真盘可再推增量。 */
import { useQuery } from "@tanstack/react-query"
import type { HolderRow, HolderStats } from "@/lib/types"

export function useTokenHolders(id: string) {
  return useQuery({
    queryKey: ["holders", id],
    queryFn: async () => {
      const res = await fetch(`/api/mock/holders?id=${encodeURIComponent(id)}`)
      if (!res.ok) throw new Error("holders")
      return res.json() as Promise<{ stats: HolderStats; holders: HolderRow[] }>
    },
    staleTime: 15_000,
  })
}
