# gmgn-lab 学习笔记

围绕这个项目的实现写的三份笔记，每条结论都能在 `src/` 里找到对应代码。

| 文档 | 内容 |
|---|---|
| [01-nextjs-性能与工程化.md](./01-nextjs-性能与工程化.md) | Next.js App Router 使用重点、工程化配置（打包/缓存/代码分割）、高频推送页面的渲染优化 |
| [02-websocket-封装与使用.md](./02-websocket-封装与使用.md) | 全站单例 WS：频道引用计数、退避重连、心跳与僵尸连接、数据如何落进 Query 缓存 |
| [03-tradingview-图表实现.md](./03-tradingview-图表实现.md) | Charting Library 接入：datafeed、秒级 K 线聚合、一套数据画四种 Y 轴、Marks、自定义顶栏 |

## 跑起来

```bash
npm run mock:ws     # 假后端，HTTP + WS 都在 8787
npm run dev         # http://localhost:3000
npm run check       # 类型 + lint
```
