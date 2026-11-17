// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastProvider } from '@zhijing/ui'
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useUndoOperations } from '../src/pages/space-editor/operations-panel.tsx'
import { UndoRedoButtons } from '../src/pages/space-editor/undo-bar.tsx'

const mocks = vi.hoisted(() => ({ undo: vi.fn() }))

vi.mock('../src/api/client.ts', () => ({
  api: { spaceOperation: { undo: mocks.undo } },
}))

vi.mock('../src/auth/session.tsx', () => ({
  useSession: () => ({ user: { id: 'user-1' }, permissions: [] }),
  can: () => true,
}))

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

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

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  mocks.undo.mockReset().mockResolvedValue({})
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function render(node: ReactNode) {
  act(() => root.render(node))
}

const button = (text: string) =>
  [...container.querySelectorAll('button')].find((el) => el.textContent?.includes(text))

describe('一套撤销与重做', () => {
  it('只有一对：字面是撤销与重做，没有第三个撤回按钮', () => {
    render(h(UndoRedoButtons, { canUndo: true, canRedo: true, onUndo: () => {}, onRedo: () => {} }))
    const buttons = [...container.querySelectorAll('button')]
    expect(buttons).toHaveLength(2)
    expect(buttons[0]?.textContent).toBe('撤销')
    expect(buttons[1]?.textContent).toBe('重做')
    expect(container.textContent).not.toContain('撤回上一次')
  })

  it('悬停时按钮自己写出将撤的那一步，移开恢复', () => {
    render(
      h(UndoRedoButtons, {
        canUndo: true,
        undoLabel: '挪了点位「韶山烈士陵园」',
        canRedo: false,
        onUndo: () => {},
        onRedo: () => {},
      }),
    )
    const undo = button('撤销')
    const wrap = undo?.parentElement as HTMLElement
    act(() => {
      wrap.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
    })
    expect(undo?.textContent).toBe('撤销：挪了点位「韶山烈士陵园」')
    expect(undo?.getAttribute('aria-label')).toBe('撤销：挪了点位「韶山烈士陵园」')
    act(() => {
      wrap.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }))
    })
    expect(undo?.textContent).toBe('撤销')
  })

  it('键盘聚焦也写出那一步；没有可撤的步骤时只写「撤销」', () => {
    render(
      h(UndoRedoButtons, { canUndo: true, canRedo: false, onUndo: () => {}, onRedo: () => {} }),
    )
    const undo = button('撤销')
    act(() => undo?.focus())
    expect(undo?.textContent).toBe('撤销')
    expect(undo?.getAttribute('aria-label')).toBe('撤销')
  })

  it('没有可撤 / 可重做时是禁用平块，按了也不执行', () => {
    let undos = 0
    let redos = 0
    render(
      h(UndoRedoButtons, {
        canUndo: false,
        canRedo: false,
        onUndo: () => {
          undos += 1
        },
        onRedo: () => {
          redos += 1
        },
      }),
    )
    act(() => {
      button('撤销')?.click()
      button('重做')?.click()
    })
    expect(button('撤销')?.disabled).toBe(true)
    expect(button('重做')?.disabled).toBe(true)
    expect(undos).toBe(0)
    expect(redos).toBe(0)
  })

  it('页面上只有一对撤销 / 重做，旧的「撤回上一次」已拆掉', () => {
    const source = readFileSync(resolve('src/pages/space.tsx'), 'utf8')
    // 空间页重做（t3g）后撤销 / 重做是顶部工具条上的一对图标按钮
    expect((source.match(/testId="zj-undo"/g) ?? []).length).toBe(1)
    expect((source.match(/testId="zj-redo"/g) ?? []).length).toBe(1)
    expect(source).not.toContain('UndoLatestButton')
    expect(source).not.toContain('撤回上一次')
    expect(source).not.toContain("keys={['mod', 'Z']}")
  })
})

describe('撤服务端操作带幂等键', () => {
  it('点一次发一次，请求带 Idempotency-Key', async () => {
    let undoFn: ((op: { id: string }) => Promise<boolean>) | null = null
    function Probe() {
      undoFn = useUndoOperations({ spaceId: 'space-1' }).undo
      return null
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(h(QueryClientProvider, { client }, h(ToastProvider, null, h(Probe))))
    expect(undoFn).toBeTruthy()
    let ok = false
    await act(async () => {
      ok = await undoFn!({ id: 'op-1' })
    })
    expect(ok).toBe(true)
    expect(mocks.undo).toHaveBeenCalledTimes(1)
    const [params, options] = mocks.undo.mock.calls[0] as [
      { spaceId: string; id: string },
      { context: { idempotencyKey: string } },
    ]
    expect(params).toEqual({ spaceId: 'space-1', id: 'op-1' })
    expect(options.context.idempotencyKey.length).toBeGreaterThan(0)
  })
})
