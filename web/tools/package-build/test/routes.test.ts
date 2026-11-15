/**
 * 内容包 v1.2 路网：测试向量 vectors/route-v12.json（与 android/core/src/test/resources/route-v12.json 同一份字节，
 * Kotlin 侧 RouteGraphTest 读那份）。Node 端走 @zhijing/pack 的 routeGraphOf / planPackageRoute → @zhijing/core。
 */
import { readFileSync } from 'node:fs'
import { type PackageRoutes, packageRoutesSchema } from '@zhijing/contract'
import {
  findPath,
  formatWalkMinutes,
  isOpenAt,
  orderStops,
  prepareRouting,
  type RouteEndpoint,
} from '@zhijing/core'
import { planPackageRoute, routeGraphOf } from '@zhijing/pack'
import { describe, expect, it } from 'vitest'

interface PathCase {
  graph: string
  from: string
  to: string
  options: { accessible?: boolean; stairsPenalty?: number; at?: string }
  expect: {
    nodeIds?: string[]
    edgeIds?: string[]
    avoidEdge?: string
    length: number
    hasStairs?: boolean
  } | null
}
interface PlanCase {
  graph: string
  from: RouteEndpoint
  stops: RouteEndpoint[]
  options: { accessible?: boolean; optimizeOrder?: boolean }
  expect: Record<string, unknown>
}
const vec = JSON.parse(
  readFileSync(new URL('./vectors/route-v12.json', import.meta.url), 'utf8'),
) as {
  graphs: Record<string, PackageRoutes>
  paths: PathCase[]
  openAt: Array<{ from: string; to: string; at: string; open: boolean }>
  plans: PlanCase[]
  orderStops: Array<{ xs: number[]; expect: number[] }>
  walkMinutes: Array<[number, number]>
}
const graph = (name: string) => packageRoutesSchema.parse(vec.graphs[name])

describe('路网测试向量（v1.2，Node ↔ Kotlin 对拍）', () => {
  it('向量里的每张路网都符合 routes.json 契约，Android 那份字节相同', () => {
    for (const name of Object.keys(vec.graphs)) graph(name)
    const android = readFileSync(
      new URL('../../../../android/core/src/test/resources/route-v12.json', import.meta.url),
    )
    expect(android.equals(readFileSync(new URL('./vectors/route-v12.json', import.meta.url)))).toBe(
      true,
    )
  })

  it.each(vec.paths)('A*：$graph $from → $to $options', (c) => {
    const { graph: g, network } = routeGraphOf(graph(c.graph), 's1')
    const rg = prepareRouting(
      g,
      { edgeMeters: true },
      { stairsPenalty: network?.stairsPenalty, ...c.options },
    )
    const p = findPath(rg, c.from, c.to)
    if (c.expect === null) {
      expect(p).toBeNull()
      return
    }
    expect(p).not.toBeNull()
    expect(p?.length).toBeCloseTo(c.expect.length, 6)
    if (c.expect.nodeIds) expect(p?.nodeIds).toEqual(c.expect.nodeIds)
    if (c.expect.edgeIds) expect(p?.edgeIds).toEqual(c.expect.edgeIds)
    if (c.expect.avoidEdge) expect(p?.edgeIds).not.toContain(c.expect.avoidEdge)
    if (c.expect.hasStairs !== undefined) expect(p?.hasStairs).toBe(c.expect.hasStairs)
  })

  it('通行时段（跨午夜）', () => {
    for (const c of vec.openAt) expect(isOpenAt({ from: c.from, to: c.to }, c.at)).toBe(c.open)
  })

  it.each(vec.plans)('planRoute：$graph $from → $stops $options', (c) => {
    const plan = planPackageRoute(graph(c.graph), 's1', c.from, c.stops, c.options)
    const e = c.expect
    expect(plan.reachable).toBe(e.reachable)
    if (!plan.reachable) {
      expect(plan.reason).toBe(e.reason)
      expect(plan.stop).toBe(e.stop)
      return
    }
    expect(plan.order).toEqual(e.order)
    expect(plan.lengthPx).toBeCloseTo(e.lengthPx as number, 6)
    expect(plan.hasStairs).toBe(e.hasStairs)
    if (e.meters === null) expect(plan.meters).toBeNull()
    else expect(plan.meters).toBeCloseTo(e.meters as number, 6)
    if (e.seconds === null) expect(plan.seconds).toBeNull()
    else expect(plan.seconds).toBeCloseTo(e.seconds as number, 6)
  })

  it('顺游顺序：≤ 8 精确，更多最近邻 + 2-opt', () => {
    for (const c of vec.orderStops) {
      const cost = c.xs.map((a) => c.xs.map((b) => Math.abs(a - b)))
      expect(orderStops(cost).map((i) => c.xs[i])).toEqual(c.expect)
    }
  })

  it('步行分钟：向上取整，不足 1 分钟按 1 分钟', () => {
    for (const [s, m] of vec.walkMinutes) expect(formatWalkMinutes(s)).toBe(m)
  })
})
