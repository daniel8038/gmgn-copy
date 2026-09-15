import { TokenWorkspace } from "@/components/token/TokenWorkspace"

/** Next 16：params 是 Promise，要 await。真正交互在 Client 的 TokenWorkspace。 */
export default async function TokenPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  return <TokenWorkspace id={id} />
}
