// @vitest-environment jsdom
import type { SpaceOperation } from '@zhijing/contract'
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OperationsList, UndoLatestButton } from '../src/pages/space-editor/operations-panel.tsx'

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

const op = (patch: Partial<SpaceOperation> = {}): SpaceOperation => ({
  id: 'op-1',
  spaceId: 'space-1',
  batchId: 'batch-1',
  kind: 'poi_move',
  targetType: 'poi',
  targetIds: ['poi-1'],
  before: [{ id: 'poi-1', version: 1, name: { zh: '韶山烈士陵园' }, x: 1, y: 2 }],
  after: [{ id: 'poi-1', version: 2, name: { zh: '韶山烈士陵园' }, x: 3, y: 4 }],
  actorUserId: 'user-1',
  undoneAt: null,
  undoneBy: null,
  undoOf: null,
  createdAt: new Date().toISOString(),
  canUndo: true,
  undoBlockedReason: null,
  ...patch,
})

const button = (text: string) =>
  [...container.querySelectorAll('button')].find((el) => el.textContent?.includes(text))

describe('撤回列表的三种不可撤回状态', () => {
  it('已撤回：平标签，行尾没有按钮', () => {
    render(
      h(OperationsList, {
        items: [op({ canUndo: false, undoBlockedReason: 'already_undone' })],
        names: {},
        selfId: 'user-1',
        conflictIds: new Set<string>(),
        busyId: null,
        onUndo: () => {},
      }),
    )
    expect(container.textContent).toContain('挪了点位「韶山烈士陵园」')
    expect(container.textContent).toContain('我')
    expect(container.textContent).toContain('已撤回')
    expect(button('撤回这次')).toBeUndefined()
  })

  it('冲突：按钮是禁用形状，行内一句「之后又被改过」，行描朱砂', () => {
    render(
      h(OperationsList, {
        items: [op({ canUndo: false, undoBlockedReason: 'conflict' })],
        names: {},
        selfId: 'user-1',
        conflictIds: new Set(['op-1']),
        busyId: null,
        onUndo: () => {},
      }),
    )
    expect(button('撤回这次')?.disabled).toBe(true)
    expect(container.textContent).toContain('之后又被改过')
    expect(container.querySelector('[data-conflict]')).toBeTruthy()
  })

  it('撤回记录（superseded）：不出按钮也不出标签', () => {
    render(
      h(OperationsList, {
        items: [op({ kind: 'undo', canUndo: false, undoBlockedReason: 'superseded' })],
        names: {},
        selfId: 'user-1',
        conflictIds: new Set<string>(),
        busyId: null,
        onUndo: () => {},
      }),
    )
    expect(container.textContent).toContain('撤回了一次改动')
    expect(button('撤回这次')).toBeUndefined()
    expect(container.textContent).not.toContain('已撤回')
  })

  it('能撤回的行有「撤回这次」，按一次回调一次', () => {
    let called = 0
    render(
      h(OperationsList, {
        items: [op()],
        names: {},
        selfId: 'user-1',
        conflictIds: new Set<string>(),
        busyId: null,
        onUndo: () => {
          called += 1
        },
      }),
    )
    act(() => button('撤回这次')?.click())
    expect(called).toBe(1)
  })

  it('空列表就是一句说明，不放按钮', () => {
    render(
      h(OperationsList, {
        items: [],
        names: {},
        selfId: 'user-1',
        conflictIds: new Set<string>(),
        busyId: null,
        onUndo: () => {},
      }),
    )
    expect(container.textContent).toContain('还没有可撤回的改动')
    expect(container.textContent).toContain('挪动点位或设备位后会出现在这里')
    expect(container.querySelector('button')).toBeNull()
  })
})

describe('顶栏「撤回上一次」的形状', () => {
  it('没有可撤回的操作时禁用，不解释', () => {
    render(h(UndoLatestButton, { enabled: false, busy: false, onPress: () => {} }))
    const el = button('撤回上一次')
    expect(el?.disabled).toBe(true)
    expect(container.textContent).toBe('撤回上一次')
  })

  it('有可撤回的操作时能按', () => {
    let called = 0
    render(
      h(UndoLatestButton, {
        enabled: true,
        busy: false,
        onPress: () => {
          called += 1
        },
      }),
    )
    const el = button('撤回上一次')
    expect(el?.disabled).toBe(false)
    act(() => el?.click())
    expect(called).toBe(1)
  })
})
