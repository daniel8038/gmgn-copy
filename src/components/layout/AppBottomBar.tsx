"use client"

/** 全站底栏：每页都有。仓位/收藏等弹窗；活动/持有者切详情表。 */
import { useDock } from "@/components/dock/DockProvider"
import { NetStatusChip } from "@/components/layout/NetStatusChip"
import { useTapeTab } from "@/components/layout/TapeTabContext"
import { DOCK_TABS } from "@/lib/dock"

export function AppBottomBar() {
  const dock = useDock()
  const tape = useTapeTab()

  return (
    <nav className="flex h-10 shrink-0 items-center gap-4 overflow-x-auto border-t border-[#1e2329] bg-[#0e1114] px-3 text-[12px]">
      <button
        type="button"
        onClick={() => tape.setTab("activity")}
        className={`shrink-0 ${tape.tab === "activity" ? "text-white" : "text-white/40"}`}
      >
        活动
      </button>
      {DOCK_TABS.slice(0, 2).map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => dock.toggle(item.id)}
          className={`shrink-0 ${dock.panels[item.id].open ? "text-white" : "text-white/40"}`}
        >
          {item.title}
        </button>
      ))}
      <button
        type="button"
        onClick={() => tape.setTab("holders")}
        className={`shrink-0 ${tape.tab === "holders" ? "text-white" : "text-white/40"}`}
      >
        持有者
      </button>
      {DOCK_TABS.slice(2).map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => dock.toggle(item.id)}
          className={`shrink-0 ${dock.panels[item.id].open ? "text-white" : "text-white/40"}`}
        >
          {item.title}
        </button>
      ))}
      <div className="ml-auto flex shrink-0 items-center pl-4">
        <NetStatusChip />
      </div>
    </nav>
  )
}
