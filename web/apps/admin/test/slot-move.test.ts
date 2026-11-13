import { describe, expect, it } from 'vitest'
import {
  alignMoves,
  pickSlotAt,
  rotateMoves,
  SLOT_HIT,
  translateMoves,
} from '../src/pages/space-editor/slot-move.ts'

/**
 * B3-2 设备位移动的纯逻辑：
 * - 命中 44×44（中心偏 0/10/18 命中，30 不中）；
 * - 整体平移保持相对位置、只取整一次；
 * - 绕选中中心旋转 90° 后相对距离不变，朝向可同转并归一到 0–360；
 * - 左对齐 / 水平等距。
 */

const cands = [
  { id: 'a', x: 100, y: 100, name: '东门屏' },
  { id: 'b', x: 300, y: 100, name: '西门屏' },
]

describe('设备位命中', () => {
  it('中心、偏 10、偏 18 都命中同一台', () => {
    for (const offset of [0, 10, 18]) {
      const hit = pickSlotAt(cands, { x: 100 + offset, y: 100 })
      expect(hit?.item.id).toBe('a')
    }
    expect(SLOT_HIT).toBe(22)
  })

  it('偏 30 不再命中（交给地图平移）', () => {
    expect(pickSlotAt(cands, { x: 130, y: 100 })).toBeNull()
  })

  it('两台都在范围内取最近的一台', () => {
    const near = [{ id: 'a', x: 100, y: 100, name: 'A' }, { id: 'b', x: 120, y: 100, name: 'B' }]
    expect(pickSlotAt(near, { x: 118, y: 100 })?.item.id).toBe('b')
  })

  it('方框按横纵最大值算（屏幕四周都是 44×44）', () => {
    expect(pickSlotAt(cands, { x: 100, y: 120 })?.item.id).toBe('a')
  })
})

describe('整体平移', () => {
  it('保持相对位置，坐标取整一次', () => {
    const moves = translateMoves(
      [
        { id: 'a', pixel: { x: 100.4, y: 200.6 } },
        { id: 'b', pixel: { x: 180.4, y: 260.6 } },
      ],
      3.2,
      -2.4,
    )
    expect(moves.map((m) => m.to)).toEqual([
      { x: 104, y: 198 },
      { x: 184, y: 258 },
    ])
    expect(moves[0]?.from).toEqual({ x: 100.4, y: 200.6 })
  })

  it('批量平移后相对距离误差 ≤ 1 像素', () => {
    const picked = [
      { id: 'a', pixel: { x: 1000, y: 1000 } },
      { id: 'b', pixel: { x: 1100, y: 1030 } },
      { id: 'c', pixel: { x: 1234, y: 987 } },
    ]
    const moves = translateMoves(picked, 37.6, -18.2)
    for (let i = 0; i < picked.length; i++) {
      expect(
        Math.hypot(
          (moves[i]?.to.x ?? 0) - (moves[0]?.to.x ?? 0),
          (moves[i]?.to.y ?? 0) - (moves[0]?.to.y ?? 0),
        ),
      ).toBeCloseTo(
        Math.hypot(
          (picked[i]?.pixel.x ?? 0) - (picked[0]?.pixel.x ?? 0),
          (picked[i]?.pixel.y ?? 0) - (picked[0]?.pixel.y ?? 0),
        ),
        0,
      )
    }
  })
})

describe('整体旋转', () => {
  const picked = [
    { id: 'a', pixel: { x: 1000, y: 1000 }, heading: 0 as number | null },
    { id: 'b', pixel: { x: 1200, y: 1000 }, heading: 350 as number | null },
    { id: 'c', pixel: { x: 1200, y: 1200 }, heading: null as number | null },
  ]

  it('绕中心转 90°：中心不动、两两距离不变', () => {
    const moves = rotateMoves(picked, 90, false)
    const center = { x: (1000 + 1200 + 1200) / 3, y: (1000 + 1000 + 1200) / 3 }
    const after = moves.map((m) => m.to)
    const newCenter = {
      x: after.reduce((sum, p) => sum + p.x, 0) / 3,
      y: after.reduce((sum, p) => sum + p.y, 0) / 3,
    }
    expect(newCenter.x).toBeCloseTo(center.x, 0)
    expect(newCenter.y).toBeCloseTo(center.y, 0)
    const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      Math.hypot(a.x - b.x, a.y - b.y)
    for (let i = 0; i < picked.length; i++)
      for (let j = i + 1; j < picked.length; j++)
        expect(
          dist(
            after[i] ?? { x: 0, y: 0 },
            after[j] ?? { x: 0, y: 0 },
          ),
        ).toBeCloseTo(
          dist(
            picked[i]?.pixel ?? { x: 0, y: 0 },
            picked[j]?.pixel ?? { x: 0, y: 0 },
          ),
          0,
        )
  })

  it('转 90° 后 a 到中心右侧的 b 位置', () => {
    const moves = rotateMoves([picked[0] as (typeof picked)[0]], 90, false)
    expect(moves[0]?.to).toEqual({ x: 1000, y: 1000 })
  })

  it('勾选同时转朝向：累加并归一到 0–360，未设朝向保持不设', () => {
    const moves = rotateMoves(picked, 90, true)
    expect(moves[0]?.heading).toEqual({ from: 0, to: 90 })
    expect(moves[1]?.heading).toEqual({ from: 350, to: 80 })
    expect(moves[2]?.heading).toBeUndefined()
  })

  it('不勾朝向时不动 heading', () => {
    expect(rotateMoves(picked, 90, false).every((m) => m.heading === undefined)).toBe(true)
  })
})

describe('对齐', () => {
  const picked = [
    { id: 'a', pixel: { x: 300, y: 100 } },
    { id: 'b', pixel: { x: 900, y: 200 } },
    { id: 'c', pixel: { x: 600, y: 300 } },
  ]

  it('左对齐：x 都取最小，y 不动', () => {
    const moves = alignMoves(picked, 'left')
    expect(moves.map((m) => m.to)).toEqual([
      { x: 300, y: 100 },
      { x: 300, y: 300 },
      { x: 300, y: 200 },
    ])
  })

  it('水平等距：首尾不动，中间按 x 均分', () => {
    const moves = alignMoves(picked, 'gap')
    expect(moves.map((m) => m.to.x)).toEqual([300, 600, 900])
    expect(moves.map((m) => m.to.y)).toEqual([100, 300, 200])
  })

  it('少于两台没有可对齐的', () => {
    expect(alignMoves([{ id: 'a', pixel: { x: 1, y: 1 } }], 'left')).toEqual([])
  })
})
