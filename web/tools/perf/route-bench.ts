/**
 * 路网寻路压测（B3-3 D）：在本地真实造数上量「全部设备位 → 全部点位」的预计算耗时，
 * 不靠感觉、不塞假数据进库。数字进回报的改前 / 改后表。
 *
 * 造数：均匀网格图（nodePerSide × nodePerSide 个节点，横竖相邻相连），
 * 点位与设备位按固定种子随机撒在网格里；每台设备到全部点位跑一遍 routesFromOrigin。
 *
 * 用法（在 web/ 下）：
 *   pnpm --filter @zhijing/core build
 *   taskset -c 0 node tools/perf/route-bench.ts            # 900 / 4900 / 10000 节点
 *   taskset -c 0 node tools/perf/route-bench.ts 4900       # 只跑一档
 *
 * 口径：单核（taskset -c 0）、Node 26、生产构建的 @zhijing/core；每档跑 3 次取中位数，
 * 另外单列「点位挂接只算一次」（prepareOriginRouting）与「单台改位」的耗时。
 */
import {
  defaultMaxSnapPx,
  prepareOriginRouting,
  type RouteEdge,
  type RouteGraph,
  routesFromOrigin,
  routesFromPrepared,
} from '@zhijing/core'

interface BenchCase {
  nodes: number
  pois: number
  slots: number
}

interface CaseResult {
  nodes: number
  edges: number
  pois: number
  slots: number
  attachMs: number
  allSlotsMs: number
  perSlotMs: number
  singleSlotMs: number
  /** 缓存挂接这一轮前后堆增量（MB，粗量；不是采样峰值） */
  heapMb: number
}

/** 固定种子（可重复） */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x1_0000_0000
  }
}

function grid(side: number): RouteGraph {
  const nodes: RouteGraph['nodes'] = []
  const edges: RouteEdge[] = []
  const step = 40
  const id = (r: number, c: number) => `n${r}_${c}`
  for (let r = 0; r < side; r++)
    for (let c = 0; c < side; c++) nodes.push({ id: id(r, c), x: c * step, y: r * step })
  let k = 0
  const push = (a: string, b: string) => {
    edges.push({ id: `e${++k}`, from: a, to: b, kind: 'walkway', accessible: true, oneway: false })
  }
  for (let r = 0; r < side; r++)
    for (let c = 0; c < side; c++) {
      if (c + 1 < side) push(id(r, c), id(r, c + 1))
      if (r + 1 < side) push(id(r, c), id(r + 1, c))
    }
  return { nodes, edges }
}

function samplePoints(count: number, width: number, height: number, seed: number) {
  const rand = rng(seed)
  return Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    x: Math.round(rand() * width),
    y: Math.round(rand() * height),
  }))
}

function bench(c: BenchCase): CaseResult {
  const side = Math.round(Math.sqrt(c.nodes))
  const graph = grid(side)
  const width = (side - 1) * 40
  const height = (side - 1) * 40
  const pois = samplePoints(c.pois, width, height, 991)
  const slots = samplePoints(c.slots, width, height, 9917).map((s, i) => ({
    id: `s${i}`,
    x: s.x,
    y: s.y,
  }))
  const scale = { metersPerPixel: 0.3 }
  const options = { maxSnapPx: defaultMaxSnapPx(width, height) }
  const median = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b)
    return sorted[Math.floor(sorted.length / 2)] as number
  }
  const time = (fn: () => void) => {
    const runs: number[] = []
    for (let i = 0; i < 3; i++) {
      const started = performance.now()
      fn()
      runs.push(performance.now() - started)
    }
    return Math.round(median(runs) * 10) / 10
  }
  const targets = pois.map((p) => ({ poiId: p.id, x: p.x, y: p.y }))
  const attachMs = time(() => {
    prepareOriginRouting(graph, targets, scale, options)
  })
  const allSlotsMs = time(() => {
    for (const s of slots)
      routesFromOrigin(graph, { slotId: s.id, x: s.x, y: s.y }, targets, scale, options)
  })
  const prepared = prepareOriginRouting(graph, targets, scale, options)
  const heapBefore = process.memoryUsage().heapUsed
  const perSlotMs = time(() => {
    for (const s of slots) routesFromPrepared(prepared, { slotId: s.id, x: s.x, y: s.y })
  })
  const heapMb = Math.round((process.memoryUsage().heapUsed - heapBefore) / 1e5) / 10
  const one = slots[0] as { id: string; x: number; y: number }
  const singleSlotMs = time(() => {
    routesFromPrepared(prepared, { slotId: one.id, x: one.x, y: one.y })
  })
  return {
    nodes: graph.nodes.length,
    edges: graph.edges.length,
    pois: pois.length,
    slots: slots.length,
    attachMs,
    allSlotsMs,
    perSlotMs,
    singleSlotMs,
    heapMb,
  }
}

const cases: BenchCase[] = [
  { nodes: 900, pois: 50, slots: 10 },
  { nodes: 4900, pois: 200, slots: 20 },
  { nodes: 10_000, pois: 300, slots: 20 },
]
const only = process.argv[2] ? Number(process.argv[2]) : null
const rows = cases
  .filter((c) => only === null || c.nodes === only)
  .map((c) => {
    const r = bench(c)
    console.log(
      `${r.nodes} 节点 / ${r.edges} 段 / ${r.pois} 点位 / ${r.slots} 台：` +
        `挂接 ${r.attachMs}ms，逐台现算 ${r.allSlotsMs}ms，缓存挂接 ${r.perSlotMs}ms，单台 ${r.singleSlotMs}ms，堆增量 ${r.heapMb}MB`,
    )
    return r
  })
console.log(JSON.stringify({ at: new Date().toISOString(), rows }, null, 2))
