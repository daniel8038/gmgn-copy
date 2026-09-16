# gmgn-lab 学习笔记

围绕这个项目的实现写的几份笔记，每条结论都能在 `src/` 里找到对应代码。

| 文档 | 内容 |
|---|---|
| [01-nextjs-性能与工程化.md](./01-nextjs-性能与工程化.md) | Next.js App Router 使用重点、工程化配置（打包/缓存/代码分割）、高频推送页面的渲染优化 |
| [02-websocket-封装与使用.md](./02-websocket-封装与使用.md) | 全站单例 WS：频道引用计数、退避重连、心跳与僵尸连接、数据如何落进 Query 缓存 |
| [03-tradingview-图表实现.md](./03-tradingview-图表实现.md) | Charting Library：datafeed、Y 轴切换、Marks、**假限价单 Order Line** |
| [04-环境与部署.md](./04-环境与部署.md) | 开发/生产环境变量、Vercel 部署、与 mock-trading-data 对接 |
| [05-底栏工具窗拖动实现.md](./05-底栏工具窗拖动实现.md) | 底栏弹窗：pointer 拖动、贴边吸附、portal、localStorage |
| [06-图表与成交表拖动分栏.md](./06-图表与成交表拖动分栏.md) | 上图下表的可拖分隔条：CSS Grid 三行、零 setState 拖动、与图表 iframe 的配合 |
| [07-性能优化总览.md](./07-性能优化总览.md) | **全项目性能优化清单**，横切五层（网络/数据/渲染/交互/图表）+ 构建交付、反模式、边界 |

怎么看：

- 想要全局视角、或者准备面试，从 [07](./07-性能优化总览.md) 开始，它按「层」横切一遍所有优化，再按索引跳到对应模块细读
- 01~06 是按模块写的深挖，05 和 06 是同一套「拖动不走 React」思路的两个应用，建议连着看

## 跑起来

```bash
npm run mock:ws     # 终端 1：假后端 8787（也可改用线上 mock，见 .env.example）
npm run dev         # 终端 2：http://localhost:3000
npm run check       # 类型 + lint
```

环境变量说明见 [04-环境与部署.md](./04-环境与部署.md) 与根目录 `.env.example`。
