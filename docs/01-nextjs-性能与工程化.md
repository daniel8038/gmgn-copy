# Next.js 使用重点 + 性能优化 + 工程化

本文只讲 **这个项目里真实用到 / 真实改过** 的东西，每一条都能在 `src/` 里找到对应代码。
技术栈：Next 16（App Router + Turbopack）、React 19、TanStack Query v5、Tailwind v4。

场景特殊性要先说清楚，因为它决定了后面所有取舍：

> 这是一个 **每秒钟被 WebSocket 推几十次数据的盯盘页**。
> 普通 CRUD 站的性能瓶颈在「首屏包多大、接口多慢」；
> 盯盘站的瓶颈在「**一条推送到达后，React 要重渲染多少东西**」。
> 所以本文分两半：前半是 Next 的工程化（首屏、打包、缓存），后半是运行时渲染（帧率）。

---

## 第一部分：Next.js 的使用重点

### 1.1 Server Component 和 Client Component 的边界画在哪

App Router 里，组件默认是 **Server Component**：在 Node 里执行，结果以 HTML + RSC payload 的形式发下来，**它的代码不进浏览器 bundle**。
写了 `"use client"` 的文件才是 Client Component：会被打进 bundle、会 hydrate、才能用 `useState` / `useEffect` / `window`。

本项目的边界：

```
src/app/layout.tsx          Server   ← 定义 metadata、字体，不含任何交互
src/app/page.tsx            Server   ← 只有一行 <ScannerBoard />
src/app/token/[id]/page.tsx Server   ← await params、generateMetadata
  └── components/**         Client   ← 从这里往下全是交互
```

关键认知：**`"use client"` 标记的是「边界」，不是「这个文件」。**
一旦某个文件是 client，它 `import` 的所有组件都会被拉进客户端 bundle。所以边界要尽量往下压。

本项目里 page 保持 Server 外壳的收益很直接：路由壳、metadata 计算都不进 bundle，而且 `generateMetadata` 能在服务端就把 `<title>` 写进 HTML。

**穿透技巧（值得记住）**：Client 组件可以接收 Server 组件作为 `children`。
`Providers` 是 client（要用 `useState` 建 QueryClient），但它包着的 `{children}` 仍然可以是一棵 Server 树——因为 children 是以「已经渲染好的结果」传进来的，不是在 client 里 import 的。

```tsx
// src/app/layout.tsx（Server）
<Providers>{children}</Providers>   // Providers 是 client，children 依旧可以是 server 树
```

### 1.2 Next 16 的 params 是 Promise

```tsx
// src/app/token/[id]/page.tsx
export default async function TokenPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <TokenWorkspace id={id} />
}
```

Next 15 起 `params` / `searchParams` 改成异步，为的是让框架能在拿到路由参数之前就开始流式渲染静态部分。忘了 `await` 会拿到一个 Promise 对象，类型上也会报。

### 1.3 metadata：能在服务端算好就别放到 useEffect

本次加的：

```tsx
// layout.tsx —— 模板，子页面只给 "%s" 的部分
export const metadata: Metadata = {
  title: { default: "扫链盯盘", template: "%s | 扫链盯盘" },
}

// token/[id]/page.tsx —— 动态标题
export async function generateMetadata({ params }): Promise<Metadata> {
  const { id } = await params
  return { title: id }          // → "tok_1 | 扫链盯盘"
}
```

为什么不用 `useEffect` 改 `document.title`：那要等 JS 下载 → hydrate → effect 执行，慢一整个来回；而且分享链接时爬虫抓到的是空标题。

同时新增了 `viewport` 导出（Next 14 起 viewport / themeColor 从 metadata 里拆出来了）：

```tsx
export const viewport: Viewport = {
  width: "device-width", initialScale: 1, maximumScale: 1,
  themeColor: "#0b0e11", colorScheme: "dark",
}
```

`colorScheme: dark` 让浏览器原生控件（滚动条、表单）直接按暗色画，省掉自己覆盖样式；禁掉缩放是为了避免盯盘页误触双指缩放。

