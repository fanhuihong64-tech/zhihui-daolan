import { describe, expect, it } from 'vitest'
import {
  type AttachTarget,
  anchorDrifts,
  attachToNearest,
  checkGraph,
  DEFAULT_EDGE_ATTRS,
  findPath,
  issueSeverity,
  pathOf,
  prepareOriginRouting,
  prepareRouting,
  type RouteEdge,
  type RouteGraph,
  reattachAnchor,
  reattachDrifted,
  routesFromOrigin,
  routesFromPrepared,
  singleSource,
} from '../src/index.js'

const ids = (prefix = 'n') => {
  let i = 0
  return () => `${prefix}${++i}`
}

const node = (id: string, x: number, y: number) => ({ id, x, y })
const edge = (id: string, from: string, to: string, patch: Partial<RouteEdge> = {}): RouteEdge => ({
  ...DEFAULT_EDGE_ATTRS,
  id,
  from,
  to,
  ...patch,
})

/** 一条直路 A(0,0) — B(100,0) */
const road: RouteGraph = {
  nodes: [node('A', 0, 0), node('B', 100, 0)],
  edges: [edge('AB', 'A', 'B')],
}

const slot = (id: string, x: number, y: number): AttachTarget => ({ id, kind: 'slot', x, y })

describe('重挂入口（B3-3 A）：自动短连线', () => {
  it('挪位后删掉旧入口与短线、把垂足愈合回一整段，再按新位置挂', () => {
    const first = attachToNearest(road, [slot('s1', 50, 20)], 60, ids('v'))
    expect(first.attached).toHaveLength(1)
    const entry = first.graph.nodes.find((n) => n.slotId === 's1')
    expect(entry).toMatchObject({ x: 50, y: 20 })
    expect(first.graph.nodes).toHaveLength(4) // A、B、垂足、入口
    expect(first.graph.edges).toHaveLength(3)

    const r = reattachAnchor(first.graph, slot('s1', 50, -30), {
      maxDistancePx: 60,
      newId: ids('w'),
    })
    expect(r.skipped).toBe(false)
    expect(r.manual).toBe(false)
    expect(r.changed).toBe(true)
    expect(r.previousNodeId).toBe(entry?.id)
    // 旧入口与旧垂足都不在了：A、B、新垂足、新入口
    const again = r.graph.nodes.find((n) => n.slotId === 's1')
    expect(again).toMatchObject({ x: 50, y: -30 })
    expect(r.graph.nodes.some((n) => n.id === entry?.id)).toBe(false)
    expect(r.graph.nodes).toHaveLength(4)
    expect(r.graph.edges).toHaveLength(3)
    // 贴地的两段仍是一条直路（愈合后中点不是路口）
    const foot = r.graph.nodes.find((n) => n.y === 0 && n.x === 50 && !n.slotId && !n.poiId)
    expect(foot).toBeTruthy()
  })

  it('没挪（距离 0）什么都不做', () => {
    const first = attachToNearest(road, [slot('s1', 50, 20)], 60, ids('v'))
    const r = reattachAnchor(first.graph, slot('s1', 50, 20), {
      maxDistancePx: 60,
      newId: ids('w'),
    })
    expect(r.changed).toBe(false)
    expect(r.graph).toBe(first.graph)
  })
})

describe('重挂入口（B3-3 A）：正好在路上', () => {
  it('拆边得到的度 2 入口：摘掉挂接后把两段愈合，不留残余节点', () => {
    const first = attachToNearest(road, [slot('s1', 50, 0)], 60, ids('v'))
    const entry = first.graph.nodes.find((n) => n.slotId === 's1')
    expect(entry).toMatchObject({ x: 50, y: 0 })
    expect(first.graph.nodes).toHaveLength(3) // A、B、入口（正好在路上的度 2 节点）
    expect(first.graph.edges).toHaveLength(2)

    const r = reattachAnchor(first.graph, slot('s1', 70, 0), {
      maxDistancePx: 60,
      newId: ids('w'),
    })
    expect(r.manual).toBe(false)
    const moved = r.graph.nodes.find((n) => n.slotId === 's1')
    expect(moved).toMatchObject({ x: 70, y: 0 })
    // 老位置不再有节点：A、B、新入口
    expect(r.graph.nodes).toHaveLength(3)
    expect(r.graph.nodes.some((n) => n.id === entry?.id)).toBe(false)
    expect(r.graph.edges).toHaveLength(2)
  })
})

