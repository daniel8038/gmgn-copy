"use client";

/**
 * 官方 Charting Library 容器。
 *
 * - 开关画在图表 iframe 顶栏（headerReady + createButton），不是页面外一条工具条
 * - 切价格/市值、USD/BNB：setSymbol 换 ticker，并恢复可视区间 + 自动缩放 Y 轴
 * - 切 KOL/我的成交：只 refreshMarks，不重建图
 * - 假限价单：createOrderLine，订单状态在 React，线在图表里拖/撤
 *
 * ref 很多：TV 是命令式 iframe  widget，见组件内「为什么这么多 ref」注释块。
 * 三个 Effect 分工：① boot 建 widget  ② yAxis/quote 换 symbol  ③ orders 同步限价线
 */
import { memo, useEffect, useRef } from "react";
import {
  chartSymbol,
  scaleMultiplier,
  type ChartView,
} from "@/lib/tv/chartView";
import { createDatafeed } from "@/lib/tv/createDatafeed";
import { loadChartingLibrary } from "@/lib/tv/loadChartingLibrary";
import {
  chartPriceToUsd,
  DRAFT_LINE_ID,
  orderLineColor,
  usdToChartPrice,
  type LimitDraft,
  type LimitOrder,
  type LimitSide,
} from "@/lib/tv/limitOrder";
import { mountChartHeader } from "@/lib/tv/mountChartHeader";

type VisibleRange = { from: number; to: number };

type OrderLineApi = {
  remove: () => void;
  getPrice: () => number;
  setPrice: (value: number) => OrderLineApi;
  setText: (value: string) => OrderLineApi;
  setQuantity: (value: string) => OrderLineApi;
  setTooltip: (value: string) => OrderLineApi;
  setExtendLeft: (value: boolean) => OrderLineApi;
  setEditable: (value: boolean) => OrderLineApi;
  setCancellable: (value: boolean) => OrderLineApi;
  setLineColor: (value: string) => OrderLineApi;
  setLineStyle: (value: number) => OrderLineApi;
  setLineWidth: (value: number) => OrderLineApi;
  setBodyBorderColor: (value: string) => OrderLineApi;
  setBodyBackgroundColor: (value: string) => OrderLineApi;
  setBodyTextColor: (value: string) => OrderLineApi;
  setQuantityBackgroundColor: (value: string) => OrderLineApi;
  setQuantityBorderColor: (value: string) => OrderLineApi;
  setQuantityTextColor: (value: string) => OrderLineApi;
  setCancelButtonBorderColor: (value: string) => OrderLineApi;
  setCancelButtonBackgroundColor: (value: string) => OrderLineApi;
  setCancelButtonIconColor: (value: string) => OrderLineApi;
  onMove: (callback: (this: OrderLineApi) => void) => OrderLineApi;
  onMoving: (callback: (this: OrderLineApi) => void) => OrderLineApi;
  onCancel: (callback: (this: OrderLineApi) => void) => OrderLineApi;
};

type ChartApi = {
  setSymbol: (symbol: string, callback?: () => void) => void;
  refreshMarks: () => void;
  getPanes: () => Array<{
    getMainSourcePriceScale: () => {
      setAutoScale: (v: boolean) => void;
    } | null;
  }>;
  getVisibleRange: () => VisibleRange;
  setVisibleRange: (range: VisibleRange) => Promise<void>;
  createOrderLine?: (options?: { disableUndo?: boolean }) => OrderLineApi;
};

/** 线上挂的实例 + 上次刷样式用的 side（side 变了要重刷颜色） */
type LineEntry = { line: OrderLineApi; side: LimitSide };

function fmtQty(qty: number) {
  return qty >= 1000 ? qty.toFixed(0) : qty.toFixed(3);
}

/**
 * 颜色、虚实、能不能撤，只跟 side 和「是不是预览线」有关，建线时刷一次就够。
 * 每个 setter 都是一次跨 iframe 调用 + 一次重绘，别每次同步都无脑刷 15 个。
 */
