// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { HealthCheck, ProjectHealth } from '@zhijing/contract'
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HealthDrawer } from '../src/pages/health/health-card.tsx'

/**
 * 抽屉结构：分类标题必须在真正滚动的容器里（三档同一个结构），抽屉头在滚动容器外；
 * 390 底部抽屉不强制 side，沿用 Sheet 的按断点规则（手机底部、其余右侧）。
 */
const sheets = vi.hoisted(() => [] as Array<Record<string, unknown>>)

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    Link: (props: { to: string; children?: ReactNode }) =>
      h('a', { href: props.to }, props.children),
  }
})

vi.mock('@zhijing/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@zhijing/ui')>()
  return {
    ...actual,
    Sheet: (props: {
      open?: boolean
      side?: 'right' | 'bottom'
      title?: ReactNode
      description?: ReactNode
      children?: ReactNode
    }) => {
      if (props.open === false) return null
      sheets.push(props as unknown as Record<string, unknown>)
      return h(
        'div',
        { role: 'dialog' },
        h(
          'div',
          { 'data-testid': 'sheet-head' },
          h('h2', null, props.title),
          props.description ? h('p', null, props.description) : null,
        ),
        h(
          'div',
          { 'data-testid': 'sheet-scroll', className: 'overflow-y-auto py-4' },
          props.children,
        ),
      )
    },
  }
})

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const css = readFileSync(
  join(import.meta.dirname, '../src/pages/health/health.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '')

const check = (kind: HealthCheck['kind'], count: number): HealthCheck => ({
  kind,
  count,
  items: [
    {
      id: `id-${kind}`,
      label: '一号点位',
      detail: '缺照片',
      spaceId: 'space-1',
      spaceName: '园区',
    },
  ],
  nextCursor: null,
})

const health: ProjectHealth = {
  projectId: 'project-1',
  status: 'issues',
  total: 2,
  checks: [check('poi_media', 1), check('poi_english', 1)],
  checkedAt: '2026-11-15T08:00:00.000Z',
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  sheets.length = 0
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('健康抽屉的滚动结构', () => {
  it('分类标题在滚动容器内，抽屉头在滚动容器外', () => {
    act(() =>
      root.render(
        h(HealthDrawer, {
          projectId: 'project-1',
          health,
          open: true,
          onOpenChange: () => {},
        }),
      ),
    )
    const scroll = container.querySelector('[data-testid="sheet-scroll"]')
    const head = container.querySelector('[data-testid="sheet-head"]')
    if (!scroll || !head) throw new Error('抽屉结构不完整')
    expect(scroll.querySelectorAll('.zj-health-check__head').length).toBe(2)
    expect(head.querySelectorAll('.zj-health-check__head').length).toBe(0)
    expect(scroll.querySelector('.zj-health-drawer')).not.toBeNull()
  })

  it('不强制 side：手机沿用底部抽屉，桌面仍是右侧', () => {
    act(() =>
      root.render(
        h(HealthDrawer, {
          projectId: 'project-1',
          health,
          open: true,
          onOpenChange: () => {},
        }),
      ),
    )
    expect(sheets.length).toBe(1)
    expect(sheets[0]?.side).toBeUndefined()
  })

  it('CSS：分类标题 sticky 且贴滚动区顶部，底色与抽屉面板同 token，下面有 8% 细线', () => {
    expect(css).toMatch(/\.zj-health-check__head\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;/)
    expect(css).toMatch(/\.zj-health-check__head\s*\{[^}]*background:\s*var\(--zj-surface-card\)/)
    expect(css).toMatch(/\.zj-health-check__head\s*\{[^}]*border-bottom:[^;]*var\(--zj-obj-line\)/)
  })

  it('CSS：抽屉头不再用脆选择器加线；分类标题下只留一条细线', () => {
    expect(css).not.toMatch(/:has\(\.zj-health-drawer\)/)
    expect(css).toMatch(
      /\.zj-health-check__head\s*\+\s*\.zj-health-check__list\s*>\s*\.zj-health-row:first-child\s*\{[^}]*border-top:\s*none/,
    )
  })
})
