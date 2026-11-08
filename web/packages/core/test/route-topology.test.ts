import { describe, expect, it } from 'vitest'
import {
  addSegment,
  applyDiff,
  chainOf,
  componentEdgesOf,
  DEFAULT_EDGE_ATTRS,
  danglingEnds,
  diffGraph,
  diffSize,
  type RouteEdge,
  type RouteGraph,
  type RouteNode,
  removeNodeHealing,
  routesFromOrigin,
  selectInBox,
  topologize,
  UndoHistory,
} from '../src/index.js'

const ids = () => {
  let i = 0
  return () => `id${++i}`
}
const n = (id: string, x: number, y: number, extra: Partial<RouteNode> = {}): RouteNode => ({
  id,
  x,
  y,
  ...extra,
})
const e = (id: string, from: string, to: string, extra: Partial<RouteEdge> = {}): RouteEdge => ({
  ...DEFAULT_EDGE_ATTRS,
  id,
  from,
  to,
  ...extra,
})
const degree = (g: RouteGraph, id: string) =>
  g.edges.filter((x) => x.from === id || x.to === id).length

describe('topologize 自动成网', () => {
  it('两条交叉线（各自独立画的）在交点自动生成路口，四段都连到路口', () => {
    const g: RouteGraph = {
      nodes: [n('a', 0, 50), n('b', 100, 50), n('c', 50, 0), n('d', 50, 100)],
      edges: [e('h', 'a', 'b'), e('v', 'c', 'd')],
    }
    const { graph, report } = topologize(g, { tolerancePx: 3, newId: ids() })
    expect(report.crossings).toBe(1)
    expect(graph.edges).toHaveLength(4)
    const cross = graph.nodes.find((x) => !['a', 'b', 'c', 'd'].includes(x.id)) as RouteNode
    expect(cross).toMatchObject({ x: 50, y: 50 })
    expect(degree(graph, cross.id)).toBe(4)
    // 原路段 ID 保留在第一截上（增量保存只发改动）
    expect(graph.edges.map((x) => x.id)).toEqual(expect.arrayContaining(['h', 'v']))
  })

  it('端点落在另一条线上（T 形）自动打断那条线', () => {
    const g: RouteGraph = {
      nodes: [n('a', 0, 0), n('b', 100, 0), n('c', 40, 80), n('t', 40, 1.5)],
      edges: [e('main', 'a', 'b'), e('side', 'c', 't')],
    }
    const { graph, report } = topologize(g, { tolerancePx: 3, newId: ids() })
    expect(report.tJunctions).toBe(1)
    expect(degree(graph, 't')).toBe(3)
  })

  it('重合节点合并、重复路段去掉、两条反向单向合成双向', () => {
    const g: RouteGraph = {
      nodes: [n('a', 0, 0), n('b', 100, 0), n('b2', 101, 0.5)],
      edges: [
        e('1', 'a', 'b', { oneway: true }),
        e('2', 'b2', 'a', { oneway: true }),
        e('3', 'a', 'b'),
      ],
    }
    const { graph, report } = topologize(g, { tolerancePx: 3, newId: ids() })
    expect(report.mergedNodes).toBe(1)
    expect(graph.nodes).toHaveLength(2)
    expect(graph.edges).toHaveLength(1)
    expect(graph.edges[0]?.oneway).toBe(false)
  })

  it('挂了不同点位的两个近点不合并', () => {
    const g: RouteGraph = {
      nodes: [n('a', 0, 0, { poiId: 'p1' }), n('b', 1, 0, { poiId: 'p2' }), n('c', 50, 0)],
      edges: [e('1', 'a', 'c'), e('2', 'b', 'c')],
    }
    expect(topologize(g, { tolerancePx: 3, newId: ids() }).graph.nodes).toHaveLength(3)
  })

  it('共线的中间点并掉，拐弯与属性不同的保留', () => {
    const g: RouteGraph = {
      nodes: [n('a', 0, 0), n('m', 50, 0.2), n('b', 100, 0), n('c', 100, 60), n('d', 100, 120)],
      edges: [
        e('1', 'a', 'm'),
        e('2', 'm', 'b'),
        e('3', 'b', 'c'),
        e('4', 'c', 'd', { kind: 'stairs', accessible: false }),
      ],
    }
    const { graph, report } = topologize(g, { tolerancePx: 1, newId: ids() })
    expect(report.mergedCollinear).toBe(1)
    expect(graph.nodes.map((x) => x.id).sort()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('已经干净的网原样返回（同一个对象）', () => {
    const g: RouteGraph = {
      nodes: [n('a', 0, 0), n('b', 100, 0), n('c', 100, 100)],
      edges: [e('1', 'a', 'b'), e('2', 'b', 'c')],
    }
    const r = topologize(g, { tolerancePx: 3, newId: ids() })
    expect(diffSize(diffGraph(g, r.graph))).toBe(0)
  })
})

describe('选择与删除', () => {
  // a—b—c—d 一条路，c 处有支路 c—e
  const g: RouteGraph = {
    nodes: [
      n('a', 0, 0),
      n('b', 10, 0),
      n('c', 20, 0),
      n('d', 30, 0),
      n('e', 20, 10),
      n('x', 90, 90),
      n('y', 99, 90),
    ],
    edges: [
      e('ab', 'a', 'b'),
      e('bc', 'b', 'c'),
      e('cd', 'c', 'd'),
      e('ce', 'c', 'e'),
      e('xy', 'x', 'y'),
    ],
  }
  it('整条路到路口为止', () => {
    expect(chainOf(g, 'ab').sort()).toEqual(['ab', 'bc'])
    expect(chainOf(g, 'cd')).toEqual(['cd'])
  })
  it('相连的一整片', () => {
    expect(componentEdgesOf(g, 'ab').sort()).toEqual(['ab', 'bc', 'cd', 'ce'])
  })
  it('框选：两端都在框里的路段', () => {
    expect(selectInBox(g, { x0: -1, y0: -1, x1: 21, y1: 1 }).edgeIds.sort()).toEqual(['ab', 'bc'])
  })
  it('删中间点：两段接成一段，路不断', () => {
    const r = removeNodeHealing(g, 'b')
    expect(r.nodes.some((x) => x.id === 'b')).toBe(false)
    expect(r.edges.find((x) => x.id === 'ab')).toMatchObject({ from: 'a', to: 'c' })
  })
  it('删路口：连同它的路段一起删', () => {
    const r = removeNodeHealing(g, 'c')
    expect(r.edges.map((x) => x.id).sort()).toEqual(['ab', 'xy'])
  })
  it('悬空端点：离别的路很近却没连上', () => {
    const near: RouteGraph = {
      nodes: [n('a', 0, 0), n('b', 100, 0), n('c', 50, 60), n('d', 50, 3)],
      edges: [e('1', 'a', 'b'), e('2', 'c', 'd')],
    }
    expect(danglingEnds(near, 6)).toEqual(['d'])
  })
})

describe('增量保存的差', () => {
  it('只发改动，应用后与目标一致', () => {
    const before: RouteGraph = {
      nodes: [n('a', 0, 0), n('b', 10, 0), n('c', 20, 0)],
      edges: [e('1', 'a', 'b'), e('2', 'b', 'c')],
    }
    const after: RouteGraph = {
      nodes: [n('a', 0, 0), n('b', 10, 5), n('d', 30, 0)],
      edges: [e('1', 'a', 'b'), e('3', 'b', 'd', { kind: 'stairs', accessible: false })],
    }
    const d = diffGraph(before, after)
    expect(d.upsertNodes.map((x) => x.id).sort()).toEqual(['b', 'd'])
    expect(d.upsertEdges.map((x) => x.id)).toEqual(['3'])
    expect(d.deleteNodeIds).toEqual(['c'])
    expect(d.deleteEdgeIds).toEqual(['2'])
    const applied = applyDiff(before, d)
    expect(diffSize(diffGraph(applied, after))).toBe(0)
  })
})

describe('撤销栈', () => {
  it('撤销重做往返，新操作清空重做', () => {
    const h = new UndoHistory<number>()
    h.push('加点', 0)
    h.push('移点', 1)
    expect(h.undo(2)).toEqual({ label: '移点', state: 1 })
    expect(h.redo(1)).toEqual({ label: '移点', state: 2 })
    h.undo(2)
    h.push('删点', 1)
    expect(h.canRedo).toBe(false)
  })
  it('至少保留 100 步（默认 200，超出丢最早的）', () => {
    const h = new UndoHistory<number>()
    for (let i = 0; i < 250; i++) h.push(`第${i}步`, i)
    expect(h.size).toBe(200)
    let last: number | null = null
    for (let i = 0; i < 200; i++) last = h.undo(-1)?.state ?? null
    expect(last).toBe(50)
    expect(h.undo(-1)).toBeNull()
  })
})

describe('画两条交叉线 → 撤销 → 重做（编辑器同一套函数）', () => {
  it('第二条线画过第一条时交点成路口，撤销回到一条线', () => {
    const id = ids()
    const h = new UndoHistory<RouteGraph>()
    let g: RouteGraph = {
      nodes: [n('a', 0, 50), n('b', 100, 50), n('c', 50, 0)],
      edges: [e('h', 'a', 'b')],
    }
    h.push('画路', g)
    g = addSegment(g, 'c', { x: 50, y: 100 }, DEFAULT_EDGE_ATTRS, id).graph
    expect(g.edges).toHaveLength(4)
    const back = h.undo(g)?.state as RouteGraph
    expect(back.edges).toHaveLength(1)
    expect((h.redo(back) as { state: RouteGraph }).state.edges).toHaveLength(4)
  })
})

describe('设备位到全部点位（A* + 垂足吸附）', () => {
  // 一条 L 形路：(0,0)→(100,0)→(100,100)，每像素 0.5 米
  const g: RouteGraph = {
    nodes: [n('a', 0, 0), n('b', 100, 0), n('c', 100, 100), n('i1', 300, 300), n('i2', 320, 300)],
    edges: [e('1', 'a', 'b'), e('2', 'b', 'c'), e('iso', 'i1', 'i2')],
  }
  it('起点与点位都没挂接：按垂足接上，算出米数与分钟', () => {
    const r = routesFromOrigin(
      g,
      { slotId: 's', x: 20, y: 10 },
      [
        { poiId: 'p1', x: 110, y: 80 },
        { poiId: 'far', x: 900, y: 900 },
        { poiId: 'island', x: 310, y: 305 },
      ],
      { metersPerPixel: 0.5 },
      { maxSnapPx: 60 },
    )
    expect(r.originOnNetwork).toBe(true)
    const p1 = r.routes[0]
    // 10（接路）+ 80 + 80（沿路）+ 10（下路）= 180 像素 = 90 米
    expect(p1?.reachable).toBe(true)
    expect(p1?.meters).toBeCloseTo(90, 1)
    expect(p1?.minutes).toBe(2)
    expect(p1?.path.slice(0, 2)).toEqual([20, 10])
    expect(p1?.path.slice(-2)).toEqual([110, 80])
    expect(r.routes[1]).toMatchObject({ reachable: false, reason: 'target_off_network' })
    expect(r.routes[2]).toMatchObject({ reachable: false, reason: 'no_path' })
  })
  it('没有尺度：只给像素长度', () => {
    const r = routesFromOrigin(
      g,
      { slotId: 's', x: 0, y: 0 },
      [{ poiId: 'p', x: 100, y: 100 }],
      {},
      { maxSnapPx: 10 },
    )
    expect(r.unit).toBe('px')
    expect(r.routes[0]).toMatchObject({
      reachable: true,
      meters: null,
      minutes: null,
      lengthPx: 200,
    })
  })
  it('内容包路段自带米数：拆边与接路按每像素米数分摊（不照抄整段）', () => {
    const withM: RouteGraph = {
      nodes: g.nodes,
      edges: g.edges.map((x) => ({ ...x, lengthM: (x.id === 'iso' ? 20 : 100) * 0.5 })),
    }
    const r = routesFromOrigin(
      withM,
      { slotId: 's', x: 20, y: 10 },
      [{ poiId: 'p1', x: 110, y: 80 }],
      { edgeMeters: true },
      { maxSnapPx: 60 },
    )
    expect(r.unit).toBe('m')
    expect(r.routes[0]?.meters).toBeCloseTo(90, 1)
  })
})
