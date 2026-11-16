// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ProjectLanguage } from '@zhijing/contract'
import { act, createElement as h, type ReactElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Cell } from '../src/pages/content/shared.tsx'
import { LangRow, TextSheet } from '../src/pages/space-editor/narration-panel.tsx'

/**
 * 点位面板「介绍与讲解」的编辑面（二期 2C）：默认只有标题 + 介绍，
 * 简介自动摘、可改可还原；讲解稿默认收起、可另写可改回念介绍；保存四字段完整。
 */
const mocks = vi.hoisted(() => ({
  upsert: vi.fn(async (args: unknown) => args),
  voices: vi.fn(async () => ({ items: [] })),
}))

vi.mock('../src/api/client.ts', () => ({
  api: {
    poiText: { upsert: mocks.upsert },
    voice: { voices: mocks.voices },
  },
  assetUrl: (id: string) => `/assets/${id}`,
}))

vi.mock('../src/auth/session.tsx', () => ({
  useSession: () => ({ user: { id: 'user-1' }, permissions: [] }),
  can: () => true,
}))

// 抽屉用真实的对话壳在 jsdom 里会依赖焦点陷阱；只换掉 Sheet 与 toast，其余控件保持真实
vi.mock('@zhijing/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@zhijing/ui')>()
  return {
    ...actual,
    Sheet: ({
      open = true,
      children,
      footer,
    }: {
      open?: boolean
      children?: ReactNode
      footer?: ReactNode
    }) => (open === false ? null : h('div', { role: 'dialog' }, children, footer)),
    useToast: () => ({ toast: () => {} }),
  }
})

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
// Tabs / 抽屉的动效判断要 matchMedia（jsdom 没有）
if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
}

const zh = { lang: 'zh-Hans', isDefault: true, enabled: true } as unknown as ProjectLanguage

const body = '东门在园区北侧。从这里进园最近。'
const text = (over: Partial<Record<string, unknown>> = {}) =>
  ({
    id: 'text-1',
    poiId: 'poi-1',
    lang: 'zh-Hans',
    title: '东门',
    summary: '',
    body,
    script: '',
    status: 'approved',
    version: 3,
    units: 12,
    readMs: 8000,
    issues: [],
    ...over,
  }) as unknown as Cell['text']

const cell = (over: Partial<Record<string, unknown>> = {}): Cell =>
  ({
    text: text(over),
    audio: {
      status: 'missing',
      audioId: null,
      assetId: null,
      durationMs: null,
      errorKey: null,
      voice: null,
      voiceOverride: false,
    },
  }) as unknown as Cell

let container: HTMLDivElement
let root: Root
let qc: QueryClient

function render(ui: ReactElement) {
  act(() =>
    root.render(
      h(QueryClientProvider, { client: qc }, h('ul', null, ui)) as ReactElement<
        Record<string, unknown>
      >,
    ),
  )
}

function renderPlain(ui: ReactElement) {
  act(() =>
    root.render(
      h(QueryClientProvider, { client: qc }, h('div', null, ui)) as ReactElement<
        Record<string, unknown>
      >,
    ),
  )
}

const buttonByText = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === label) as
    | HTMLButtonElement
    | undefined

function row(cellValue: Cell | undefined) {
  return h(LangRow, {
    lang: zh,
    cell: cellValue,
    poiId: 'poi-1',
    projectId: 'project-1',
    generating: false,
    playing: false,
    edgeOk: true,
    busy: false,
    onPlay: () => {},
    onGenerate: () => {},
    onExpand: () => {},
  })
}

