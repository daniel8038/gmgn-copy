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
  // 用 host 所在文档建节点：host 在图表 iframe 里，外层 document 建的节点
  // 虽然会被自动 adopt，但显式一点少踩坑
  const doc = host.ownerDocument
  const wrap = doc.createElement("div")
  wrap.style.cssText = wrapCss
  const buttons = items.map((item) => {
    const b = doc.createElement("button")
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

  // 顶栏是按「横向滚动的工具条」做的，祖先链上有五层 overflow:hidden，
  // 其中一层还带 contain:content。面板放在按钮里会被整段裁掉（点了像没反应），
  // 所以挂到 iframe 的 body 上、用 fixed 定位，位置每次打开时按按钮 rect 现算。
  const doc = showBtn.ownerDocument
  const panel = doc.createElement("div")
  panel.style.cssText =
    "display:none;position:fixed;z-index:1000;min-width:168px;padding:10px 12px;border-radius:8px;background:#14181d;border:1px solid #2a3139;box-shadow:0 8px 24px rgba(0,0,0,.45);color:#eaecef;font-size:12px"
  const kol = doc.createElement("label")
  const mine = doc.createElement("label")
  const row = (el: HTMLLabelElement, key: "showKol" | "showMine", text: string) => {
    el.style.cssText = "display:flex;align-items:center;gap:8px;padding:6px 0;cursor:pointer;white-space:nowrap"
    const box = doc.createElement("input")
    box.type = "checkbox"
    box.addEventListener("change", () => onChange({ ...getView(), [key]: box.checked }))
    el.append(box, doc.createTextNode(text))
    return box
  }
  const kolBox = row(kol, "showKol", "KOL 头像")
  const mineBox = row(mine, "showMine", "我的成交")
  panel.append(kol, mine)
  doc.body.appendChild(panel)

  /** 贴在按钮正下方；顶栏能横向滚动，所以每次打开都要重新量 */
  const place = () => {
    const r = showBtn.getBoundingClientRect()
    const vw = doc.documentElement.clientWidth
    panel.style.top = `${Math.round(r.bottom + 8)}px`
    // 按钮靠右时别让面板溢出画布
    const left = Math.min(r.left, vw - panel.offsetWidth - 8)
    panel.style.left = `${Math.round(Math.max(8, left))}px`
  }

  const setOpen = (open: boolean) => {
    panel.style.display = open ? "block" : "none"
    showBtn.style.background = open ? "rgba(255,255,255,.12)" : "transparent"
    if (open) place() // 必须先 display:block，offsetWidth 才量得到
  }

  showBtn.addEventListener("click", () => setOpen(panel.style.display === "none"))

  // 点面板外面收起来。按钮在图表 iframe 里，所以要监听 iframe 自己的 document——
  // 外层页面的 document 收不到 iframe 内部的点击。
  // widget.remove() 会把整个 iframe 文档销毁，监听跟着一起没，不用手动解绑
  doc.addEventListener("pointerdown", (e) => {
    if (panel.style.display === "none") return
    const target = e.target as Node | null
    // 面板已经不是按钮的后代了，两个都要放过
    if (target && (showBtn.contains(target) || panel.contains(target))) return
    setOpen(false)
  })
  // fixed 定位的坐标是打开那一刻算的，布局一变就过期了，直接收起来最省事
  doc.defaultView?.addEventListener("resize", () => setOpen(false))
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
