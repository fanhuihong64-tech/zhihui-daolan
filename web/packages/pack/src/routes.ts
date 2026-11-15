/**
 * 内容包 v1.2 路网（routes.json）→ @zhijing/core 的寻路。终端 Kotlin 端（RouteGraph.kt）与扫码带走（api）都按这里的规则：
 * 只取一个空间的节点与路段；长度用路段自带的 lengthMeters（一张网里有一条没有米数就整张按像素，不报米数与用时）；
 * 速度与台阶惩罚取该空间的路网设置。测试向量 tools/package-build/test/vectors/route-v12.json 两端对拍。
 */
import type {
  PackageDeviceRoute,
  PackagePoi,
  PackageRouteNetwork,
  PackageRoutes,
  PackageSpaces,
} from '@zhijing/contract'
import {
  defaultMaxSnapPx,
  planRoute,
  type RouteEndpoint,
  type RouteGraph,
  type RouteOptions,
  type RoutePlan,
  routesFromOrigin,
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

export interface SlotRoutesResult {
  routes: PackageDeviceRoute[]
  /** B3-3：这台设备本地寻路的起点（设备层 routeOrigin） */
  origin: { x: number; y: number; anchorNodeId: string | null }
}

/**
 * v1.4 设备层预计算：从设备位到同一空间里每个点位的最短路线（与后台「路线检查」同一个函数 routesFromOrigin）。
 * 这个空间没有路网时返回 null（终端没有可画的路线）。只取路段自带的 lengthMeters，与终端本地寻路同一规则。
 * B3-3：设备位挪过后，图里它的入口若还停在老位置，按新坐标在内存里重挂（不入库），
 * 单点路线立即从新位置出发；routeOrigin 一并给终端本地寻路用。
 */
export function precomputeSlotRoutes(
  routes: PackageRoutes,
  spaces: PackageSpaces,
  pois: readonly Pick<PackagePoi, 'id' | 'spaceId' | 'x' | 'y'>[],
  slot: { slotId: string; spaceId: string; x: number; y: number },
): SlotRoutesResult | null {
  const { graph, network } = routeGraphOf(routes, slot.spaceId)
  if (!graph.edges.length) return null
  const space = spaces.spaces.find((s) => s.id === slot.spaceId)
  const r = routesFromOrigin(
    graph,
    { slotId: slot.slotId, x: slot.x, y: slot.y },
    pois.filter((p) => p.spaceId === slot.spaceId).map((p) => ({ poiId: p.id, x: p.x, y: p.y })),
    { edgeMeters: true },
    {
      ...(network
        ? {
            walkSpeed: network.walkSpeed,
            accessibleSpeed: network.accessibleSpeed,
            stairsPenalty: network.stairsPenalty,
          }
        : {}),
      maxSnapPx: defaultMaxSnapPx(space?.basemap.width ?? 0, space?.basemap.height ?? 0),
    },
  )
  return {
    routes: r.routes.map((x) => ({
      poiId: x.poiId,
      reachable: x.reachable,
      path: x.path,
      meters: x.meters,
      minutes: x.minutes,
      hasStairs: x.hasStairs,
    })),
    origin: { x: slot.x, y: slot.y, anchorNodeId: r.originNodeId },
  }
}
