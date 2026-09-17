/**
 * 全站唯一 WebSocket 客户端（单例 `feed`）。
 *
 * 设计要点：
 * - 扫链、K 线、KOL/自己的成交标记，都走这一条连接，不要每个页面 new 一个 WS。
 * - 频道引用计数：第一个订阅者才向后端发 subscribe，最后一个离开才 unsubscribe。
 * - 断线用「指数退避 + 抖动」重连，连上后把当前仍关心的频道全部重放。
 * - 2s 一次 ping：既是保活，也是底栏那个延迟指示灯的数据源。
 * - 连续几个 ping 没回 pong 就主动断开重连（对付「TCP 还在、对端已死」的假连接）。
 *
 * 这里刻意不依赖 React：它是个普通模块单例，React 只通过 hooks 订阅它。
 * 好处是切页、StrictMode 双挂载都不会把连接掐了重建。
 */
import { WS_URL } from "@/lib/env"
import type { TokenRow } from "./types"

export type WsStatus = "idle" | "connecting" | "live" | "retry"
export type FeedMsg = { type: string; id?: string; channel?: string; rows?: TokenRow[] } & Record<string, unknown>
export type FeedListener = (msg: FeedMsg) => void

/**
 * 后端推的消息 → 前端频道名。
 *
 * - scanner_batch        扫链合批
 * - kline（带 interval）  K 线按「代币 + 周期」分频道，换周期就是换频道
 * - trade / bar / mark   token:id 一条频道混着走（顶栏价、成交列表、图表标记）
 */
function channelOf(msg: FeedMsg): string | null {
  if (msg.type === "scanner_batch") return "scanner"
  if (msg.type === "kline") {
    return msg.id && msg.interval ? klineChannel(String(msg.id), String(msg.interval)) : null
  }
  if (msg.type === "trade" || msg.type === "bar" || msg.type === "mark") {
    return msg.id ? `token:${msg.id}` : null
  }
  return null
}

/** K 线频道名：代币 + 周期。和后端约定一致（类似交易所的 `btcusdt@kline_1m`）。 */
export function klineChannel(id: string, interval: string) {
  return `kline:${id}:${interval}`
}

const PING_MS = 2000
/** 连续几个 ping 收不到 pong 就认定连接已死 */
const PING_LOST_MAX = 3
const RETRY_BASE_MS = 500
const RETRY_MAX_MS = 15_000

class FeedClient {
  private ws: WebSocket | null = null
  private ping: ReturnType<typeof setInterval> | undefined
  private retry: ReturnType<typeof setTimeout> | undefined
  private attempt = 0
  private status: WsStatus = "idle"
  private sentAt = 0
  private pingLost = 0
  private latency: number | null = null
  private readonly channels = new Map<string, Set<FeedListener>>()
  /** 频道的附加订阅参数（如 K 线的 id / interval），重连重放时要一起带上 */
  private readonly channelParams = new Map<string, Record<string, unknown>>()
  private readonly statusListeners = new Set<(s: WsStatus) => void>()
  private readonly latencyListeners = new Set<(ms: number | null) => void>()

  getStatus() {
    return this.status
  }

  /** 订阅连接状态；回调会立刻拿到一次当前值，省掉调用方自己初始化。 */
  onStatus(fn: (s: WsStatus) => void) {
    this.statusListeners.add(fn)
    fn(this.status)
    return () => {
      this.statusListeners.delete(fn)
    }
  }

  getLatency() {
    return this.latency
  }

  /** ping/pong 往返时延，底栏网络指示灯用。null = 还没测到 / 已断线。 */
  onLatency(fn: (ms: number | null) => void) {
    this.latencyListeners.add(fn)
    fn(this.latency)
    this.ensureOpen()
    return () => {
      this.latencyListeners.delete(fn)
    }
  }

  /**
   * 订阅某频道；返回的函数在 React useEffect cleanup 里调用即可。
   * 引用计数：同一频道被 N 个组件订阅，对后端始终只有一条 subscribe。
   *
   * params 是发给后端的附加字段（K 线要带 id / interval）。真实行情后端
   * 一般不只认频道字符串，还要结构化参数，这里一并存下来供重连重放。
   */
  subscribe(channel: string, fn: FeedListener, params?: Record<string, unknown>) {
    let set = this.channels.get(channel)
    const first = !set || set.size === 0
    if (!set) {
      set = new Set()
      this.channels.set(channel, set)
    }
    set.add(fn)
    if (params) this.channelParams.set(channel, params)
    this.ensureOpen()
    if (first && this.ws?.readyState === WebSocket.OPEN) {
      this.send({ type: "subscribe", channel, ...params })
    }
    return () => this.unsubscribe(channel, fn)
  }

