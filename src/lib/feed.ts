/**
 * 全站唯一 WebSocket 客户端（单例 `feed`）。
 *
 * 功能点：
 * - 扫链、K 线、KOL/自己的成交标记，都走这一条连接，不要每个页面 new 一个 WS。
 * - 频道引用计数：第一个订阅者才向后端发 subscribe，最后一个离开才 unsubscribe。
 * - 断线重连后把当前仍关心的频道全部重新订阅（重放）。
 * - 15s ping 保活。
 */
import type { TokenRow } from "./types"

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:8787"

export type WsStatus = "idle" | "connecting" | "live" | "retry"
export type FeedMsg = { type: string; id?: string; channel?: string; rows?: TokenRow[] } & Record<string, unknown>
export type FeedListener = (msg: FeedMsg) => void

/** 后端推的 type → 前端频道名。同一 token 通道里会混 bar / trade / mark。 */
function channelOf(msg: FeedMsg): string | null {
  if (msg.type === "scanner_batch") return "scanner"
  if (msg.type === "trade" || msg.type === "bar" || msg.type === "mark") {
    return msg.id ? `token:${msg.id}` : null
  }
  return null
}

class FeedClient {
  private ws: WebSocket | null = null
  private ping: ReturnType<typeof setInterval> | undefined
  private retry: ReturnType<typeof setTimeout> | undefined
  private status: WsStatus = "idle"
  private readonly channels = new Map<string, Set<FeedListener>>()
  private readonly statusListeners = new Set<(s: WsStatus) => void>()

  getStatus() {
    return this.status
  }

  onStatus(fn: (s: WsStatus) => void) {
    this.statusListeners.add(fn)
    fn(this.status)
    return () => {
      this.statusListeners.delete(fn)
    }
  }

  /** 订阅某频道；返回的函数在 React useEffect cleanup 里调用即可。 */
  subscribe(channel: string, fn: FeedListener) {
    let set = this.channels.get(channel)
    const first = !set || set.size === 0
    if (!set) {
      set = new Set()
      this.channels.set(channel, set)
    }
    set.add(fn)
    this.ensureOpen()
    if (first && this.ws?.readyState === WebSocket.OPEN) {
      this.send({ type: "subscribe", channel })
    }
    return () => this.unsubscribe(channel, fn)
  }

  private unsubscribe(channel: string, fn: FeedListener) {
    const set = this.channels.get(channel)
    if (!set) return
    set.delete(fn)
    if (set.size === 0) {
      this.channels.delete(channel)
      this.send({ type: "unsubscribe", channel })
    }
  }

  private setStatus(s: WsStatus) {
    this.status = s
    this.statusListeners.forEach((fn) => fn(s))
  }

  private send(obj: object) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj))
  }

  private ensureOpen() {
    if (this.ws || this.retry) return
    this.open()
  }

  private open() {
    this.setStatus("connecting")
    const ws = new WebSocket(WS_URL)
    this.ws = ws

    ws.onopen = () => {
      this.setStatus("live")
      this.ping = setInterval(() => this.send({ type: "ping" }), 15000)
      // 重连后必须重放订阅，否则扫链/图表会静默停更
      for (const channel of this.channels.keys()) {
        this.send({ type: "subscribe", channel })
      }
    }

    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as FeedMsg
      const channel = channelOf(msg)
      if (!channel) return
      this.channels.get(channel)?.forEach((fn) => fn(msg))
    }

    ws.onclose = () => {
      this.ws = null
      if (this.ping) clearInterval(this.ping)
      this.ping = undefined
      if (this.channels.size === 0 && this.statusListeners.size === 0) {
        this.setStatus("idle")
        return
      }
      this.setStatus("retry")
      this.retry = setTimeout(() => {
        this.retry = undefined
        this.open()
      }, 1500)
    }
  }
}

/** 全站共用这一份，扫链页和详情页同时打开也只有一条 TCP。 */
export const feed = new FeedClient()