describe('重挂入口（B3-3 A）：手工多段', () => {
  it('度 ≥ 3 的入口不动路，只把挂接搬到新入口并标记 manual', () => {
    const g: RouteGraph = {
      nodes: [node('A', 0, 0), node('B', 100, 0), node('C', 50, 100), node('J', 50, 0)],
      edges: [edge('AJ', 'A', 'J'), edge('JB', 'J', 'B'), edge('JC', 'J', 'C')],
    }
    const attached = attachToNearest(g, [slot('s1', 50, 0)], 60, ids('v'))
    const entry = attached.graph.nodes.find((n) => n.slotId === 's1')
    expect(entry?.id).toBe('J')

    const r = reattachAnchor(attached.graph, slot('s1', 50, 10), {
      maxDistancePx: 60,
      newId: ids('w'),
    })
    expect(r.manual).toBe(true)
    // 岔口原样保留，只是不再挂这个设备位
    expect(r.graph.nodes.find((n) => n.id === 'J')).toMatchObject({ x: 50, y: 0 })
    expect(r.graph.nodes.find((n) => n.id === 'J')?.slotId ?? null).toBeNull()
    expect(r.graph.edges.filter((e) => e.from === 'J' || e.to === 'J')).toHaveLength(3)
    expect(r.graph.nodes.find((n) => n.slotId === 's1')).toMatchObject({ x: 50, y: 10 })
  })
})

describe('挂接漂移（B3-3 A）：检查与批量重挂', () => {
  const withSlot = attachToNearest(
    road,
    [slot('s1', 50, 20), { id: 'p1', kind: 'poi', x: 50, y: 30 }],
    60,
    ids('v'),
  ).graph

  it('挪了设备位后检查报 slot_anchor_drift（error 级）', () => {
    const issues = checkGraph(withSlot, {
      slots: [{ id: 's1', x: 50, y: -30 }],
      nearPx: 6,
    })
    const drift = issues.find((i) => i.kind === 'slot_anchor_drift')
    expect(drift).toMatchObject({ slotId: 's1', distancePx: 50 })
    expect(drift && issueSeverity(drift)).toBe('error')
    expect(anchorDrifts(withSlot, [slot('s1', 50, -30)], 6)).toHaveLength(1)
  })

  it('批量重挂后 0 漂移，报告里能看出重挂了哪几个', () => {
    const r = reattachDrifted(
      withSlot,
      [slot('s1', 50, -30), { id: 'p1', kind: 'poi', x: 50, y: 45 }],
      { nearPx: 6, maxDistancePx: 60, newId: ids('x') },
    )
    expect(r.reattached.map((x) => x.id)).toEqual(['s1', 'p1'])
    expect(r.skipped).toHaveLength(0)
    const issues = checkGraph(r.graph, {
      slots: [{ id: 's1', x: 50, y: -30 }],
      pois: [{ id: 'p1', x: 50, y: 45 }],
      nearPx: 6,
    })
    expect(issues.filter((i) => i.kind.endsWith('_anchor_drift'))).toHaveLength(0)
  })

  it('离路太远：不删旧入口，报告 skipped', () => {
    const r = reattachDrifted(withSlot, [slot('s1', 900, 900)], {
      nearPx: 6,
      maxDistancePx: 60,
      newId: ids('x'),
    })
    expect(r.reattached).toHaveLength(0)
    expect(r.skipped).toHaveLength(1)
    expect(r.graph.edges).toHaveLength(withSlot.edges.length)
  })
})

