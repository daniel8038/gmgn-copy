"use client"

/**
 * 把单例 feed 接到 React 生命周期：挂载订阅、卸载退订。
 *
 * onMsg 必须用 useCallback 包住。effect 的依赖里有它，
 * 每次 render 都换一个新函数 = 每次 render 都退订再订阅一遍，
 * 高频页面上这会变成不停地发 subscribe/unsubscribe 帧。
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
