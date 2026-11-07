import { describe, expect, it } from 'vitest'
import {
  addSegment,
  attachToNearest,
  checkGraph,
  components,
  cornersToGeoref,
  DEFAULT_EDGE_ATTRS,
  edgeLengthMeters,
  findPath,
  indexNodes,
  isOpenAt,
  orderStops,
  planRoute,
  prepareRouting,
  type RouteEdge,
  type RouteGraph,
  removeEdges,
  segmentIntersection,
  snapToGraph,
  splitEdge,
} from '../src/index.js'

/** 测试用的确定 ID：n1、n2…… */
function ids(prefix = 'n') {
  let i = 0
  return () => `${prefix}${++i}`
}

const edge = (id: string, from: string, to: string, patch: Partial<RouteEdge> = {}): RouteEdge => ({
  ...DEFAULT_EDGE_ATTRS,
  id,
  from,
  to,
  ...patch,
})

/**
 * 测试向量（Kotlin 移植照抄）：一个「日」字形路网，每像素 1 米。
 *   A(0,0) ── B(100,0) ── C(200,0)
 *   │          │台阶        │
 *   D(0,100) ─ E(100,100) ─ F(200,100)
 * B–E 是台阶；直走 A→E 经 B 最近（200），但台阶惩罚后改走 D（200，同长不罚）。
 */
const grid: RouteGraph = {
  nodes: [
    { id: 'A', x: 0, y: 0 },
    { id: 'B', x: 100, y: 0 },
    { id: 'C', x: 200, y: 0 },
    { id: 'D', x: 0, y: 100 },
    { id: 'E', x: 100, y: 100 },
    { id: 'F', x: 200, y: 100, poiId: 'poi-f' },
  ],
  edges: [
    edge('AB', 'A', 'B'),
    edge('BC', 'B', 'C'),
    edge('AD', 'A', 'D'),
    edge('BE', 'B', 'E', { kind: 'stairs', accessible: false }),
    edge('CF', 'C', 'F'),
    edge('DE', 'D', 'E'),
    edge('EF', 'E', 'F'),
  ],
}
const meter = { metersPerPixel: 1 }

describe('几何与吸附', () => {
  it('线段内部交点，端点相接不算', () => {
    expect(
      segmentIntersection({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })
        ?.point,
    ).toEqual({ x: 5, y: 5 })
    expect(
      segmentIntersection({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }),
    ).toBeNull()
  })

  it('节点优先，其次线段；线段垂足靠近端点时按节点算', () => {
    expect(snapToGraph(grid, { x: 3, y: 4 }, { node: 6, edge: 4 })).toMatchObject({
      kind: 'node',
      nodeId: 'A',
    })
    expect(snapToGraph(grid, { x: 50, y: 3 }, { node: 6, edge: 4 })).toMatchObject({
      kind: 'edge',
      edgeId: 'AB',
      point: { x: 50, y: 0 },
    })
    expect(snapToGraph(grid, { x: 50, y: 30 }, { node: 6, edge: 4 })).toBeNull()
  })

  it('拆边保留属性与方向', () => {
    const g: RouteGraph = {
      nodes: [
        { id: 'a', x: 0, y: 0 },
        { id: 'b', x: 10, y: 0 },
      ],
      edges: [edge('e', 'a', 'b', { oneway: true, kind: 'ramp' })],
    }
    const r = splitEdge(g, 'e', { x: 4, y: 0 }, ids('s'))
    expect(r.graph.edges).toEqual([
      edge('e', 'a', 's1', { oneway: true, kind: 'ramp' }),
      edge('s2', 's1', 'b', { oneway: true, kind: 'ramp' }),
    ])
  })

  it('画路：吸附到线上拆边，与已有路交叉自动打断', () => {
    const id = ids('x')
    // 一条横路
    let g: RouteGraph = { nodes: [{ id: 'p', x: 0, y: 50 }], edges: [] }
    g = addSegment(g, 'p', { x: 200, y: 50 }, DEFAULT_EDGE_ATTRS, id).graph
    // 竖着画一条穿过它
    g = { ...g, nodes: [...g.nodes, { id: 'q', x: 100, y: 0 }] }
    const r = addSegment(g, 'q', { x: 100, y: 100 }, DEFAULT_EDGE_ATTRS, id)
    expect(r.edgeIds).toHaveLength(2)
    expect(r.graph.edges).toHaveLength(4)
    const cross = r.graph.nodes.find((n) => n.x === 100 && n.y === 50)
    expect(cross).toBeDefined()
    const deg = r.graph.edges.filter((e) => e.from === cross?.id || e.to === cross?.id).length
    expect(deg).toBe(4)
    expect(components(r.graph)).toHaveLength(1)
  })

  it('删边后清理孤点，但保留挂接点位的节点', () => {
    const g = removeEdges(grid, new Set(['CF', 'EF']))
    expect(g.nodes.map((n) => n.id)).toContain('F')
    const g2 = removeEdges(grid, new Set(['BC', 'CF']))
    expect(g2.nodes.map((n) => n.id)).not.toContain('C')
  })
})

