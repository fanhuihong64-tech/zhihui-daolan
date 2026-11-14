import type { RouteEdge, RouteGraph, RouteNode } from '@zhijing/core'
import { describe, expect, it } from 'vitest'
import {
  computeFullRoutes,
  computeRoutes,
  type RoutePoint,
} from '../src/modules/space/route-incremental.js'

/**
 * 二期 2C ①2：增量 vs 全量对照。
 * 同一份路网、同一批点位与设备位，编辑后分别跑增量（复用上次结果）与全量，逐项断言相等。
 * 覆盖：单点挪动、单设备位挪动、多点批量挪动、单边改（移动内部节点）、加边、删边、
 * 断开再连上、连通分量分裂 / 合并、起点自身被改、点位移到另一条边、缓存过期退回全量。
 */

const opt = {
  scale: {},
  options: { maxSnapPx: 120 },
}

const node = (id: string, x: number, y: number, extra: Partial<RouteNode> = {}): RouteNode => ({
  id,
  x,
  y,
  ...extra,
})

const edge = (id: string, from: string, to: string): RouteEdge => ({
  id,
  from,
  to,
  kind: 'walkway',
  accessible: true,
  oneway: false,
  openHours: null,
})

/** 一条 7 个节点的直线（0…600），点位挨在两侧、设备位在线上方 */
const baseGraph = (): RouteGraph => ({
  nodes: [
    node('n1', 0, 0),
    node('n2', 100, 0),
    node('n3', 200, 0),
    node('n4', 300, 0),
    node('n5', 400, 0),
    node('n6', 500, 0),
    node('n7', 600, 0),
  ],
  edges: [1, 2, 3, 4, 5, 6].map((i) => edge(`e${i}`, `n${i}`, `n${i + 1}`)),
})

/** 两段分开的链（用于分裂 / 合并） */
const splitGraph = (): RouteGraph => ({
  nodes: [node('n1', 0, 0), node('n2', 100, 0), node('n3', 500, 0), node('n4', 600, 0)],
  edges: [edge('e1', 'n1', 'n2'), edge('e3', 'n3', 'n4')],
})

const pois = (): RoutePoint[] =>
  [100, 200, 300, 400, 500, 600].map((x, i) => ({ id: `p${i + 1}`, x, y: 10 }))

const slots = (): RoutePoint[] => [
  { id: 's1', x: 20, y: 0 },
  { id: 's2', x: 280, y: 0 },
  { id: 's3', x: 520, y: 0 },
  { id: 's4', x: 620, y: 0 },
]

interface State {
  graph: RouteGraph
  pois: RoutePoint[]
  slots: RoutePoint[]
}

/** 只比较对外可见的结果（顺序也一致） */
const normalize = (rows: ReturnType<typeof computeFullRoutes>['slots']) =>
  rows.map((row) => ({
    slotId: row.slotId,
    unit: row.unit,
    originOnNetwork: row.originOnNetwork,
    routes: row.routes.map((r) => ({
      poiId: r.poiId,
      reachable: r.reachable,
      reason: r.reason ?? null,
      path: r.path,
      meters: r.meters,
      minutes: r.minutes,
      lengthPx: r.lengthPx,
      hasStairs: r.hasStairs,
    })),
  }))

function check(edit: { before: State; after: State }, expectMode?: 'incremental' | 'full') {
  const first = computeFullRoutes({
    graph: edit.before.graph,
    networkVersion: 1,
    pois: edit.before.pois,
    slots: edit.before.slots,
    ...opt,
  })
  const incremental = computeRoutes({
    graph: edit.after.graph,
    before: edit.before.graph,
    networkVersion: 2,
    pois: edit.after.pois,
    slots: edit.after.slots,
    ...opt,
    previous: first.slots,
  })
  const full = computeFullRoutes({
    graph: edit.after.graph,
    networkVersion: 2,
    pois: edit.after.pois,
    slots: edit.after.slots,
    ...opt,
  })
  expect(normalize(incremental.slots)).toEqual(normalize(full.slots))
  if (expectMode) expect(incremental.mode).toBe(expectMode)
  return incremental
}

