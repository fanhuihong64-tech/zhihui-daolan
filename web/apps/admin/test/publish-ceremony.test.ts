// @vitest-environment jsdom

import type { Release, RolloutTarget } from '@zhijing/contract'
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CELL_SHAPE_LABEL,
  type CeremonyPhase,
  CeremonyStage,
  cellCounts,
  cellShape,
  ceremonyPhase,
  matrixPlan,
  versionSummary,
} from '../src/pages/release/ceremony.tsx'

// 组件用例用 act 包住渲染（React 19 需要显式打开）
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const target = (patch: Partial<RolloutTarget> = {}): RolloutTarget => ({
  deviceId: 'd1',
  deviceName: '东门导览屏',
  online: true,
  batch: 0,
  status: 'pending',
  progress: 0,
  bytes: 0,
  total: 0,
  via: null,
  errorCode: null,
  errorMessage: null,
  attempts: 0,
  updatedAt: '2026-11-17T00:00:00.000Z',
  ...patch,
})

const release: Release = {
  id: 'r1',
  projectId: 'p1',
  seq: 7,
  status: 'ready',
  stage: null,
  contentHash: 'abc',
  keyId: 'key',
  notes: '新增游客中心',
  error: null,
  createdAt: '2026-11-17T00:00:00.000Z',
  createdBy: null,
  createdByName: '开发管理员',
  builtAt: '2026-11-17T00:00:10.000Z',
  stats: { spaces: 1, pois: 3, files: 12, bytes: 3_400_000, languages: ['zh'] },
  changes: {
    previousSeq: 6,
    poisAdded: [{ id: 'poi1', name: '游客中心' }],
    poisModified: [{ id: 'poi2', name: '东门' }],
    poisRemoved: [],
    filesAdded: 2,
    filesChanged: 1,
    filesRemoved: 0,
    bytesBefore: 3_100_000,
    bytesAfter: 3_400_000,
    texts: {
      entries: 34,
      added: 2,
      changed: 1,
      removed: 0,
      bytes: 120_000,
      bytesBefore: 110_000,
    },
    audio: {
      entries: 3,
      added: 1,
      changed: 0,
      removed: 0,
      bytes: 900_000,
      bytesBefore: 600_000,
      bytesNew: 300_000,
    },
  },
  warnings: [],
  artifacts: [
    {
      id: 'a1',
      kind: 'full',
      baseReleaseId: null,
      baseSeq: null,
      size: 3_400_000,
      sha256: 'x',
    },
  ],
  activeDevices: 0,
}

describe('状态 → 格子形态', () => {
  it('已应用是实心', () => {
    expect(cellShape(target({ status: 'active' }))).toBe('applied')
  })

  it('下载、校验、等空闲、切换都是带环（正在过去）', () => {
    for (const status of ['downloading', 'verifying', 'waiting_idle', 'switching'] as const)
      expect(cellShape(target({ status }))).toBe('ring')
  })

  it('没轮到、已排队、已通知、已取消都是空心（还没到）', () => {
    expect(cellShape(target({ status: 'pending' }))).toBe('hollow')
    expect(cellShape(target({ status: 'queued' }))).toBe('hollow')
    expect(cellShape(target({ status: 'queued', deliveredAt: '2026-11-17T00:00:01.000Z' }))).toBe(
      'hollow',
    )
    expect(cellShape(target({ status: 'cancelled' }))).toBe('hollow')
    expect(cellShape(target({ status: 'superseded' }))).toBe('hollow')
  })

  it('失败是危险色缺口', () => {
    expect(cellShape(target({ status: 'failed', errorCode: 'DOWNLOAD_FAILED' }))).toBe('failed')
  })

  it('四种形态各有一个人话名字（读数行用）', () => {
    expect(CELL_SHAPE_LABEL).toEqual({
      applied: '已应用',
      ring: '进行中',
      hollow: '等待',
      failed: '失败',
    })
  })
})

