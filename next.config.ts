import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      {
        // 浏览器用 /api/mock/*，Next 转到本机 mock-ws:8787。改完这文件要重启 next dev。
        source: "/api/mock/:path*",
        destination: "http://127.0.0.1:8787/:path*",
      },
    ]
  },
}

export default nextConfig
