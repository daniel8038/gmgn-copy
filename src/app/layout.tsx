import type { Metadata, Viewport } from "next"
import { Geist, Geist_Mono } from "next/font/google"
import { Providers } from "@/components/providers"
import "./globals.css"

/** 根布局是 Server Component；Providers 才是 Client，里面的 children 仍可当 Server 树传入。 */

/**
 * next/font 在构建期把字体下载下来自托管，并生成 @font-face + size-adjust：
 * 没有第三方请求（少一次 DNS/TLS），也基本没有字体切换导致的布局抖动（CLS）。
 * display 默认 swap：字体没到之前先用后备字体画，不留白。
 */
const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
})

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
})

export const metadata: Metadata = {
  title: { default: "扫链盯盘", template: "%s | 扫链盯盘" },
  description: "GMGN-like scanner lab",
}

/** 盯盘页是满屏应用：禁掉双击缩放带来的 300ms 点击延迟和误缩放。 */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#0b0e11",
  colorScheme: "dark",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html
      lang="zh-CN"
      className={`${geistSans.variable} ${geistMono.variable} min-h-full antialiased`}
    >
      <body className="min-h-full">
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