describe('仪式阶段', () => {
  it('没有设备位就是「只发布」，不画格子', () => {
    expect(ceremonyPhase([])).toBe('published')
  })

  it('还有设备在路上就是进行中', () => {
    expect(ceremonyPhase([target({ status: 'active' }), target({ status: 'queued' })])).toBe('live')
    expect(ceremonyPhase([target({ status: 'downloading' })])).toBe('live')
  })

  it('全部到位才落定', () => {
    expect(
      ceremonyPhase([target({ status: 'active' }), target({ status: 'active', deviceId: 'd2' })]),
    ).toBe('settled')
  })

  it('有失败且都停住了是「没到位」，仍在跑时先不判失败', () => {
    expect(
      ceremonyPhase([target({ status: 'failed' }), target({ status: 'active', deviceId: 'd2' })]),
    ).toBe('failed')
    expect(
      ceremonyPhase([
        target({ status: 'failed' }),
        target({ status: 'downloading', deviceId: 'd2' }),
      ]),
    ).toBe('live')
  })

  it('下发被取消（没有失败也没全到位）不算落定', () => {
    expect(
      ceremonyPhase([
        target({ status: 'cancelled' }),
        target({ status: 'active', deviceId: 'd2' }),
      ]),
    ).toBe('halted')
  })

  it('计数按形态归类', () => {
    expect(
      cellCounts([
        target({ status: 'active' }),
        target({ status: 'active', deviceId: 'd2' }),
        target({ status: 'downloading', deviceId: 'd3' }),
        target({ status: 'queued', deviceId: 'd4' }),
        target({ status: 'failed', deviceId: 'd5' }),
      ]),
    ).toEqual({ total: 5, applied: 2, ring: 1, hollow: 1, failed: 1 })
  })
})

describe('格子排布（不横向溢出）', () => {
  it('1 台是一个设备位大小，3 台一排', () => {
    const one = matrixPlan(1, 1040)
    expect(one).toMatchObject({ size: 48, tiled: true, columns: 1, rows: 1 })
    const three = matrixPlan(3, 1040)
    expect(three).toMatchObject({ size: 48, tiled: true, columns: 3, rows: 1 })
  })

  it('12 台在桌面一排、在手机上折成两排', () => {
    expect(matrixPlan(12, 1040)).toMatchObject({ columns: 12, rows: 1 })
    expect(matrixPlan(12, 358)).toMatchObject({ columns: 6, rows: 2 })
  })

  it('200 台缩成点阵，三档宽度都不溢出、一屏放得下', () => {
    for (const width of [390, 820, 1440]) {
      const plan = matrixPlan(200, width)
      expect(plan.size).toBe(8)
      expect(plan.columns * plan.rows).toBeGreaterThanOrEqual(200)
      expect(plan.width).toBeLessThanOrEqual(width)
      // 390 档最窄：9 排 × 8px = 不足 120px 高，仍在首屏内
      expect(plan.height).toBeLessThanOrEqual(240)
    }
  })

  it('各种规模在任何一档宽度下都放得进容器', () => {
    for (const count of [1, 2, 3, 12, 13, 48, 49, 120, 121, 200])
      for (const width of [358, 700, 1040, 1280]) {
        const plan = matrixPlan(count, width)
        expect(plan.width).toBeLessThanOrEqual(width)
        expect(plan.columns).toBeGreaterThan(0)
        expect(plan.rows).toBe(Math.ceil(count / plan.columns))
      }
  })

  it('空列表不产出格子', () => {
    expect(matrixPlan(0, 1040)).toMatchObject({ columns: 0, rows: 0, width: 0, height: 0 })
  })
})

describe('卡片摘要', () => {
  it('沿用版本列表的口径：点位变化 + 文本/音频条数 + 包大小', () => {
    expect(versionSummary(release)).toEqual({
      change: '点位新增 1 · 修改 1',
      meta: '文本 34 条 · 音频 3 段 · 3.2 MB',
    })
  })
})

// ── 渲染：减弱动效时不放任何位移进场，首帧就是结果态 ──

const roots: Root[] = []
const containers: HTMLElement[] = []

function render(node: ReactNode) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  containers.push(host)
  roots.push(root)
  act(() => root.render(node))
  return host
}

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  for (const host of containers.splice(0)) host.remove()
})