function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
  const setter = Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set
  act(() => {
    setter?.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function blur(el: Element) {
  await act(async () => {
    ;(el as HTMLElement).focus()
    ;(el as HTMLElement).blur()
    await Promise.resolve()
  })
  await vi.waitFor(() => expect(mocks.upsert).toHaveBeenCalled())
}

async function click(el: Element) {
  await act(async () => {
    ;(el as HTMLElement).click()
    await Promise.resolve()
  })
}

function lastUpsert() {
  return mocks.upsert.mock.calls.at(-1)?.[0] as
    | { title: string; summary: string; body: string; script: string }
    | undefined
}

beforeEach(() => {
  mocks.upsert.mockClear()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  qc.clear()
})

describe('点位面板：介绍简化', () => {
  it('默认只有标题与介绍；简介自动摘出来，讲解稿收起', () => {
    render(row(undefined))
    expect(container.querySelector('input[aria-label="简体中文标题"]')).toBeTruthy()
    expect(container.querySelector('textarea[aria-label="简体中文介绍"]')).toBeTruthy()
    expect(container.querySelector('input[aria-label="简体中文简介"]')).toBeNull()
    expect(container.querySelector('textarea[aria-label="简体中文讲解稿"]')).toBeNull()
    for (const label of ['另写讲解稿', '全屏写']) {
      const button = buttonByText(label)
      expect(button, label).toBeTruthy()
      expect(button?.className, label).toContain('h-(--zj-control-lg)')
    }
  })

  it('自动简介时可展开「改简介」；「改简介/用自动简介」也是 44px 触控高', async () => {
    render(row(cell({ summary: body })))
    const change = buttonByText('改简介')
    expect(change).toBeTruthy()
    expect(change?.className).toContain('h-(--zj-control-lg)')
    await click(change as HTMLButtonElement)
    const auto = buttonByText('用自动简介')
    expect(auto).toBeTruthy()
    expect(auto?.className).toContain('h-(--zj-control-lg)')
  })

  it('介绍写好后自动摘出简介；「改简介」展开，「用自动简介」清空', async () => {
    render(row(undefined))
    const intro = container.querySelector(
      'textarea[aria-label="简体中文介绍"]',
    ) as HTMLTextAreaElement
    setValue(intro, body)
    expect(container.textContent).toContain('东门在园区北侧。从这里进园最近。')
    const change = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '改简介',
    ) as HTMLButtonElement
    await click(change)
    const custom = container.querySelector('input[aria-label="简体中文简介"]') as HTMLInputElement
    expect(custom).toBeTruthy()
    expect(custom.value).toBe(body)
    setValue(custom, '手写简介')
    await blur(custom)
    expect(lastUpsert()?.summary).toBe('手写简介')

    const auto = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '用自动简介',
    ) as HTMLButtonElement
    await click(auto)
    await vi.waitFor(() => expect(mocks.upsert).toHaveBeenCalledTimes(2))
    expect(container.querySelector('input[aria-label="简体中文简介"]')).toBeNull()
    expect(lastUpsert()?.summary).toBe('')
  })

  it('「另写讲解稿」展开；「改回念介绍」清空 script 并保留其他字段', async () => {
    render(row(cell({ script: '原来的讲解稿' })))
    expect(
      (container.querySelector('textarea[aria-label="简体中文讲解稿"]') as HTMLTextAreaElement)
        .value,
    ).toBe('原来的讲解稿')
    const back = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === '改回念介绍',
    ) as HTMLButtonElement
    await click(back)
    await vi.waitFor(() => expect(mocks.upsert).toHaveBeenCalled())
    expect(container.querySelector('textarea[aria-label="简体中文讲解稿"]')).toBeNull()
    expect(lastUpsert()).toMatchObject({
      title: '东门',
      summary: '',
      body,
      script: '',
    })
  })

  it('保存组装完整四字段：只改标题不丢手写简介和讲解稿', async () => {
    render(
      row(
        cell({
          summary: '手写简介',
          script: '原来的讲解稿',
        }),
      ),
    )
    const title = container.querySelector('input[aria-label="简体中文标题"]') as HTMLInputElement
    setValue(title, '东门入口')
    await blur(title)
    expect(lastUpsert()).toMatchObject({
      title: '东门入口',
      summary: '手写简介',
      body,
      script: '原来的讲解稿',
    })
  })

  it('抽屉里的「改简介」也是 44px 触控高', () => {
    const rowData = {
      poiId: 'poi-1',
      name: '示例点位',
      code: null,
      cells: { 'zh-Hans': cell({ summary: body }) },
    } as unknown as Parameters<typeof TextSheet>[0]['row']
    renderPlain(
      h(TextSheet, {
        row: rowData,
        languages: [zh],
        lang: 'zh-Hans',
        onLang: () => {},
        onClose: () => {},
      }),
    )
    const change = buttonByText('改简介')
    expect(change).toBeTruthy()
    expect(change?.className).toContain('h-(--zj-control-lg)')
  })
})

describe('抽屉：自动简介时不显示简介质检', () => {
  it('自动简介时隐藏简介质检；改简介后照常显示', async () => {
    const rowData = {
      poiId: 'poi-1',
      name: '示例点位',
      code: null,
      cells: {
        'zh-Hans': cell({
          summary: body,
          issues: [{ rule: 'duplicate', field: 'summary', level: 'warning', message: '句子重复' }],
        }),
      },
    } as unknown as Parameters<typeof TextSheet>[0]['row']
    renderPlain(
      h(TextSheet, {
        row: rowData,
        languages: [zh],
        lang: 'zh-Hans',
        onLang: () => {},
        onClose: () => {},
      }),
    )
    expect(container.textContent).not.toContain('句子重复')
    await click(buttonByText('改简介') as HTMLButtonElement)
    expect(container.textContent).toContain('简介：句子重复')
  })
})
