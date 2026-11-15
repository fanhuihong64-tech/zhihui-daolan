// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastProvider } from '@zhijing/ui'
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JobProgress, VoiceBatchPanel } from '../src/pages/content/voice-batch-panel.tsx'

const mocks = vi.hoisted(() => ({
  estimate: vi.fn(),
  generate: vi.fn(),
  jobs: vi.fn(),
  progress: vi.fn(),
  spaces: vi.fn(),
  matrix: vi.fn(),
  health: vi.fn(),
  status: vi.fn(),
  cancel: vi.fn(),
  retryFailed: vi.fn(),
}))

vi.mock('../src/api/client.ts', () => ({
  api: {
    voice: {
      estimate: mocks.estimate,
      generate: mocks.generate,
      jobs: mocks.jobs,
      progress: mocks.progress,
      health: mocks.health,
      status: mocks.status,
      cancel: mocks.cancel,
      retryFailed: mocks.retryFailed,
    },
    space: { list: mocks.spaces },
    poiText: { matrix: mocks.matrix },
  },
}))

vi.mock('../src/auth/session.tsx', () => ({
  useSession: () => ({ user: { id: 'user-1' }, permissions: [] }),
  can: () => true,
}))

// 组件里的站内链接；单测没有路由上下文，换成普通 <a> 并把 search 摊成属性用于断言跳转目标
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...actual,
    Link: (props: {
      to: string
      search?: unknown
      children?: ReactNode
      className?: string
      'data-variant'?: string
      'data-size'?: string
    }) => {
      const search =
        typeof props.search === 'function'
          ? (props.search as (prev: Record<string, unknown>) => unknown)({})
          : props.search
      return h(
        'a',
        {
          href: props.to,
          'data-search': JSON.stringify(search ?? null),
          className: props.className,
        },
        props.children,
      )
    },
  }
})

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// 通知卡片的减弱动效判断要 matchMedia（jsdom 没有）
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

let container: HTMLDivElement
let root: Root
let client: QueryClient

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  mocks.estimate.mockReset().mockResolvedValue({
    items: 15,
    toSynthesize: 12,
    skipped: 3,
    chars: 900,
    usedChars: 0,
    provider: 'edge-readaloud',
  })
  mocks.generate.mockReset().mockResolvedValue({
    outcome: 'nothing',
    job: null,
    estimate: { items: 15, toSynthesize: 12, skipped: 3, chars: 900, usedChars: 0, provider: null },
  })
  mocks.jobs.mockReset().mockResolvedValue({ items: [] })
  mocks.progress.mockReset().mockImplementation(async function* () {})
  mocks.spaces.mockReset().mockResolvedValue({
    items: [{ id: 'space-1', name: { zh: '韶山核心区' } }],
  })
  mocks.matrix.mockReset().mockResolvedValue({
    languages: [],
    coverage: {},
    rows: [
      {
        poiId: 'poi-1',
        spaceId: 'space-1',
        code: 'SS001',
        name: '韶山烈士陵园',
        placed: true,
        cells: {
          'zh-Hans': {
            text: { id: 'text-1' },
            audio: { status: 'missing' },
          },
        },
      },
      {
        poiId: 'poi-2',
        spaceId: 'space-1',
        code: null,
        name: '毛泽东同志故居',
        placed: true,
        cells: { 'zh-Hans': { text: { id: 'text-2' }, audio: { status: 'missing' } } },
      },
    ],
  })
  mocks.health.mockReset().mockResolvedValue({ available: true, detail: null })
  mocks.status.mockReset().mockResolvedValue({ providers: [] })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

function render(node: ReactNode) {
  act(() => root.render(h(QueryClientProvider, { client }, h(ToastProvider, null, node))))
}

const button = (text: string) =>
  [...container.querySelectorAll('button')].find((el) => el.textContent?.includes(text))

const languages = [
  {
    lang: 'zh-Hans' as const,
    enabled: true,
    isDefault: true,
    sort: 0,
    fallbackLang: null,
    displayName: '简体中文',
    voice: null,
    voiceLocale: null,
    rate: 1,
    pitch: 0,
    formats: ['mp3' as const],
  },
]

