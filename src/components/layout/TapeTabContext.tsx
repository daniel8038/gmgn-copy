"use client"

/** 详情表「活动 / 持有者」和底栏共用，底栏是 layout，每页都在。 */
import { createContext, useContext, useState, type ReactNode } from "react"

export type TapeTab = "activity" | "holders"

const TapeTabContext = createContext<{
  tab: TapeTab
  setTab: (t: TapeTab) => void
} | null>(null)

export function TapeTabProvider({ children }: { children: ReactNode }) {
  const [tab, setTab] = useState<TapeTab>("activity")
  return <TapeTabContext.Provider value={{ tab, setTab }}>{children}</TapeTabContext.Provider>
}

export function useTapeTab() {
  const ctx = useContext(TapeTabContext)
  if (!ctx) throw new Error("useTapeTab 必须在 TapeTabProvider 里")
  return ctx
}