describe('单源 Dijkstra 与 A* 对拍（B3-3 D）', () => {
  /** 固定种子的伪随机（测试可重复） */
  function rng(seed: number) {
    let s = seed >>> 0
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0
      return s / 0x1_0000_0000
    }
  }

  // 1000 组对拍在 2 核小机器、全仓测试并行时会明显变慢；单独给足超时，避免被全仓 15 秒默认值误杀
  it('1000 组随机起终点：长度一致、经过节点数一致', { timeout: 120_000 }, () => {
    const rand = rng(20261113)
    const n = 220
    const nodes = Array.from({ length: n }, (_, i) =>
      node(`n${i}`, Math.round(rand() * 2000), Math.round(rand() * 2000)),
    )
    const edges: RouteEdge[] = []
    const key = new Set<string>()
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) {
        const j = Math.floor(rand() * n)
        if (i === j) continue
        const kk = i < j ? `${i}:${j}` : `${j}:${i}`
        if (key.has(kk)) continue
        key.add(kk)
        edges.push(
          edge(`e${edges.length}`, `n${i}`, `n${j}`, {
            kind: rand() < 0.1 ? 'stairs' : 'walkway',
            accessible: true,
            oneway: rand() < 0.1,
          }),
        )
      }
    }
    const g: RouteGraph = { nodes, edges }
    const rg = prepareRouting(g, { metersPerPixel: 0.5 })
    for (let t = 0; t < 1000; t++) {
      const from = `n${Math.floor(rand() * n)}`
      const to = `n${Math.floor(rand() * n)}`
      if (from === to) continue
      const a = findPath(rg, from, to)
      const r = singleSource(rg, from, [to])
      const gi = rg.index.get(to) as number
      const si = rg.index.get(from) as number
      const d = r?.dist[gi] as number
      if (!a) {
        expect(Number.isFinite(d)).toBe(false)
        continue
      }
      expect(Number.isFinite(d)).toBe(true)
      expect(Math.abs(a.cost - d)).toBeLessThan(1e-9)
      const p = pathOf(rg, si, gi, d, r?.prevArc as Int32Array)
      expect(Math.abs(p.length - a.length)).toBeLessThan(1e-9)
    }
  })

  it('挂接缓存：同一张网多台设备的结果与逐台现算一致', () => {
    const g: RouteGraph = {
      nodes: [node('A', 0, 0), node('B', 100, 0), node('C', 100, 100), node('D', 0, 100)],
      edges: [
        edge('AB', 'A', 'B'),
        edge('BC', 'B', 'C'),
        edge('CD', 'C', 'D'),
        edge('DA', 'D', 'A'),
      ],
    }
    const targets = [
      { poiId: 'p1', x: 110, y: 50 },
      { poiId: 'p2', x: 50, y: 110 },
    ]
    const options = { maxSnapPx: 30 }
    const prepared = prepareOriginRouting(g, targets, { metersPerPixel: 1 }, options)
    for (const o of [
      { slotId: 's1', x: 20, y: 10 },
      { slotId: 's2', x: 90, y: 10 },
    ]) {
      const grouped = routesFromPrepared(prepared, o)
      const single = routesFromOrigin(g, o, targets, { metersPerPixel: 1 }, options)
      expect(grouped.routes).toEqual(single.routes)
    }
  })

  it('入口漂移时单点路线从设备新位置出发（不改入库的图）', () => {
    const attached = attachToNearest(road, [slot('s1', 50, 20)], 60, ids('v')).graph
    const before = JSON.stringify(attached)
    const prepared = prepareOriginRouting(
      attached,
      [{ poiId: 'p1', x: 90, y: 10 }],
      { metersPerPixel: 1 },
      { maxSnapPx: 60 },
    )
    const r = routesFromPrepared(prepared, { slotId: 's1', x: 50, y: -30 })
    // 路线起点在设备新位置（而不是旧的 50,20）
    expect(r.routes[0]?.path.slice(0, 2)).toEqual([50, -30])
    expect(r.originOnNetwork).toBe(true)
    // 传进来的图没被改：旧入口还在 (50,20)
    expect(JSON.stringify(attached)).toBe(before)
    const old = attached.nodes.find((n) => n.slotId === 's1')
    expect(old).toMatchObject({ x: 50, y: 20 })
  })
})
