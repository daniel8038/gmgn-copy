import type { Metadata } from "next"
import { TokenWorkspace } from "@/components/token/TokenWorkspace"

type Props = { params: Promise<{ id: string }> }

/**
 * 标题在 Server 端算好，跟着 HTML 一起发下去。
 * 放到客户端用 useEffect 改 document.title 也能work，但那已经晚了一个来回，
 * 分享链接的爬虫也读不到。
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params
  // 这里只给 title 字符串，外层 layout 的 template（"%s | 扫链盯盘"）会自动套上
  return { title: id, description: `${id} 的实时 K 线、成交与持有者` }
}

/** Next 16：params 是 Promise，要 await。真正交互在 Client 的 TokenWorkspace。 */
export default async function TokenPage({ params }: Props) {
  const { id } = await params
  return <TokenWorkspace id={id} />
}
