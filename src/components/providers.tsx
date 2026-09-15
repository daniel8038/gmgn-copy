"use client"

/**
 * 全站 Provider。三件事：Query 缓存、工具窗状态、底栏。
 *
 * QueryClient 一定要放在 useState 的初始化函数里 new，不能写成模块级单例：
 * 模块级的那份在服务端是所有请求共用的，A 用户的数据会被 B 用户读到。
 * useState(() => ...) 保证「每个浏览器会话一份，且不会因为重渲染被重建」。
 */
import { DockProvider } from "@/components/dock/DockProvider"
import { AppBottomBar } from "@/components/layout/AppBottomBar"
import { TapeTabProvider } from "@/components/layout/TapeTabContext"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useState } from "react"

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // 行情靠 WS 推，不靠轮询/焦点重取，否则切回标签页就是一串重复请求
            refetchOnWindowFocus: false,
            retry: 1,
            // 默认就给一点 staleTime：同一份数据被多个组件挂载时不会各发一次请求
            staleTime: 5_000,
            // 结构共享（默认开）：新数据和旧数据逐层比对，没变的子对象沿用旧引用，
            // 这是下游 React.memo 能真正生效的前提，别关掉
            structuralSharing: true,
          },
        },
      }),
  )

  return (
    <QueryClientProvider client={client}>
      <DockProvider>
        <TapeTabProvider>
          {/* 外壳固定一屏高，内容区自己滚；底栏永远贴在下面 */}
          <div className="flex h-dvh flex-col overflow-hidden bg-[#0b0e11]">
            <div className="min-h-0 min-w-0 flex-1 overflow-auto">{children}</div>
            <AppBottomBar />
          </div>
        </TapeTabProvider>
      </DockProvider>
    </QueryClientProvider>
  )
}