function styleLine(line: OrderLineApi, side: LimitSide, isDraft: boolean) {
  const color = orderLineColor(side);
  line
    .setText(side === "buy" ? "限价买" : "限价卖")
    .setTooltip(
      isDraft ? "拖动这条线改限价，不用手输" : "拖动改价，点取消撤单（假单）",
    )
    .setExtendLeft(true)
    .setEditable(true)
    .setCancellable(!isDraft) // 预览线没挂上，不给撤单按钮
    .setLineWidth(1)
    .setLineStyle(isDraft ? 2 : 0) // 预览虚线，挂单实线
    .setLineColor(color)
    .setBodyBorderColor(color)
    .setBodyBackgroundColor("#0e1114")
    .setBodyTextColor(color)
    .setQuantityBackgroundColor(color)
    .setQuantityBorderColor(color)
    .setQuantityTextColor("#0b0e11");
  if (!isDraft) {
    line
      .setCancelButtonBorderColor(color)
      .setCancelButtonBackgroundColor("#0e1114")
      .setCancelButtonIconColor(color);
  }
}

/** 每次同步只写真正会变的两项：价格（换算到当前 Y 轴）和数量 */
function syncLineValue(
  line: OrderLineApi,
  priceUsd: number,
  tokenQty: number,
  mul: number,
) {
  line.setPrice(usdToChartPrice(priceUsd, mul)).setQuantity(fmtQty(tokenQty));
}

type WidgetApi = {
  remove: () => void;
  onChartReady: (cb: () => void) => void;
  headerReady: () => Promise<void>;
  activeChart: () => ChartApi;
  createButton: (options?: {
    align?: "left" | "right";
    useTradingViewStyle?: boolean;
  }) => HTMLElement;
  resize?: (width?: number, height?: number) => void;
};

/** 市值数量级和价格差很多，不自动缩放会飞出画面。 */
function fitPriceScale(chart: ChartApi) {
  chart.getPanes()[0]?.getMainSourcePriceScale()?.setAutoScale(true);
}

function restoreRange(chart: ChartApi, range: VisibleRange | undefined) {
  if (range && range.from > 0 && range.to > range.from) {
    void chart.setVisibleRange(range).finally(() => fitPriceScale(chart));
    return;
  }
  fitPriceScale(chart);
}

type TvChartProps = {
  tokenId: string;
  symbol: string;
  view: ChartView;
  onViewChange: (next: ChartView) => void;
  supply: number;
  bnbUsd: number;
  orders: LimitOrder[];
  draft: LimitDraft | null;
  onOrderMove: (id: string, priceUsd: number) => void;
  onOrderCancel: (id: string) => void;
  onDraftMove: (priceUsd: number) => void;
};