describe('长度按配准算米', () => {
  it('韶山底图两角配准：3840 像素宽约 4.9 公里', () => {
    const fit = cornersToGeoref(
      3840,
      2160,
      { lng: 112.4753288152862, lat: 27.93136646459421 },
      { lng: 112.52542726299204, lat: 27.87129408408453 },
    )
    const g: RouteGraph = {
      nodes: [
        { id: 'a', x: 0, y: 0 },
        { id: 'b', x: 3840, y: 0 },
      ],
      edges: [edge('e', 'a', 'b')],
    }
    const m = edgeLengthMeters(g.edges[0] as RouteEdge, indexNodes(g), {
      georef: fit.transform,
    }) as number
    expect(m).toBeGreaterThan(4800)
    expect(m).toBeLessThan(5000)
    expect(edgeLengthMeters(g.edges[0] as RouteEdge, indexNodes(g), {})).toBeNull()
  })
})

describe('寻路（A*）', () => {
  it('普通模式绕开台阶（惩罚 3 倍），关掉惩罚走最短', () => {
    const p = findPath(prepareRouting(grid, meter), 'A', 'E')
    expect(p?.nodeIds).toEqual(['A', 'D', 'E'])
    expect(p?.length).toBe(200)
    // B→E：直接下台阶 100×3=300，绕 C、F 是 300：同代价时任取其一，长度不同
    const viaStairs = findPath(prepareRouting(grid, meter, { stairsPenalty: 1 }), 'B', 'E')
    expect(viaStairs?.edgeIds).toEqual(['BE'])
    expect(viaStairs?.hasStairs).toBe(true)
  })

  it('无障碍模式禁止台阶', () => {
    const p = findPath(
      prepareRouting(grid, meter, { accessible: true, stairsPenalty: 1 }),
      'B',
      'E',
    )
    expect(p?.edgeIds).not.toContain('BE')
    expect(p?.length).toBe(300)
  })

  it('单向边只能顺着走', () => {
    const g: RouteGraph = {
      nodes: grid.nodes,
      edges: grid.edges.map((e) => (e.id === 'AB' ? { ...e, oneway: true } : e)),
    }
    const rg = prepareRouting(g, meter)
    expect(findPath(rg, 'A', 'B')?.edgeIds).toEqual(['AB'])
    expect(findPath(rg, 'B', 'A')?.edgeIds).not.toEqual(['AB'])
  })

  it('通行时段外的边不走，跨午夜也对', () => {
    expect(isOpenAt({ from: '22:00', to: '06:00' }, '23:30')).toBe(true)
    expect(isOpenAt({ from: '22:00', to: '06:00' }, '12:00')).toBe(false)
    const g: RouteGraph = {
      nodes: grid.nodes,
      edges: grid.edges.map((e) =>
        e.id === 'AD' ? { ...e, openHours: { from: '08:00', to: '18:00' } } : e,
      ),
    }
    expect(findPath(prepareRouting(g, meter, { at: '20:00' }), 'A', 'D')?.length).toBe(300)
  })

  it('不连通返回 null', () => {
    const g: RouteGraph = { nodes: [...grid.nodes, { id: 'Z', x: 999, y: 999 }], edges: grid.edges }
    expect(findPath(prepareRouting(g, meter), 'A', 'Z')).toBeNull()
  })
})