### 1.4 next/font：自托管字体

```tsx
const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] })
```

它在**构建期**把字体文件下载下来和你的产物一起托管，生成的 `@font-face` 带 `size-adjust`。收益有两个，都是可量化的：

- 少一次对 `fonts.googleapis.com` 的 DNS + TLS + 请求（首屏关键路径上）
- 后备字体和正式字体的度量被对齐，字体加载完不会整页「跳一下」（CLS）

### 1.5 rewrites：为什么浏览器不直接打 8787

```ts
// next.config.ts
async rewrites() {
  return [{ source: "/api/mock/:path*", destination: "http://127.0.0.1:8787/:path*" }]
}
```

前端代码里一律写 `/api/mock/xxx`。走同源代理换来三件事：

1. **不用配 CORS**，也就不会有预检 OPTIONS 多一个来回
2. **Cookie / 鉴权头能自然带上**（跨域要额外开 credentials）
3. 后端地址是部署配置，不是前端常量，换环境不用改代码

注意：改 `next.config.ts` 必须重启 dev server，HMR 不覆盖配置文件。

---

## 第二部分：工程化配置（本次实际改动）

全部在 `next.config.ts` 和 `package.json`，逐条说收益。

### 2.1 静态大文件的缓存头（收益最大的一条）

TradingView Charting Library 放在 `public/charting_library/`，是几 MB、上百个文件名带 hash 的死文件。
**Next 对 `public/` 默认只给弱缓存**，等于每次刷新都要跟服务器协商几十上百个请求。

```ts
async headers() {
  return [{
    source: "/charting_library/:path*",
    headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
  }]
}
```

`immutable` 的含义是「在有效期内，即使用户按刷新也别来问我」。
文件名自带 hash → 内容变了文件名就变 → 可以安全地永久缓存。验证：

```bash
curl -I http://localhost:3000/charting_library/charting_library.standalone.js
# Cache-Control: public, max-age=31536000, immutable
```

**这条规则的通用形式**：文件名带 hash 的 → `immutable`；文件名固定的（如 `/index.html`）→ `no-cache`。搞反了就是要么缓存不住，要么发版用户刷不出新代码。

### 2.2 代码分割：next/dynamic

图表那一坨（widget 容器 + datafeed + 顶栏注入）只有详情页用得到，而且**必须在浏览器跑**（要摸 `window.TradingView`）。静态 import 会把它打进 client bundle，首页也得下载。

```tsx
// src/components/token/TokenWorkspace.tsx
const TvChart = dynamic(() => import("@/components/token/TvChart").then((m) => m.TvChart), {
  ssr: false,
  loading: () => <div className="h-full w-full bg-[#0b0e11]" />,
})
```

三个参数都有讲究：

- `.then(m => m.TvChart)`：`dynamic` 要一个默认导出，命名导出得自己取，取完 **TS 类型还在**
- `ssr: false`：不在服务端渲染它。对依赖 `window` 的组件是必须的，否则 SSR 直接报错
- `loading`：给一个**同尺寸**占位。不给的话 chunk 到达前后布局会跳（CLS）

同样处理了工具窗内容 `DockBody`——不点开就永远用不到的东西，没理由压在首屏包里。

**什么时候不该 dynamic**：首屏就要看到的东西。拆出去只会多一次网络往返，反而更慢。

### 2.3 optimizePackageImports

```ts
experimental: { optimizePackageImports: ["@tanstack/react-query", "@tanstack/react-virtual"] }
```

这类包是 barrel 导出（`index.ts` 里 re-export 一大堆）。你写 `import { useQuery } from "@tanstack/react-query"`，打包器为了判断副作用，常常把整个 barrel 都拉进来。开了之后 Next 自动把它改写成指向具体模块的路径。

### 2.4 剩下几条小的