export const TvChart = memo(function TvChart({
  tokenId,
  symbol,
  view,
  onViewChange,
  supply,
  bnbUsd,
  orders,
  draft,
  onOrderMove,
  onOrderCancel,
  onDraftMove,
}: TvChartProps) {
  /**
   * ═══ 为什么这么多 ref？══════════════════════════════════════════════
   *
   * TradingView 是「命令式 + iframe」：widget / chart / OrderLine 都是浏览器里的
   * 长生命周期对象，不是 React 子组件。K 线 tick 在 datafeed 里更新，也不走 React。
   *
   * 若把这些都放进 useState / 直接闭包 props：
   * - 每次父组件 re-render 就要 widget.remove() 重建 → 图表闪、WS 重连、体验崩
   * - createDatafeed / bindDrag / onCancel 只在「建线、boot」时绑一次，闭包会陈旧
   *
   * 所以拆成三类 ref（下面分组注释）：
   *   A. TV 实例句柄 — 挂载 DOM、widget、chart API
   *   B. 最新 props 镜像 — 每次 render 写 .current，异步回调里读最新值
   *   C. 命令式副作用 — 限价线 Map、拖动中 id、顶栏重绘、symbol 去重
   *
   * 配合 memo：父组件 price/orders 变了，TvChart 可以 re-render 只同步限价线，
   * 但不会拆掉整个 TradingView widget。
   * ═══════════════════════════════════════════════════════════════════
   */

  // ── A. TV 实例句柄（boot effect 写入，cleanup 清空）────────────────
  /** 图表挂载的 DOM；TradingView.widget({ container }) 指向这里 */
  const hostRef = useRef<HTMLDivElement>(null);
  /** widget 本体；只在 tokenId/symbol 变化时 remove 重建 */
  const widgetRef = useRef<WidgetApi | null>(null);
  /** onChartReady 后的 chart API：setSymbol / refreshMarks / createOrderLine */
  const chartRef = useRef<ChartApi | null>(null);

  // ── B. 最新 props 镜像（render 末尾写 .current，不触发 effect 重跑）──
  /** datafeed.getView、顶栏按钮、限价线换算都读这个，避免闭包停在旧 view */
  const viewRef = useRef(view);
  /** supply + bnbUsd；datafeed 缩放和 OrderLine 价格 ↔ USD 换算用 */
  const scaleRef = useRef({ supply, bnbUsd });
  /** 父组件回调；mountChartHeader 里点击切轴时调，header 不随 props 重建 */
  const onViewChangeRef = useRef(onViewChange);
  /** 限价单列表 / 预览；syncOrderLines 读最新，不必把 orders 放进 boot 依赖 */
  const ordersRef = useRef(orders);
  const draftRef = useRef(draft);
  /** 拖线 / 撤单回调；bindDrag、onCancel 只绑一次，通过 ref 调最新父函数 */
  const onOrderMoveRef = useRef(onOrderMove);
  const onOrderCancelRef = useRef(onOrderCancel);
  const onDraftMoveRef = useRef(onDraftMove);

  // ── C. 命令式副作用（React 管不了的 TV 对象状态）──────────────────
  /** 图上已创建的 OrderLine 实例；React state 里没有这些 iframe 里的线 */
  const linesRef = useRef(new Map<string, LineEntry>());
  /** 正在拖哪条线；拖动中不回写 React，防止旧 props 把线拽回去抖动 */
  const draggingIdRef = useRef<string | null>(null);
  /** mountChartHeader 返回的重绘函数；showKol 等变时刷新 iframe 顶栏按钮态 */
  const paintHeaderRef = useRef<(() => void) | null>(null);
  /** 当前 chartSymbol；和 next 比可避免重复 setSymbol（同轴不触发整图重载） */
  const symbolRef = useRef(chartSymbol(tokenId, view));

  // 每轮 render 同步 B 组：读 ref 的地方永远是最新 props，无需把 props 加进 boot deps
  viewRef.current = view;
  scaleRef.current = { supply, bnbUsd };
  onViewChangeRef.current = onViewChange;
  ordersRef.current = orders;
  draftRef.current = draft;
  onOrderMoveRef.current = onOrderMove;
  onOrderCancelRef.current = onOrderCancel;
  onDraftMoveRef.current = onDraftMove;

  /** 限价线同步逻辑；用 ref 包函数体，effect / setSymbol 回调里调 .current() 避免陈旧闭包 */
  const syncOrderLinesRef = useRef<() => void>(() => {});
  syncOrderLinesRef.current = () => {
    const chart = chartRef.current;
    const create = chart?.createOrderLine;
    if (!chart || typeof create !== "function") return;
    const mul = scaleMultiplier(
      viewRef.current,
      scaleRef.current.supply,
      scaleRef.current.bnbUsd,
    );
    const next = ordersRef.current;
    const draftLine = draftRef.current;
    const lines = linesRef.current;
    const keep = new Set(next.map((o) => o.id));
    if (draftLine) keep.add(DRAFT_LINE_ID);

    // React 里没了的线（撤单 / 预览转正式）要从图上摘掉
    for (const [id, entry] of lines) {
      if (!keep.has(id)) {
        try {
          entry.line.remove();
        } catch {
          /* widget 已拆时 remove 会抛 */
        }
        lines.delete(id);
      }
    }

    // 乘数必须在回调触发的那一刻重算：bindDrag 只在建线时绑一次，
    // 但用户中途可能切了价格/市值、USD/BNB，闭包里的旧 mul 会把价格换算错
    const readUsd = (line: OrderLineApi) =>
      chartPriceToUsd(
        line.getPrice(),
        scaleMultiplier(
          viewRef.current,
          scaleRef.current.supply,
          scaleRef.current.bnbUsd,
        ),
      );

    const bindDrag = (
      line: OrderLineApi,
      id: string,
      onPrice: (usd: number) => void,
    ) => {
      const commit = function (this: OrderLineApi) {
        const usd = readUsd(this);
        if (usd != null) onPrice(usd);
      };
      // 拖动过程线由 TradingView 自己跟手；这里只记 id，松手再写 React，避免每帧 setState
      try {
        line.onMoving(function () {
          draggingIdRef.current = id;
        });
      } catch {
        /* 部分构建没有 onMoving */
      }
      line.onMove(function (this: OrderLineApi) {
        draggingIdRef.current = null;
        commit.call(this);
      });
    };

    /** 建线 + 刷一次性样式；createOrderLine 在图表没 ready 时会抛，返回 undefined 让调用方跳过 */
    const createEntry = (id: string, side: LimitSide, isDraft: boolean) => {
      let line: OrderLineApi;
      try {
        line = create.call(chart, { disableUndo: true });
      } catch {
        return undefined;
      }
      const entry: LineEntry = { line, side };
      lines.set(id, entry);
      styleLine(line, side, isDraft);
      return entry;
    };

    /** side 只有预览线会变（在面板上切买/卖），变了才重刷颜色 */
    const restyleIfSideChanged = (
      entry: LineEntry,
      side: LimitSide,
      isDraft: boolean,
    ) => {
      if (entry.side === side) return;
      entry.side = side;
      styleLine(entry.line, side, isDraft);
    };

    for (const order of next) {
      const id = order.id;
      let entry = lines.get(id);
      if (!entry) {
        entry = createEntry(id, order.side, false);
        if (!entry) continue;
        bindDrag(entry.line, id, (usd) => onOrderMoveRef.current(id, usd));
        entry.line.onCancel(function (this: OrderLineApi) {
          try {
            this.remove();
          } catch {
            /* already gone */
          }
          linesRef.current.delete(id);
          onOrderCancelRef.current(id);
        });
      } else {
        restyleIfSideChanged(entry, order.side, false);
      }
      // 正在被拖的线不回写，否则手里的线会被 React 的旧值拽回去（抖动）
      if (draggingIdRef.current !== id)
        syncLineValue(entry.line, order.priceUsd, order.tokenQty, mul);
    }

    if (draftLine) {
      let entry = lines.get(DRAFT_LINE_ID);
      if (!entry) {
        entry = createEntry(DRAFT_LINE_ID, draftLine.side, true);
        if (!entry) return;
        bindDrag(entry.line, DRAFT_LINE_ID, (usd) =>
          onDraftMoveRef.current(usd),
        );
      } else {
        restyleIfSideChanged(entry, draftLine.side, true);
      }
      if (draggingIdRef.current !== DRAFT_LINE_ID) {
        syncLineValue(entry.line, draftLine.priceUsd, draftLine.tokenQty, mul);
      }
    }
  };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const lines = linesRef.current;
    let disposed = false;

    const boot = async () => {
      await loadChartingLibrary();
      if (disposed || !hostRef.current || !window.TradingView) return;

      const widget = new window.TradingView.widget({
        symbol: chartSymbol(tokenId, viewRef.current),
        interval: "1S",
        container: hostRef.current,
        library_path: "/charting_library/",
        locale: "zh",
        timezone: "Asia/Shanghai",
        autosize: true,
        fullscreen: false,
        theme: "dark",
        datafeed: createDatafeed({
          tokenId,
          displayName: symbol,
          getView: () => viewRef.current,
          getSupply: () => scaleRef.current.supply,
          getBnbUsd: () => scaleRef.current.bnbUsd,
          onMarksChange: () => chartRef.current?.refreshMarks(),
        }),
        time_frames: [
          { text: "1m", resolution: "1S", description: "秒" },
          { text: "5m", resolution: "5S" },
          { text: "15m", resolution: "15S" },
          { text: "1h", resolution: "1" },
          { text: "4h", resolution: "5" },
          { text: "1d", resolution: "15" },
        ],
        enabled_features: ["seconds_resolution"],
        disabled_features: [
          "header_compare",
          "header_saveload",
          "header_screenshot",
          "display_market_status",
          "header_symbol_search",
        ],
        overrides: {
          "paneProperties.background": "#0b0e11",
          "paneProperties.backgroundType": "solid",
        },
      }) as unknown as WidgetApi;

      widgetRef.current = widget;
      await widget.headerReady();
      if (disposed) return;
      // 顶栏在图表 iframe 里，和 GMGN 一样叠在 K 线上
      paintHeaderRef.current = mountChartHeader(
        widget,
        () => viewRef.current,
        (next) => onViewChangeRef.current(next),
      );

      widget.onChartReady(() => {
        if (disposed) return;
        chartRef.current = widget.activeChart();
        const pending = chartSymbol(tokenId, viewRef.current);
        if (pending !== symbolRef.current) {
          symbolRef.current = pending;
          chartRef.current.setSymbol(pending, () => {
            if (!disposed && chartRef.current) fitPriceScale(chartRef.current);
          });
        } else {
          fitPriceScale(chartRef.current);
        }
        chartRef.current.refreshMarks();
        syncOrderLinesRef.current();
      });

      const host = hostRef.current;
      if (host && typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(() => {
          const w = Math.floor(host.clientWidth);
          const h = Math.floor(host.clientHeight);
          if (w < 8 || h < 8) return;
          const iframe = host.querySelector("iframe");
          if (iframe) {
            iframe.style.position = "absolute";
            iframe.style.inset = "0";
            iframe.style.width = "100%";
            iframe.style.height = "100%";
            iframe.style.maxHeight = "100%";
            iframe.style.border = "0";
          }
        });
        ro.observe(host);
        (widget as WidgetApi & { __ro?: ResizeObserver }).__ro = ro;
      }
    };

    void boot();

    return () => {
      disposed = true;
      // widget.remove() 会把线一起带走，这里只清索引
      lines.clear();
      chartRef.current = null;
      paintHeaderRef.current = null;
      const ro = (
        widgetRef.current as (WidgetApi & { __ro?: ResizeObserver }) | null
      )?.__ro;
      ro?.disconnect();
      widgetRef.current?.remove();
      widgetRef.current = null;
      host.innerHTML = "";
    };
  }, [tokenId, symbol]);

  // 换轴等于换品种：先记下时间窗口，数据回来再 setVisibleRange，否则 1s 历史不够会像跳空。
  // 依赖只取 yAxis/quote 两个字段（不是整个 view），showKol 变化不该触发 setSymbol。
  const { yAxis, quote } = view;
  useEffect(() => {
    paintHeaderRef.current?.();
    const next = chartSymbol(tokenId, { yAxis, quote });
    if (next === symbolRef.current) return;
    const chart = chartRef.current;
    if (!chart) return;
    const range = chart.getVisibleRange();
    symbolRef.current = next;
    chart.setSymbol(next, () => {
      restoreRange(chart, range);
      syncOrderLinesRef.current();
    });
  }, [tokenId, yAxis, quote]);

  useEffect(() => {
    syncOrderLinesRef.current();
  }, [orders, draft, yAxis, quote, supply, bnbUsd]);

  // 只过滤标记，不必 setSymbol
  useEffect(() => {
    paintHeaderRef.current?.();
    chartRef.current?.refreshMarks();
  }, [view.showKol, view.showMine]);

  return (
    <div className="relative h-full min-h-0 w-full overflow-hidden [contain:strict]">
      <div ref={hostRef} className="absolute inset-0 overflow-hidden" />
    </div>
  );
});