describe('批量语音：范围与估算', () => {
  it('范围切换后按新范围重新估算', async () => {
    render(h(VoiceBatchPanel, { projectId: 'project-1', languages }))
    await vi.waitFor(() => expect(mocks.estimate).toHaveBeenCalled())
    expect(mocks.estimate.mock.calls[0]?.[0]).toMatchObject({
      projectId: 'project-1',
      mode: 'all',
      langs: ['zh-Hans'],
    })

    act(() => button('整个空间')?.click())
    await vi.waitFor(() =>
      expect(mocks.estimate).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'project-1', mode: 'all', spaceId: 'space-1' }),
      ),
    )
  })

  it('主按钮写结果，下面写已有语音条数', async () => {
    render(h(VoiceBatchPanel, { projectId: 'project-1', languages }))
    await vi.waitFor(() => expect(button('生成 12 条语音')).toBeTruthy())
    expect(container.textContent).toContain('已有语音 3 条')
  })

  it('0 条可生成时主按钮是禁用形状', async () => {
    mocks.estimate.mockResolvedValue({
      items: 5,
      toSynthesize: 0,
      skipped: 5,
      chars: 0,
      usedChars: 0,
      provider: 'edge-readaloud',
    })
    render(h(VoiceBatchPanel, { projectId: 'project-1', languages }))
    await vi.waitFor(() => expect(button('生成 0 条语音')?.disabled).toBe(true))
  })

  it('语音服务没开：禁用胶囊 + 一行说明，不弹窗', async () => {
    mocks.estimate.mockResolvedValue({
      items: 5,
      toSynthesize: 5,
      skipped: 0,
      chars: 100,
      usedChars: 0,
      provider: null,
    })
    render(h(VoiceBatchPanel, { projectId: 'project-1', languages }))
    await vi.waitFor(() => expect(container.textContent).toContain('语音服务未开启'))
    expect(button('生成 5 条语音')?.disabled).toBe(true)
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(container.textContent).toContain('去开启')
  })

  it('快速点两下只提交一次', async () => {
    render(h(VoiceBatchPanel, { projectId: 'project-1', languages }))
    await vi.waitFor(() => expect(button('生成 12 条语音')?.disabled).toBe(false))
    const submit = button('生成 12 条语音')
    act(() => {
      submit?.click()
      submit?.click()
    })
    await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledTimes(1))
  })
})

