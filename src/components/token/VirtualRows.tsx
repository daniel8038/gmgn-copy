"use client"

import { useVirtualizer } from "@tanstack/react-virtual"
import { useCallback, useRef, type ReactNode } from "react"

type VirtualRowsProps<T> = {
  items: T[]
  rowHeight: number
  renderRow: (item: T, index: number) => ReactNode
  /** 行的稳定 key。成交表是往头部插的，没有稳定 key 就等于整屏重挂载。 */
  getKey?: (item: T, index: number) => string | number
}

/**
 * 只渲染可视区域 ± overscan。外层必须有确定高度（flex-1 min-h-0），
 * 内层 overflow-y-auto 才是滚动条；不能让 5000px 内容把父级撑开。
 */
export function VirtualRows<T>({ items, rowHeight, renderRow, getKey }: VirtualRowsProps<T>) {
  const parentRef = useRef<HTMLDivElement>(null)
  const itemsRef = useRef(items)
  itemsRef.current = items

  const estimateSize = useCallback(() => rowHeight, [rowHeight])
  const getItemKey = useCallback(
    (index: number) => (getKey ? getKey(itemsRef.current[index], index) : index),
    [getKey],
  )

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize,
    overscan: 6,
    getItemKey,
  })

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
      <div
        ref={parentRef}
        className="h-full overflow-y-auto overscroll-contain bg-[#0b0e11] [contain:content]"
      >
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((row) => (
            <div
              key={row.key}
              className="absolute left-0 top-0 w-full"
              style={{ height: row.size, transform: `translateY(${row.start}px)` }}
            >
              {renderRow(items[row.index], row.index)}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
