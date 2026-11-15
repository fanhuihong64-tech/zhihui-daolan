// @vitest-environment jsdom
import type { HealthCheck, HealthCheckKind, HealthIssue, ProjectHealth } from '@zhijing/contract'
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HealthDrawerContent, HealthRing, HealthSummary } from '../src/pages/health/health-card.tsx'

// 单测没有路由上下文：Link 换成普通 <a>，把 params / search 摊成属性用于断言跳转目标
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  const resolveSearch = (search: unknown) => {
    if (typeof search !== 'function') return search ?? null
    return (search as (prev: Record<string, unknown>) => unknown)({ p: 'project-1' })
  }
  return {
    ...actual,
    Link: (props: {
      to: string
      params?: unknown
      search?: unknown
      children?: ReactNode
      className?: string
      'data-variant'?: string
      'data-size'?: string
    }) =>
      h(
        'a',
        {
          href: props.to,
          className: props.className,
          'data-variant': props['data-variant'],
          'data-size': props['data-size'],
          'data-params': JSON.stringify(props.params ?? null),
          'data-search': JSON.stringify(resolveSearch(props.search)),
        },
        props.children,
      ),
  }
})

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function render(node: ReactNode) {
  act(() => root.render(node))
}

const issue = (
  id: string,
  label: string,
  detail: string,
  spaceId: string | null = null,
): HealthIssue => ({
  id,
  label,
  detail,
  spaceId,
  spaceName: spaceId ? '一号园区' : null,
})

const check = (
  kind: HealthCheckKind,
  count = 0,
  items: HealthIssue[] = [],
  nextCursor: string | null = null,
): HealthCheck => ({ kind, count, items, nextCursor })

const allChecks: HealthCheck[] = [
  check('poi_info'),
  check('poi_media'),
  check('poi_english'),
  check('route'),
  check('device_offline'),
  check('device_version'),
]

const health = (checks: HealthCheck[]): ProjectHealth => {
  const total = checks.reduce((sum, item) => sum + item.count, 0)
  return {
    projectId: 'project-1',
    status: total === 0 ? 'ready' : 'issues',
    total,
    checks,
    checkedAt: '2026-11-15T08:00:00.000Z',
  }
}

describe('健康卡的状态环', () => {
  it('六项全通过时是一个完整无缺口的圆环', () => {
    render(h(HealthRing, { checks: allChecks }))
    expect(container.querySelectorAll('circle.zj-health__ring-pass')).toHaveLength(1)
    expect(container.querySelectorAll('.zj-health__ring-gap')).toHaveLength(0)
  })

  it('缺两项时画四段实弧 + 两段细缺口，段间有间隙', () => {
    const checks = allChecks.map((c) =>
      c.kind === 'poi_media' || c.kind === 'device_offline' ? { ...c, count: 3 } : c,
    )
    render(h(HealthRing, { checks }))
    expect(container.querySelectorAll('.zj-health__ring-pass')).toHaveLength(4)
    expect(container.querySelectorAll('.zj-health__ring-gap')).toHaveLength(2)
  })
})

