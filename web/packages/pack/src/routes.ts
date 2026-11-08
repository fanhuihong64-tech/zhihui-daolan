/**
 * 内容包 v1.2 路网（routes.json）→ @zhijing/core 的寻路。终端 Kotlin 端（RouteGraph.kt）与扫码带走（api）都按这里的规则：
 * 只取一个空间的节点与路段；长度用路段自带的 lengthMeters（一张网里有一条没有米数就整张按像素，不报米数与用时）；
 * 速度与台阶惩罚取该空间的路网设置。测试向量 tools/package-build/test/vectors/route-v12.json 两端对拍。
 */
import type { PackageRouteNetwork, PackageRoutes } from '@zhijing/contract'
import {
  planRoute,
  type RouteEndpoint,
  type RouteGraph,
  type RouteOptions,
  type RoutePlan,
} from '@zhijing/core'

export interface PackageRouteGraph {
  graph: RouteGraph
  network: PackageRouteNetwork | null
}

export function routeGraphOf(routes: PackageRoutes, spaceId: string): PackageRouteGraph {
  const nodes = routes.nodes.filter((n) => n.spaceId === spaceId)
  const ids = new Set(nodes.map((n) => n.id))
  return {
    graph: {
      nodes: nodes.map((n) => ({
        id: n.id,
        x: n.x,
        y: n.y,
        poiId: n.poiId ?? null,
        slotId: n.slotId ?? null,
      })),
      edges: routes.edges
        .filter((e) => ids.has(e.from) && ids.has(e.to))
        .map((e) => ({
          id: e.id,
          from: e.from,
          to: e.to,
          kind: e.kind ?? 'walkway',
          accessible: e.accessible,
          oneway: e.oneway ?? false,
          openHours: e.openHours ?? null,
          lengthM: e.lengthMeters,
        })),
    },
    network: routes.networks?.find((n) => n.spaceId === spaceId) ?? null,
  }
}

export type PackagePlanOptions = Pick<RouteOptions, 'accessible' | 'at' | 'stairsPenalty'> & {
  optimizeOrder?: boolean
}

/** 用内容包里的路网规划一条路线（起点 → 一个或多个目的地） */
export function planPackageRoute(
  routes: PackageRoutes,
  spaceId: string,
  from: RouteEndpoint,
  stops: readonly RouteEndpoint[],
  options: PackagePlanOptions = {},
): RoutePlan {
  const { graph, network } = routeGraphOf(routes, spaceId)
  return planRoute(
    graph,
    from,
    stops,
    { edgeMeters: true },
    {
      ...(network
        ? {
            walkSpeed: network.walkSpeed,
            accessibleSpeed: network.accessibleSpeed,
            stairsPenalty: network.stairsPenalty,
          }
        : {}),
      ...options,
    },
  )
}