```ts
poweredByHeader: false,                    // 少一个没用的响应头
productionBrowserSourceMaps: false,        // 生产不公开 sourcemap，构建也更快
compiler: {
  removeConsole: isProd ? { exclude: ["error", "warn"] } : false,
},
```

`removeConsole` 保留 `error`/`warn`：线上监控还得靠它们。全删掉是常见的过度优化。

### 2.5 质量门禁

```json
"lint": "eslint src",
"typecheck": "tsc --noEmit",
"check": "npm run typecheck && npm run lint"
```

提交前一条 `npm run check`。CI 里也是这条。

**Next 16 的 lint 值得单独说**：`eslint-config-next` 带的 `react-hooks` v6 已经内置 React Compiler 的静态检查，会报一些以前不报的错，比如：

| 报错 | 含义 | 本项目怎么处理 |
|---|---|---|
| `Cannot access refs during render` | 渲染期间读写 `ref.current` | 重构掉了：把「和上一次比对」的逻辑挪到写缓存时做（见 `useScanner`） |
| `Calling setState synchronously within an effect` | effect 里直接 setState 造成级联渲染 | `DockProvider` 从 localStorage 补水是合法例外，加了带说明的 `eslint-disable` |
| `Compilation Skipped: Use of incompatible library` | 该组件 React Compiler 不自动 memo | `VirtualRows` 用了 TanStack Virtual，只能手动 memo，属于已知情况 |

这些不是形式主义：前两条真的会在并发渲染下产生难查的 bug。

---

## 第三部分：运行时性能（盯盘页的真正战场）

### 3.0 先找到问题：一条推送会重渲染多少东西

原来的详情页是这样的：

```
WS trade 到达
  └─ setQueryData(["token", id])         价格变了
       └─ TokenWorkspace 重渲染           ← 它在顶层 useQuery
            ├─ TokenHeader                 应该的
            ├─ TradePanel                  应该的
            ├─ VSplit                      不必要
            │    ├─ TvChart                不必要，而且它很重
            │    └─ TokenTape              不必要
            │         └─ 20 行可见行       不必要
            └─ DockShell / DockPanel       不必要
```

mock 后端每 **120ms** 推一条 `bar`，也就是**每秒约 8 次整棵树重渲染**。
**问题的根不是「组件慢」，是「订阅挂太高了」。**

### 3.1 第一刀：把订阅下沉到叶子节点

`useQuery` 会让**调用它的那个组件**在数据变化时重渲染。所以谁要用价格，谁自己去订。

`src/hooks/useTokenTicker.ts` 拆成了三个：

```ts
useTokenTickerSync(id)   // 只把 WS 消息写进缓存，自己不 useQuery → 不会因为价格变化重渲染
useTokenTicker(id)       // 完整行情，给真正显示价格的叶子（TokenHeader / TradePanel）
useTokenMeta(id)         // 只要不随价格变的部分（symbol、supply）
```

`TokenWorkspace` 现在只调 `useTokenTickerSync` + `useTokenMeta`，于是**价格跳动完全不会触达图表和成交表那棵子树**。

### 3.2 第二刀：select + 结构共享，让「没变」真的等于「没变」

`useTokenMeta` 的实现：

```ts
useQuery({
  ...tokenQuery(id),
  select: (t) => ({
    id: t.id, name: t.name, symbol: t.symbol, contract: t.contract,
    supply: Math.round(t.mcap / Math.max(t.price, 1e-12)),   // 取整抹掉浮点漂移
  }),
})
```

要点：

1. `select` 的返回值会经过 **结构共享（`replaceEqualDeep`）**。如果这次算出来的对象和上次**深度相等**，Query 会把**上次那个引用**还给你 → 组件不重渲染。
2. 所以 `select` 里必须避免「值一样但每次都不同」的东西。`supply = mcap / price` 理论上恒定，但浮点除法会漂 `1e-9`，不取整的话结构共享永远命中不了，这一刀就白挥了。

