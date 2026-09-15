declare global {
  interface Window {
    TradingView?: {
      widget: new (options: Record<string, unknown>) => {
        remove: () => void
        onChartReady: (cb: () => void) => void
        headerReady: () => Promise<void>
        activeChart: () => { setSymbol: (symbol: string) => void; refreshMarks: () => void }
        createButton: (options?: Record<string, unknown>) => HTMLElement
      }
    }
  }
}

let loading: Promise<void> | null = null

/** 图表库放在 public/charting_library，用 script 标签加载（不是 npm 包）。全程只加载一次。 */
export function loadChartingLibrary() {
  if (window.TradingView?.widget) return Promise.resolve()
  if (loading) return loading

  loading = new Promise((resolve, reject) => {
    const script = document.createElement("script")
    script.src = "/charting_library/charting_library.standalone.js"
    script.async = true
    script.onload = () => {
      if (!window.TradingView?.widget) {
        loading = null
        reject(new Error("TradingView widget missing"))
        return
      }
      resolve()
    }
    script.onerror = () => {
      loading = null
      reject(new Error("Failed to load charting_library"))
    }
    document.head.appendChild(script)
  })

  return loading
}
