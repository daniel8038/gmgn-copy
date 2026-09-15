"use client"

/**
 * 把单例 feed 接到 React 生命周期：挂载订阅、卸载退订。
 * onMsg 请用 useCallback 包住，否则每次 render 都会反复退订/订阅。
 */
import { useEffect, useState } from "react"
import { feed, type FeedListener, type WsStatus } from "@/lib/feed"

export function useFeedChannel(channel: string | null, onMsg: FeedListener) {
  useEffect(() => {
    if (!channel) return
    return feed.subscribe(channel, onMsg)
  }, [channel, onMsg])
}

/** 顶栏「WS 已连接」用：live / retry / connecting。 */
export function useFeedStatus() {
  const [status, setStatus] = useState<WsStatus>(() => feed.getStatus())
  useEffect(() => feed.onStatus(setStatus), [])
  return status
}
