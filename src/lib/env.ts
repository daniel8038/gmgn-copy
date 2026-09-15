/**
 * 前后端连接配置（开发 / 生产共用这一处读环境变量）。
 *
 * - HTTP：浏览器请求 `/api/mock/*`，Next rewrites 转到 MOCK_API_ORIGIN（见 next.config.ts）
 * - WS：浏览器直连 NEXT_PUBLIC_WS_URL（Next 不代理 WebSocket）
 *
 * 优先级：环境变量 > .env.production / .env.development > 下面常量默认值
 */

/** 本地 mock-ws（npm run mock:ws） */
export const LOCAL_MOCK_HTTP = "http://127.0.0.1:8787"
export const LOCAL_MOCK_WS = "ws://localhost:8787"

/** 线上 mock-trading-data（Vercel 已部署） */
export const PROD_MOCK_HTTP = "https://mock-trading-data-ffi5.vercel.app"
export const PROD_MOCK_WS = "wss://mock-trading-data-ffi5.vercel.app"

const isProd = process.env.NODE_ENV === "production"

/** Next rewrites 用：把 /api/mock 转到哪台 HTTP 服务 */
export function resolveMockApiOrigin() {
  if (process.env.MOCK_API_ORIGIN) return process.env.MOCK_API_ORIGIN
  return isProd ? PROD_MOCK_HTTP : LOCAL_MOCK_HTTP
}

/** 浏览器 WebSocket 地址（必须是 NEXT_PUBLIC_ 前缀才会打进客户端 bundle） */
export function resolveWsUrl() {
  if (process.env.NEXT_PUBLIC_WS_URL) return process.env.NEXT_PUBLIC_WS_URL
  return isProd ? PROD_MOCK_WS : LOCAL_MOCK_WS
}

export const MOCK_API_ORIGIN = resolveMockApiOrigin()
export const WS_URL = resolveWsUrl()

/** 是否指向本机 mock（顶栏提示、文档用） */
export function isLocalMockBackend() {
  return (
    MOCK_API_ORIGIN.includes("127.0.0.1") ||
    MOCK_API_ORIGIN.includes("localhost") ||
    WS_URL.includes("127.0.0.1") ||
    WS_URL.includes("localhost")
  )
}
