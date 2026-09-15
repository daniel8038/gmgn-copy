import type { NextConfig } from "next"
import { resolveMockApiOrigin } from "./src/lib/env"

const isProd = process.env.NODE_ENV === "production"

/** 与 src/lib/env.ts、.env.development / .env.production 同一套逻辑 */
const MOCK_API_ORIGIN = resolveMockApiOrigin()

const nextConfig: NextConfig = {
  // 少发一个没用的响应头
  poweredByHeader: false,

  // 生产不产出浏览器 sourcemap：构建更快，也不把源码摊给所有人。
  // 真要线上排错，接 Sentry 之类把 map 单独上传，别公开托管。
  productionBrowserSourceMaps: false,

  compiler: {
    // 生产里把顺手写的 console.log 摇掉，但保留 error/warn，线上还得看得见异常
    removeConsole: isProd ? { exclude: ["error", "warn"] } : false,
  },

  experimental: {
    // 这些包是 barrel 导出（index 里 re-export 一大堆）。
    // 开了之后 Next 会把 `import { useQuery } from "@tanstack/react-query"`
    // 改写成直接指向具体模块，避免整包进 bundle。
    optimizePackageImports: ["@tanstack/react-query", "@tanstack/react-virtual"],
  },

  async rewrites() {
    return [
      {
        // 浏览器用 /api/mock/*，Next 转到 MOCK_API_ORIGIN（开发默认本机 mock-ws:8787）。
        // 改完这文件或环境变量要重启 next dev；Vercel 改 MOCK_API_ORIGIN 后要重新 Deploy。
        // 走同源代理还有两个附带好处：不用配 CORS，Cookie 也能带上。
        source: "/api/mock/:path*",
        destination: `${MOCK_API_ORIGIN}/:path*`,
      },
    ]
  },

  async headers() {
    return [
      {
        // Charting Library 是 public/ 下几 MB 的死文件，文件名自带 hash。
        // 默认 public/ 只给 no-cache，等于每次刷新都要重新协商几十个请求。
        // 这里按「内容寻址 → 永久缓存」处理，二次进详情页图表几乎是瞬开。
        source: "/charting_library/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ]
  },
}

export default nextConfig
