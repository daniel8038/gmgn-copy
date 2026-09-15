"use client"

/** QueryClient 必须在 Client；底栏挂在这里，所以每个页面都有。 */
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
          queries: { refetchOnWindowFocus: false, retry: 1 },
        },
      }),
  )

  return (
    <QueryClientProvider client={client}>
      <DockProvider>
        <TapeTabProvider>
          <div className="flex h-dvh flex-col overflow-hidden bg-[#0b0e11]">
            <div className="min-h-0 min-w-0 flex-1 overflow-auto">{children}</div>
            <AppBottomBar />
          </div>
        </TapeTabProvider>
      </DockProvider>
    </QueryClientProvider>
  )
}
