/**
 * 把「显示 / 价格·市值 / USD·BNB」塞进 Charting Library 顶栏。
 * iframe 里没有 Tailwind，样式只能写 inline。
 */
import type { ChartView, QuoteCcy, YAxisMode } from "@/lib/tv/chartView"

type HeaderHost = {
  createButton: (options?: { align?: "left" | "right"; useTradingViewStyle?: boolean }) => HTMLElement
}

const btnCss =
  "border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;padding:2px 8px;border-radius:4px;line-height:18px"
const wrapCss =
  "display:flex;align-items:center;gap:2px;padding:2px;border-radius:6px;background:rgba(255,255,255,.06);font-size:12px"

function paintSeg(buttons: HTMLButtonElement[], active: string) {
  buttons.forEach((b) => {
    const on = b.dataset.id === active
    b.style.background = on ? "rgba(255,255,255,.12)" : "transparent"
    b.style.color = on ? "#fff" : "rgba(255,255,255,.45)"
  })
}

function addSegment<T extends string>(
  host: HTMLElement,
  items: { id: T; label: string }[],
  getActive: () => T,
  onPick: (id: T) => void,
) {
  const wrap = document.createElement("div")
  wrap.style.cssText = wrapCss
  const buttons = items.map((item) => {
    const b = document.createElement("button")
    b.type = "button"
    b.dataset.id = item.id
    b.textContent = item.label
    b.style.cssText = btnCss
    b.addEventListener("click", (e) => {
      e.preventDefault()
      e.stopPropagation()
      onPick(item.id)
    })
    wrap.appendChild(b)
    return b
  })
  host.appendChild(wrap)
  return () => paintSeg(buttons, getActive())
}

export function mountChartHeader(
  widget: HeaderHost,
  getView: () => ChartView,
  onChange: (next: ChartView) => void,
) {
  const paints: Array<() => void> = []

  const showBtn = widget.createButton({ align: "left", useTradingViewStyle: false })
  showBtn.style.cssText = `${btnCss};position:relative;color:rgba(255,255,255,.7);display:flex;align-items:center;gap:4px`
  showBtn.innerHTML = `<span>显示</span><span style="opacity:.45;font-size:10px">▾</span>`

  const panel = document.createElement("div")
  panel.style.cssText =
    "display:none;position:absolute;top:calc(100% + 8px);left:0;z-index:50;min-width:168px;padding:10px 12px;border-radius:8px;background:#14181d;border:1px solid #2a3139;box-shadow:0 8px 24px rgba(0,0,0,.45);color:#eaecef;font-size:12px"
  const kol = document.createElement("label")
  const mine = document.createElement("label")
  const row = (el: HTMLLabelElement, key: "showKol" | "showMine", text: string) => {
    el.style.cssText = "display:flex;align-items:center;gap:8px;padding:6px 0;cursor:pointer;white-space:nowrap"
    const box = document.createElement("input")
    box.type = "checkbox"
    box.addEventListener("change", () => onChange({ ...getView(), [key]: box.checked }))
    el.append(box, document.createTextNode(text))
    return box
  }
  const kolBox = row(kol, "showKol", "KOL 头像")
  const mineBox = row(mine, "showMine", "我的成交")
  panel.append(kol, mine)
  showBtn.appendChild(panel)
  showBtn.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("label")) return
    panel.style.display = panel.style.display === "none" ? "block" : "none"
  })
  paints.push(() => {
    const v = getView()
    kolBox.checked = v.showKol
    mineBox.checked = v.showMine
  })

  const axisBtn = widget.createButton({ align: "left", useTradingViewStyle: false })
  paints.push(
    addSegment<YAxisMode>(
      axisBtn,
      [
        { id: "price", label: "价格" },
        { id: "mcap", label: "市值" },
      ],
      () => getView().yAxis,
      (yAxis) => onChange({ ...getView(), yAxis }),
    ),
  )

  const quoteBtn = widget.createButton({ align: "left", useTradingViewStyle: false })
  paints.push(
    addSegment<QuoteCcy>(
      quoteBtn,
      [
        { id: "usd", label: "USD" },
        { id: "bnb", label: "BNB" },
      ],
      () => getView().quote,
      (quote) => onChange({ ...getView(), quote }),
    ),
  )

  const paint = () => paints.forEach((fn) => fn())
  paint()
  return paint
}