describe('批量语音：0 条时说清缺稿原因', () => {
  const languagesEn = [
    {
      lang: 'en' as const,
      enabled: true,
      isDefault: false,
      sort: 1,
      fallbackLang: null,
      displayName: 'English',
      voice: null,
      voiceLocale: null,
      rate: 1,
      pitch: 0,
      formats: ['mp3' as const],
    },
  ]

  const matrixWith = (cells: Array<Record<string, unknown>>) => ({
    languages: [],
    coverage: {},
    rows: [
      {
        poiId: 'poi-1',
        spaceId: 'space-1',
        code: 'SS001',
        name: '韶山烈士陵园',
        placed: true,
        cells: cells[0] ?? {},
      },
      {
        poiId: 'poi-2',
        spaceId: 'space-1',
        code: 'SS002',
        name: '毛泽东同志故居',
        placed: true,
        cells: cells[1] ?? {},
      },
    ],
  })

  it('全缺稿：主按钮 0 条禁用，列出缺稿行与「去写 2 个英文稿」', async () => {
    mocks.estimate.mockResolvedValue({
      items: 0,
      toSynthesize: 0,
      skipped: 0,
      chars: 0,
      usedChars: 0,
      provider: 'edge-readaloud',
    })
    mocks.matrix.mockResolvedValue(matrixWith([{}, {}]))
    render(h(VoiceBatchPanel, { projectId: 'project-1', languages: languagesEn }))
    await vi.waitFor(() => expect(button('生成 0 条语音')?.disabled).toBe(true))
    expect(container.textContent).toContain('缺英文稿 2 个点位')
    expect(container.textContent).toContain('缺英文稿的点位')
    const jump = [...container.querySelectorAll('a')].find((el) =>
      el.textContent?.includes('去写 2 个英文稿'),
    )
    expect(jump?.getAttribute('href')).toBe('/space')
    expect(JSON.parse(jump?.getAttribute('data-search') ?? 'null')).toMatchObject({
      space: 'space-1',
      poi: 'poi-1',
      panel: 'narration',
      lang: 'en',
    })
  })

  it('部分可生成：主按钮数字照常，缺稿行与逐条「去写英文稿」都在', async () => {
    mocks.estimate.mockResolvedValue({
      items: 8,
      toSynthesize: 8,
      skipped: 0,
      chars: 600,
      usedChars: 0,
      provider: 'edge-readaloud',
    })
    mocks.matrix.mockResolvedValue(
      matrixWith([{ en: { text: { id: 't1' }, audio: { status: 'missing' } } }, {}]),
    )
    render(h(VoiceBatchPanel, { projectId: 'project-1', languages: languagesEn }))
    await vi.waitFor(() => expect(button('生成 8 条语音')?.disabled).toBe(false))
    expect(container.textContent).toContain('缺英文稿 1 个点位')
    const rows = [...container.querySelectorAll('ul[aria-label="缺英文稿的点位"] li')]
    expect(rows).toHaveLength(1)
    expect(rows[0]?.textContent).toContain('毛泽东同志故居')
    expect(rows[0]?.querySelector('a')?.textContent).toBe('去写英文稿')
  })

  it('全有稿：没有缺稿行，只报已有语音', async () => {
    mocks.estimate.mockResolvedValue({
      items: 0,
      toSynthesize: 0,
      skipped: 2,
      chars: 0,
      usedChars: 0,
      provider: 'edge-readaloud',
    })
    mocks.matrix.mockResolvedValue(
      matrixWith([
        { en: { text: { id: 't1' }, audio: { status: 'ready' } } },
        { en: { text: { id: 't2' }, audio: { status: 'ready' } } },
      ]),
    )
    render(h(VoiceBatchPanel, { projectId: 'project-1', languages: languagesEn }))
    await vi.waitFor(() => expect(button('生成 0 条语音')?.disabled).toBe(true))
    expect(container.textContent).toContain('已有语音 2 条')
    expect(container.textContent).not.toContain('缺英文稿')
  })

  it('没落位的点位就地打开讲解编辑，语种已经选好', async () => {
    mocks.estimate.mockResolvedValue({
      items: 0,
      toSynthesize: 0,
      skipped: 0,
      chars: 0,
      usedChars: 0,
      provider: 'edge-readaloud',
    })
    mocks.matrix.mockResolvedValue({
      languages: [],
      coverage: {},
      rows: [
        {
          poiId: 'poi-1',
          spaceId: 'space-1',
          code: 'SS001',
          name: '韶山烈士陵园',
          placed: false,
          cells: {},
        },
      ],
    })
    render(h(VoiceBatchPanel, { projectId: 'project-1', languages: languagesEn }))
    await vi.waitFor(() => expect(container.textContent).toContain('缺英文稿 1 个点位'))
    const open = [...container.querySelectorAll('button')].find(
      (el) => el.textContent === '去写 1 个英文稿',
    )
    act(() => open?.click())
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeTruthy())
    expect(document.body.textContent).toContain('韶山烈士陵园')
    expect(document.body.textContent).toContain('保存英文')
  })
})

describe('批量语音：进度', () => {
  const job = {
    id: 'job-1',
    projectId: 'project-1',
    provider: 'edge-readaloud',
    status: 'running' as const,
    total: 20,
    done: 8,
    skipped: 5,
    failed: 2,
    charsEstimated: 1200,
    charsBilled: 300,
    createdAt: '2026-11-15T02:00:00.000Z',
    finishedAt: null,
    cancelledAt: null,
    lastRetriedAt: null,
    cancellable: true,
    retryable: true,
    failures: [{ poiTextId: 'text-1', format: 'mp3' as const, errorKey: 'TTS_RATE_LIMITED' }],
    byLang: [],
    poiIds: null,
  }

  it('关键数字、取消与重试按钮、失败明细都在', () => {
    const onCancel = vi.fn()
    const onRetry = vi.fn()
    render(
      h(JobProgress, {
        job,
        failures: [{ key: 'f1', label: '韶山烈士陵园 · 中文', format: 'MP3' }],
        cancelBusy: false,
        retryBusy: false,
        onCancel,
        onRetry,
      }),
    )
    expect(container.textContent).toContain('正在生成')
    expect(container.textContent).toContain('失败明细（1 条）')
    const cancel = button('取消没开始的')
    const retry = button('重试失败的 2 条')
    expect(cancel).toBeTruthy()
    expect(retry).toBeTruthy()
    act(() => cancel?.click())
    act(() => retry?.click())
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('不可取消、不可重试时不出按钮', () => {
    render(
      h(JobProgress, {
        job: { ...job, cancellable: false, retryable: false },
        failures: [],
        cancelBusy: false,
        retryBusy: false,
        onCancel: () => {},
        onRetry: () => {},
      }),
    )
    expect(button('取消没开始的')).toBeUndefined()
    expect(button('重试失败的 2 条')).toBeUndefined()
  })
})