  private unsubscribe(channel: string, fn: FeedListener) {
    const set = this.channels.get(channel)
    if (!set) return
    set.delete(fn)
    if (set.size === 0) {
      const params = this.channelParams.get(channel)
      this.channels.delete(channel)
      this.channelParams.delete(channel)
      this.send({ type: "unsubscribe", channel, ...params })
    }
  }

  private setStatus(s: WsStatus) {
    if (this.status === s) return
    this.status = s
    this.statusListeners.forEach((fn) => fn(s))
  }

  private setLatency(ms: number | null) {
    if (this.latency === ms) return
    this.latency = ms
    this.latencyListeners.forEach((fn) => fn(ms))
  }

  private send(obj: object) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj))
  }

  private sendPing() {
    if (this.ws?.readyState !== WebSocket.OPEN) return
    // 上一轮还没回就记一笔；连丢 PING_LOST_MAX 次说明这是条假连接，
    // 光等 onclose 可能要等到操作系统 TCP 超时（几十秒），页面看着像「卡住不推了」
    this.pingLost += 1
    if (this.pingLost > PING_LOST_MAX) {
      this.setLatency(null)
      this.ws.close()
      return
    }
    this.sentAt = performance.now()
    this.send({ type: "ping" })
  }

  private ensureOpen() {
    // SSR / 预渲染阶段没有 WebSocket，这层守卫让模块可以被服务端安全 import
    if (typeof window === "undefined") return
    if (this.ws || this.retry) return
    this.open()
  }

  /** 退避 + 抖动：服务端重启时成千上万个客户端不要卡着同一秒一起重连。 */
  private scheduleRetry() {
    const backoff = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** this.attempt)
    const delay = backoff * (0.5 + Math.random() * 0.5)
    this.attempt += 1
    this.setStatus("retry")
    this.retry = setTimeout(() => {
      this.retry = undefined
      this.open()
    }, delay)
  }

  private open() {
    this.setStatus("connecting")
    const ws = new WebSocket(WS_URL)
    this.ws = ws

    ws.onopen = () => {
      this.attempt = 0
      this.pingLost = 0
      this.setStatus("live")
      this.sendPing()
      this.ping = setInterval(() => this.sendPing(), PING_MS)
      // 重连后必须重放订阅（含 K 线的 interval），否则扫链/图表会静默停更
      for (const channel of this.channels.keys()) {
        this.send({ type: "subscribe", channel, ...this.channelParams.get(channel) })
      }
    }

    ws.onmessage = (ev) => {
      const raw = String(ev.data)
      // 心跳按前缀判掉，不进 JSON.parse。高频连接上，parse 是实打实的主线程开销
      if (raw.startsWith('{"type":"pong"')) {
        this.pingLost = 0
        if (this.sentAt) this.setLatency(Math.round(performance.now() - this.sentAt))
        return
      }
      let msg: FeedMsg
      try {
        msg = JSON.parse(raw) as FeedMsg
      } catch {
        // 一条脏数据不该把整条连接的 onmessage 打挂
        return
      }
      const channel = channelOf(msg)
      if (!channel) return
      this.channels.get(channel)?.forEach((fn) => fn(msg))
    }

    ws.onerror = () => {
      // 错误后紧跟着一定会有 close，统一在 onclose 里处理重连
    }

    ws.onclose = () => {
      this.ws = null
      if (this.ping) clearInterval(this.ping)
      this.ping = undefined
      this.pingLost = 0
      this.setLatency(null)
      // 没人再关心了就彻底躺平，别在后台无限重连
      if (
        this.channels.size === 0 &&
        this.statusListeners.size === 0 &&
        this.latencyListeners.size === 0
      ) {
        this.setStatus("idle")
        return
      }
      this.scheduleRetry()
    }
  }
}

/** 全站共用这一份，扫链页和详情页同时打开也只有一条 TCP。 */
export const feed = new FeedClient()