**结构共享是整套优化的地基**，`Providers` 里显式写了 `structuralSharing: true`（本来就是默认值，写出来是提醒别关）。它同时保证：扫链推 36 行、只有 3 行变了时，**另外 33 行的对象引用不变**。

### 3.3 第三刀：memo（前两刀做完它才有意义）

`React.memo` 做的是浅比较 props。如果每次 props 都是新对象，memo 就是纯开销。所以顺序必须是：先让数据引用稳定，再 memo。

本次 memo 的组件和各自的理由：

| 组件 | 理由 |
|---|---|
| `TokenCard` | 36 张卡片，每批推送只有几张真的变了 |
| `TokenColumn` | 整列没变就整列跳过 |
| `ActivityRow` / `HolderRowView` | 每来一笔成交，只有新的那一行该渲染 |
| `TvChart` | 最重的组件，props 现在稳定了 |
| `TokenTape` / `TradePanel` / `TokenHeader` / `TickerBar` | 隔离各自的刷新源 |

配套：`useScanner` 里的分组改成**在写缓存时就做完**，让结构共享连「某一列的数组引用」也一起保住：

```ts
// 写进缓存的是 { rows, byStatus }，而不是渲染时 useMemo 再分组
queryClient.setQueryData(["scanner"], group(msg.rows))
```

这样「某一列一行都没变」时，`byStatus.new` 这个数组引用都不变，`TokenColumn` 的 memo 直接命中。
（顺带：这个写法也避开了 React Compiler 的 `Cannot access refs during render`——原来的做法要用 ref 存上一次的结果。）

### 3.4 长列表：虚拟滚动 + 稳定 key

`VirtualRows` 基于 `@tanstack/react-virtual`。两个容易忽略的点：

**（1）稳定 key 决定了 memo 有没有用**

虚拟列表默认用 index 当 key。成交是**往头部插**的，插一条之后所有 index 都平移一位，index=5 的行换了一个对象 → 20 个可见行全部重渲染。

```tsx
<VirtualRows items={rows} rowHeight={36} getKey={tradeKey} renderRow={renderTrade} />
//                                        ^^^^^^^^^^^^^^^ getKey = (row) => row.id
```

按 id 做 key 后，React 用 key 对齐新旧树，老行的 props 引用没变 → memo 生效 → **只渲染新插进来的那一行**。

**（2）传进去的函数必须是稳定引用**

```tsx
// 模块级常量，不是内联箭头函数
const tradeKey = (row: TradeRow) => row.id
const renderTrade = (row: TradeRow) => <ActivityRow row={row} />
```

内联写 `getKey={(r) => r.id}` 的话，每次渲染都是新函数，`useVirtualizer` 内部的 `useCallback` 依赖变化 → 测量器反复重建。

另外容器上加了 `[contain:content]`，告诉浏览器这个子树的布局/绘制不会影响外面，滚动时能少算很多。

### 3.5 不想虚拟化的中等列表：content-visibility

扫链三列每列十几张卡，上虚拟列表有点重。用 CSS 就够：

```tsx
className="... [contain-intrinsic-size:auto_96px] [content-visibility:auto]"
```

`content-visibility: auto` 让浏览器**跳过视口外元素的布局和绘制**；`contain-intrinsic-size` 给它一个占位高度，避免滚动条长度乱跳。一行 CSS 拿到接近虚拟列表的效果，代价是元素仍在 DOM 里（DOM 数量本身不夸张时完全够用）。

### 3.6 拖拽：一帧都不要走 React

浮窗拖动如果每次 `pointermove` 都 `setState`，就是「一帧一次 React 渲染 + diff + 提交」，鼠标必然甩在窗口外面。

`DockPanel` 的做法是**拖动过程完全不碰 React**：

```ts
const onMove = (ev: PointerEvent) => {
  dx = ev.clientX - startX
  dy = ev.clientY - startY
  node.style.transform = `translate3d(${dx}px, ${dy}px, 0)`   // 直接写 DOM
}
```