describe('多目的地顺游', () => {
  it('≤ 8 个用动态规划，结果与穷举一致', () => {
    // 一条直线上的点：0 号起点在 0，目的地乱序给出
    const xs = [0, 50, 10, 40, 20, 30, 70, 60]
    const cost = xs.map((a) => xs.map((b) => Math.abs(a - b)))
    const order = orderStops(cost)
    expect(order.map((i) => xs[i])).toEqual([10, 20, 30, 40, 50, 60, 70])
  })

  it('超过 8 个用最近邻 + 2-opt，得到合理顺序', () => {
    const xs = [0, 90, 10, 80, 20, 70, 30, 60, 40, 50, 100]
    const cost = xs.map((a) => xs.map((b) => Math.abs(a - b)))
    const order = orderStops(cost)
    expect(order.map((i) => xs[i])).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100])
  })

  it('planRoute：设备位出发、两站顺游，给出距离与步行时间', () => {
    const g: RouteGraph = {
      nodes: grid.nodes.map((n) =>
        n.id === 'A' ? { ...n, slotId: 'slot-1' } : n.id === 'C' ? { ...n, poiId: 'poi-c' } : n,
      ),
      edges: grid.edges,
    }
    const plan = planRoute(
      g,
      { slotId: 'slot-1' },
      [{ poiId: 'poi-f' }, { poiId: 'poi-c' }],
      meter,
      { optimizeOrder: true },
    )
    expect(plan.reachable).toBe(true)
    if (!plan.reachable) return
    expect(plan.order).toEqual([1, 0]) // 先 C 后 F
    expect(plan.meters).toBe(300)
    expect(plan.seconds).toBeCloseTo(300 / 1.1)
    const slow = planRoute(g, { slotId: 'slot-1' }, [{ poiId: 'poi-f' }], meter, {
      accessible: true,
    })
    expect(slow.reachable && slow.seconds).toBeCloseTo(300 / 0.8)
  })

  it('不可达时说明原因', () => {
    expect(planRoute(grid, { slotId: 'none' }, [{ poiId: 'poi-f' }], meter)).toMatchObject({
      reachable: false,
      reason: 'start_not_on_network',
    })
    expect(planRoute(grid, { nodeId: 'A' }, [{ poiId: 'nope' }], meter)).toMatchObject({
      reachable: false,
      reason: 'stop_not_on_network',
      stop: 0,
    })
    const cut: RouteGraph = {
      nodes: grid.nodes,
      edges: grid.edges.filter((e) => e.id !== 'AB' && e.id !== 'AD'),
    }
    expect(planRoute(cut, { nodeId: 'A' }, [{ poiId: 'poi-f' }], meter)).toMatchObject({
      reachable: false,
      reason: 'no_path',
    })
  })
})

describe('挂接与检查', () => {
  it('点位挂到最近的路：放入口节点 + 步道连到垂足（拆边）', () => {
    const r = attachToNearest(
      { nodes: grid.nodes, edges: grid.edges },
      [
        { id: 'poi-x', kind: 'poi', x: 50, y: -20 },
        { id: 'far', kind: 'poi', x: 50, y: -500 },
      ],
      60,
      ids('t'),
    )
    expect(r.attached).toEqual([{ id: 'poi-x', kind: 'poi', distancePx: 20 }])
    // 离刚挂上的入口步道最近：500 − 20
    expect(r.skipped).toEqual([{ id: 'far', kind: 'poi', distancePx: 480 }])
    const entry = r.graph.nodes.find((n) => n.poiId === 'poi-x')
    expect(entry).toMatchObject({ x: 50, y: -20 })
    const p = findPath(prepareRouting(r.graph, meter), 'A', entry?.id as string)
    expect(p?.length).toBe(70)
  })

  it('列出孤岛、没挂接 / 不可达的点位与设备位、近乎重合的节点、断头路', () => {
    const g: RouteGraph = {
      nodes: [
        ...grid.nodes,
        { id: 'I1', x: 500, y: 500, poiId: 'poi-island' },
        { id: 'I2', x: 600, y: 500 },
        { id: 'N', x: 202, y: 1 },
        { id: 'T', x: 300, y: 0 },
      ],
      edges: [...grid.edges, edge('I', 'I1', 'I2'), edge('CT', 'C', 'T')],
    }
    const issues = checkGraph(g, {
      pois: [
        { id: 'poi-f', x: 200, y: 100 },
        { id: 'poi-island', x: 500, y: 500 },
        { id: 'poi-none', x: 10, y: 10 },
      ],
      slots: [{ id: 'slot-1', x: 0, y: 0 }],
      nearPx: 6,
    })
    const kinds = issues.map((i) => i.kind).sort()
    expect(kinds).toEqual(
      [
        'dead_end', // T
        'dead_end', // I2
        'isolated',
        'near_nodes', // C 与 N
        'unattached_poi',
        'unattached_slot',
        'unreachable_poi',
      ].sort(),
    )
    expect(issues.find((i) => i.kind === 'near_nodes')).toMatchObject({ nodeIds: ['C', 'N'] })
  })
})