describe('路网增量重算与全量逐项一致', () => {
  it('没有变化：扫一遍，0 条受影响', () => {
    const state = { graph: baseGraph(), pois: pois(), slots: slots() }
    const r = check({ before: state, after: state }, 'incremental')
    expect(r.affectedPairs).toBe(0)
    expect(r.totalPairs).toBe(24)
  })

  it('单点挪动：只重算到这个点位与经过它挂接边的配对', () => {
    const before = { graph: baseGraph(), pois: pois(), slots: slots() }
    const moved = pois()
    moved[0] = { id: 'p1', x: 105, y: 40 }
    const r = check({ before, after: { ...before, pois: moved } }, 'incremental')
    expect(r.affectedPairs).toBeGreaterThan(slots().length)
    expect(r.affectedPairs).toBeLessThan(r.totalPairs)
  })

  it('设备位挪动（起点自身被改）：只重算这台设备', () => {
    const before = { graph: baseGraph(), pois: pois(), slots: slots() }
    const moved = slots()
    moved[0] = { id: 's1', x: 260, y: 0 }
    const r = check({ before, after: { ...before, slots: moved } }, 'incremental')
    expect(r.affectedPairs).toBe(pois().length)
  })

  it('多点批量挪动：每个被挪的点各自重算', () => {
    const before = { graph: baseGraph(), pois: pois(), slots: slots() }
    const moved = pois()
    moved[1] = { id: 'p2', x: 195, y: 60 }
    moved[3] = { id: 'p4', x: 405, y: 60 }
    const r = check({ before, after: { ...before, pois: moved } })
    expect(r.mode === 'incremental' || r.fallbackReason === 'affected_too_many').toBe(true)
    if (r.mode === 'incremental') expect(r.affectedPairs).toBeLessThan(r.totalPairs)
  })

  it('点位移到另一条边：旧边与新边的旁路路线都重算', () => {
    const before = { graph: baseGraph(), pois: pois(), slots: slots() }
    const moved = pois()
    moved[0] = { id: 'p1', x: 405, y: 40 }
    check({ before, after: { ...before, pois: moved } })
  })

  it('单边改：移动内部节点（连通网里影响面大，退回全量并说明原因）', () => {
    const before = { graph: baseGraph(), pois: pois(), slots: slots() }
    const after = baseGraph()
    after.nodes[1] = node('n2', 100, 60)
    const r = check({ before, after: { ...before, graph: after } })
    expect(r.mode).toBe('full')
    expect(r.fallbackReason).toBe('affected_too_many')
  })

  it('加边：两段链之间加一条连接（分量合并）', () => {
    const before = { graph: splitGraph(), pois: pois(), slots: slots() }
    const after = splitGraph()
    after.edges.push(edge('e4', 'n2', 'n3'))
    check({ before, after: { ...before, graph: after } })
  })

  it('删边：一条链断开（分量分裂）', () => {
    const before = { graph: baseGraph(), pois: pois(), slots: slots() }
    const after = baseGraph()
    after.edges = after.edges.filter((e) => e.id !== 'e3')
    check({ before, after: { ...before, graph: after } })
  })

  it('断开再连上：删掉再补回同一段，结果与全量一致', () => {
    const before = { graph: baseGraph(), pois: pois(), slots: slots() }
    const after = baseGraph()
    after.edges = after.edges.filter((e) => e.id !== 'e3')
    after.edges.push(edge('e3', 'n3', 'n4'))
    check({ before, after: { ...before, graph: after } })
  })

  it('末梢点位挪动（重挂后只改了通向它的短线）：仍然按它的挂接边重算', () => {
    // 点位已有信号节点（a1），挪动后 a1 的坐标与末梢边变；这是图变化里最小的一类
    const beforeG: RouteGraph = {
      nodes: [...baseGraph().nodes, node('a1', 100, 10, { poiId: 'p1' })],
      edges: [...baseGraph().edges, edge('ae1', 'a1', 'n2')],
    }
    const afterG: RouteGraph = {
      nodes: [...baseGraph().nodes, node('a1', 105, 10, { poiId: 'p1' })],
      edges: [...baseGraph().edges, edge('ae1', 'a1', 'n2')],
    }
    const moved = pois()
    moved[0] = { id: 'p1', x: 105, y: 10 }
    const r = check(
      {
        before: { graph: beforeG, pois: pois(), slots: slots() },
        after: { graph: afterG, pois: moved, slots: slots() },
      },
      'incremental',
    )
    expect(r.affectedPairs).toBeGreaterThan(0)
    expect(r.affectedPairs).toBeLessThan(r.totalPairs)
  })

  it('缓存与当前图对不上：退回全量并记原因', () => {
    const before = baseGraph()
    const first = computeFullRoutes({
      graph: before,
      networkVersion: 1,
      pois: pois(),
      slots: slots(),
      ...opt,
    })
    const after = baseGraph()
    after.edges = after.edges.filter((e) => e.id !== 'e6')
    const r = computeRoutes({
      graph: after,
      before,
      networkVersion: 2,
      pois: pois(),
      slots: slots(),
      ...opt,
      previous: first.slots.map((row) => ({ ...row, graphHash: 'stale' })),
    })
    expect(r.mode).toBe('full')
    expect(r.fallbackReason).toBe('cache_stale')
  })

  it('真实规模（50 点位 × 20 设备位）连通网：单点挪动增量 vs 全量耗时对照', () => {
    const nodes: RouteNode[] = []
    const edges: RouteEdge[] = []
    for (let i = 0; i < 100; i++) nodes.push(node(`b${i}`, i * 10, 0))
    for (let i = 0; i < 99; i++) edges.push(edge(`be${i}`, `b${i}`, `b${i + 1}`))
    const benchPois: RoutePoint[] = Array.from({ length: 50 }, (_, i) => ({
      id: `bp${i}`,
      x: i * 18 + 5,
      y: 8,
    }))
    const benchSlots: RoutePoint[] = Array.from({ length: 20 }, (_, i) => ({
      id: `bs${i}`,
      x: i * 45 + 3,
      y: 3,
    }))
    const before = { graph: { nodes, edges }, pois: benchPois, slots: benchSlots }
    const first = computeFullRoutes({
      graph: before.graph,
      networkVersion: 1,
      pois: before.pois,
      slots: before.slots,
      ...opt,
    })
    // 只挪一个点位（垂足在同一段路上移动 2 像素）
    const moved = benchPois.map((p, i) => (i === 0 ? { ...p, x: p.x + 2, y: 40 } : p))
    const after = { ...before, pois: moved }

    const fullStarted = performance.now()
    const full = computeFullRoutes({
      graph: after.graph,
      networkVersion: 2,
      pois: after.pois,
      slots: after.slots,
      ...opt,
    })
    const fullMs = performance.now() - fullStarted
    const incStarted = performance.now()
    const inc = computeRoutes({
      graph: after.graph,
      before: before.graph,
      networkVersion: 2,
      pois: after.pois,
      slots: after.slots,
      ...opt,
      previous: first.slots,
    })
    const incMs = performance.now() - incStarted
    // 仅供报告记录；不断言绝对耗时（机器负载会变），只断言结果与全量一致且确实是增量
    console.info(
      `[bench] 1000 对：全量 ${fullMs.toFixed(1)} ms，增量 ${incMs.toFixed(1)} ms，受影响 ${inc.affectedPairs}/${inc.totalPairs}`,
    )
    expect(inc.mode).toBe('incremental')
    expect(normalize(inc.slots)).toEqual(normalize(full.slots))
  }, 30_000)
})
