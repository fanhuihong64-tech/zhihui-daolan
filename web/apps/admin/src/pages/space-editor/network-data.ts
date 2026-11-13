import type { RouteNetwork } from '@zhijing/contract'
import type { RouteGraph } from '@zhijing/core'

/** 路网查询键：空间页编辑器与选位地图共用同一份缓存，打开选位时不再重复请求 */
export const networkKeys = { get: (spaceId: string) => ['route-network', spaceId] as const }

/** 服务端路网（带米制长度）→ 本地图结构（编辑器与选位地图都用这一份） */
export function networkToGraph(n: RouteNetwork): RouteGraph {
  return {
    nodes: n.nodes.map((x) => ({ ...x })),
    edges: n.edges.map(({ lengthPx: _px, lengthM: _m, ...e }) => ({ ...e })),
  }
}