只在四个时刻 setState：开/关、从贴边抬起、松手落位、改完尺寸。
配套三件事：`setPointerCapture`（指针移出元素也照样收到事件）、`transform` 而不是 `left/top`（只触发合成，不触发布局）、`willChange` 在拖动期间临时打开（一直开着反而占显存）。

图表/成交表中间那条分隔条（`VSplit`）更彻底：它**连 state 都没有**，尺寸的真相就在 DOM + 一个 ref 里，
因为这个高度没有任何别的组件需要读。判断标准可以就这么简单——**这个值有没有别人要读？没有就别放进 state。**

两处拖动的完整推导分别在 `05-底栏工具窗拖动实现.md` 和 `06-图表与成交表拖动分栏.md`。

### 3.7 别在渲染路径上做同步 IO

原来每次点一下浮窗都会 `raise()` → setState → **在 setState 的 updater 里同步写 localStorage**。两个问题：

1. `localStorage.setItem` 是同步 IO，点一下卡一下
2. 在 updater 里做副作用，StrictMode 下会执行两次

改成：

```ts
// 提交后再写，还带防抖
useEffect(() => {
  if (!dirtyRef.current) return
  const t = setTimeout(() => saveDock(panels), 150)
  return () => clearTimeout(t)
}, [panels])

// 已经在最上层就整个跳过
const raise = (id) => write((prev) => (prev[id].z === zRef.current ? prev : { ... }))
```

**通用规则**：setState 的 updater 必须是纯函数。副作用放 effect 或事件处理器。

### 3.8 其他零碎但有效的

- **数字用 `tabular-nums`**：等宽数字，价格跳动时不会左右抖（顺带减少重排）
- **图片 `loading="lazy" decoding="async"`**：头像不阻塞主线程解码
- **`overscan` 从 10 降到 6**：多渲染的行是纯浪费
- **WS 心跳前缀短路**：`raw.startsWith('{"type":"pong"')` 先挡掉，不进 `JSON.parse`
- **scroll 监听加 `{ passive: true }`**：告诉浏览器不会 `preventDefault`，滚动不必等 JS

### 3.9 怎么验证，而不是凭感觉

1. **React DevTools → Profiler → 勾 "Highlight updates when components render"**
   最直观：改之前推一条数据整屏闪，改之后只有该闪的地方闪。
2. **Profiler 录一段**，看 commit 数量和每次 commit 的组件数。
3. **Performance 面板**：看 Long Task（>50ms 的黄条）和帧率。
4. **底栏那个指示灯**（`NetStatusChip`）：`ms` 是 WS 往返，`fps` 是 rAF 实测帧率。日常开发时瞄一眼就知道有没有把页面搞卡。
5. **`npm run build` 的产物**：看 First Load JS 有没有因为一次改动突然变大。

---

## 速查表

**Next 工程化**

- [ ] `page.tsx` 保持 Server，`"use client"` 尽量往叶子压
- [ ] 动态标题用 `generateMetadata`，不要 `useEffect` 改 title
- [ ] 字体用 `next/font`
- [ ] 重、且只在某条路由用的组件 → `next/dynamic`（依赖 window 的加 `ssr: false` + `loading` 占位）
- [ ] 后端走 `rewrites` 同源代理
- [ ] hash 文件名的静态资源配 `immutable`
- [ ] `removeConsole`（留 error/warn）、`poweredByHeader: false`
- [ ] `npm run check` 进 CI

**高频数据页渲染**

- [ ] 订阅挂在叶子，不要挂在容器
- [ ] 只要部分字段就用 `select`，并保证结果可深度相等（浮点记得取整）
- [ ] 确认结构共享没被关掉
- [ ] 数据引用稳定之后再 `memo`
- [ ] 长列表虚拟化 + **按 id 的稳定 key** + 稳定的回调引用
- [ ] 中等列表用 `content-visibility: auto`
- [ ] 拖拽/缩放直接写 `style.transform`，别走 state
- [ ] 渲染路径上不做同步 IO（localStorage / JSON.stringify 大对象）