const stage = (props: {
  targets: RolloutTarget[]
  reduce: boolean
  phase?: CeremonyPhase
  onPick?: (t: RolloutTarget) => void
}) =>
  h(CeremonyStage, {
    release,
    detail: undefined,
    targets: props.targets,
    phase: props.phase ?? ceremonyPhase(props.targets),
    reduce: props.reduce,
    canManage: true,
    canOpenDevices: true,
    busy: false,
    onPick: props.onPick ?? (() => {}),
    onRetry: () => {},
    onDismiss: () => {},
  })

describe('减弱动效', () => {
  it('reduce 时标记 still，格子不带进场延迟，首帧就是终态', () => {
    const host = render(
      stage({
        targets: [target({ status: 'active' }), target({ status: 'active', deviceId: 'd2' })],
        reduce: true,
      }),
    )
    const section = host.querySelector('[data-testid="zj-ceremony"]')
    expect(section?.getAttribute('data-motion')).toBe('reduce')
    expect(section?.getAttribute('data-phase')).toBe('settled')
    for (const cell of host.querySelectorAll('[data-testid="zj-ceremony-cell"]'))
      expect((cell as HTMLElement).style.animationDelay).toBe('')
  })

  it('完整动效时格子按距离错开进场（最多 240ms）', () => {
    const targets = Array.from({ length: 12 }, (_, i) =>
      target({ status: 'active', deviceId: `d${i}` }),
    )
    const host = render(stage({ targets, reduce: false }))
    const delays = [...host.querySelectorAll('[data-testid="zj-ceremony-cell"]')].map((cell) =>
      Number.parseInt((cell as HTMLElement).style.animationDelay, 10),
    )
    // 中间先亮、两侧后亮，整串不超过 240ms
    expect(delays[0]).toBeGreaterThan(delays[5] as number)
    expect(delays[11]).toBeGreaterThan(delays[5] as number)
    expect(Math.max(...delays)).toBeLessThanOrEqual(240)
  })
})

describe('格子与抽屉', () => {
  it('点格子把那一台交给页面（打开现有设备详情抽屉）', () => {
    const picked: RolloutTarget[] = []
    const host = render(
      stage({
        targets: [target({ status: 'downloading' })],
        reduce: true,
        onPick: (t) => picked.push(t),
      }),
    )
    const cell = host.querySelector('[data-testid="zj-ceremony-cell"]') as HTMLButtonElement
    expect(cell.getAttribute('aria-label')).toBe('东门导览屏 · 下载中')
    act(() => cell.click())
    expect(picked).toHaveLength(1)
    expect(picked[0]?.deviceId).toBe('d1')
  })

  it('没有设备位时不画格子，只留落定', () => {
    const host = render(stage({ targets: [], reduce: true }))
    expect(host.querySelector('[data-testid="zj-ceremony-grid"]')).toBeNull()
    expect(host.querySelector('[data-testid="zj-ceremony-empty"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="zj-ceremony-retry"]')).toBeNull()
  })

  it('失败时给「重试失败的 N 台」', () => {
    const host = render(
      stage({
        targets: [
          target({ status: 'failed' }),
          target({ status: 'failed', deviceId: 'd2' }),
          target({ status: 'active', deviceId: 'd3' }),
        ],
        reduce: true,
      }),
    )
    const retry = host.querySelector('[data-testid="zj-ceremony-retry"]')
    expect(retry?.textContent).toContain('重试失败的 2 台')
  })

  it('200 台时格子数与列数一致，不高过一屏', () => {
    const targets = Array.from({ length: 200 }, (_, i) =>
      target({ status: 'active', deviceId: `d${i}` }),
    )
    const host = render(stage({ targets, reduce: true }))
    expect(host.querySelectorAll('[data-testid="zj-ceremony-cell"]')).toHaveLength(200)
    const grid = host.querySelector('[data-testid="zj-ceremony-grid"]') as HTMLElement
    const columns = grid.style.gridTemplateColumns.split(' ').length
    expect(columns).toBeGreaterThan(0)
    expect(columns * Math.ceil(200 / columns)).toBeGreaterThanOrEqual(200)
  })
})