describe('概览卡片', () => {
  it('全部通过：只有一句话，没有能点的卡', () => {
    render(h(HealthSummary, { health: health(allChecks), notext: false }))
    expect(container.textContent).toContain('全部检查通过，可以放心发布')
    expect(container.querySelector('button')).toBeNull()
  })

  it('有问题：数字 + 状态环，整卡能点开', () => {
    const onOpen = vi.fn()
    const checks = allChecks.map((c) => (c.kind === 'poi_media' ? { ...c, count: 9 } : c))
    render(h(HealthSummary, { health: health(checks), onOpen, notext: false }))
    expect(container.textContent).toContain('9')
    expect(container.textContent).toContain('项待处理')
    expect(container.querySelectorAll('.zj-health__ring-pass')).toHaveLength(5)
    const card = container.querySelector('button')
    if (!card) throw new Error('没有健康卡')
    act(() => {
      card.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('无字测试：说明文字被标成可遮，数字与环保留', () => {
    render(
      h(HealthSummary, {
        health: health(allChecks.map((c) => ({ ...c, count: 1 }))),
        notext: true,
      }),
    )
    expect(container.querySelector('.zj-health--notext')).not.toBeNull()
    expect(container.querySelector('.zj-health__copy')?.textContent).toBe('项待处理')
    expect(container.querySelector('.zj-health__ring')).not.toBeNull()
  })
})

describe('抽屉内容', () => {
  const checks: HealthCheck[] = [
    check('poi_info', 1, [issue('poi-1', '未命名点位', '缺名称', 'space-1')], 'cursor-info'),
    check('poi_media', 2, [issue('poi-2', '缺照片点位', '缺照片', 'space-1')]),
    check('poi_english', 1, [issue('poi-3', '没英文点位', '没英文正文或标题')]),
    check('route', 1, [issue('space-2', '一号园区', '路网检查有 4 处问题', 'space-2')]),
    check('device_offline', 1, [issue('device-1', '北门终端', '最后在线 11-15 08:10')]),
    check('device_version', 1, [issue('device-2', '南门终端', '当前 v4，最新 v5')]),
  ]

  const renderDrawer = (onLoadMore = vi.fn()) =>
    render(
      h(HealthDrawerContent, {
        checks,
        extra: {},
        loadingKind: null,
        failedKinds: new Set<HealthCheckKind>(),
        onLoadMore,
        notext: false,
      }),
    )

  it('只列有问题的类别，每行一个「去处理」', () => {
    renderDrawer()
    expect(container.querySelectorAll('.zj-health-check')).toHaveLength(6)
    expect(container.textContent).toContain('点位缺名称或坐标')
    expect(container.textContent).toContain('终端内容版本落后')
    expect(container.textContent).not.toContain('已通过')
    const actions = [...container.querySelectorAll('a')]
    expect(actions).toHaveLength(6)
    expect(actions.every((a) => a.textContent?.includes('去处理'))).toBe(true)
  })

  it('按类别直达对应编辑页：点位回空间、英文回内容、路网回空间、设备回详情', () => {
    renderDrawer()
    const links = [...container.querySelectorAll('a')].map((a) => ({
      href: a.getAttribute('href'),
      search: JSON.parse(a.getAttribute('data-search') ?? '{}') as Record<string, unknown>,
      params: JSON.parse(a.getAttribute('data-params') ?? 'null') as Record<string, string> | null,
    }))
    const nameMissing = links.find((l) => l.search.poi === 'poi-1')
    expect(nameMissing?.href).toBe('/space')
    expect(nameMissing?.search).toMatchObject({ p: 'project-1', space: 'space-1', panel: 'props' })
    const english = links.find((l) => l.href === '/content')
    expect(english?.search).toMatchObject({ p: 'project-1', tab: 'texts', todo: 'en' })
    const route = links.find((l) => l.search.space === 'space-2')
    expect(route?.href).toBe('/space')
    const device = links.find((l) => l.href === '/devices/$deviceId')
    expect(device?.params).toEqual({ deviceId: 'device-1' })
  })

  it('有下一页时出现「加载更多」，点了带回游标', () => {
    const onLoadMore = vi.fn()
    renderDrawer(onLoadMore)
    const more = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('加载更多'),
    )
    if (!more) throw new Error('没有加载更多')
    act(() => {
      more.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onLoadMore).toHaveBeenCalledWith('poi_info', 'cursor-info')
  })

  it('全部通过时抽屉里也只有一句话', () => {
    render(
      h(HealthDrawerContent, {
        checks: allChecks,
        extra: {},
        loadingKind: null,
        failedKinds: new Set<HealthCheckKind>(),
        onLoadMore: vi.fn(),
        notext: false,
      }),
    )
    expect(container.textContent).toContain('全部检查通过，可以放心发布')
    expect(container.querySelector('.zj-health-check')).toBeNull()
  })
})
