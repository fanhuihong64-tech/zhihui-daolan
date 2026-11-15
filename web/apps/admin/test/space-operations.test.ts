// @vitest-environment jsdom

import type { RouteRecomputeRun, SpaceOperation } from '@zhijing/contract'
import { ORPCError } from '@zhijing/sdk'
import { describe, expect, it } from 'vitest'
import {
  actorLabel,
  conflictTargetIds,
  IdempotencyKeeper,
  isTypingTarget,
  latestUndoableOperation,
  operationTitle,
  operationUndoView,
  recomputeHint,
  relativeTime,
  undoShortcut,
  undoTarget,
} from '../src/pages/space-editor/operations.ts'

const op = (patch: Partial<SpaceOperation> = {}): SpaceOperation => ({
  id: 'op-1',
  spaceId: 'space-1',
  batchId: 'batch-1',
  kind: 'poi_move',
  targetType: 'poi',
  targetIds: ['poi-1'],
  before: [{ id: 'poi-1', version: 1, name: { zh: '韶山烈士陵园' }, x: 1, y: 2 }],
  after: [{ id: 'poi-1', version: 2, name: { zh: '韶山烈士陵园' }, x: 3, y: 4 }],
  actorUserId: 'user-a',
  undoneAt: null,
  undoneBy: null,
  undoOf: null,
  createdAt: '2026-11-15T02:00:00.000Z',
  canUndo: true,
  undoBlockedReason: null,
  ...patch,
})

describe('操作的人话', () => {
  it('单个挪点位带名字，批量只说数量', () => {
    expect(operationTitle(op())).toBe('挪了点位「韶山烈士陵园」')
    expect(
      operationTitle(
        op({
          kind: 'poi_batch_move',
          targetIds: ['a', 'b', 'c', 'd', 'e', 'f'],
        }),
      ),
    ).toBe('批量挪了 6 个点位')
  })

  it('设备位名字是字符串，也能读出来', () => {
    expect(
      operationTitle(
        op({
          kind: 'slot_move',
          targetType: 'slot',
          targetIds: ['slot-1'],
          before: [{ id: 'slot-1', version: 1, name: '东门导览屏' }],
          after: [{ id: 'slot-1', version: 2, name: '东门导览屏' }],
        }),
      ),
    ).toBe('挪了设备位「东门导览屏」')
  })

  it('撤回记录本身说「撤回了一次改动」', () => {
    expect(operationTitle(op({ kind: 'undo' }))).toBe('撤回了一次改动')
  })
})

describe('不可撤回的呈现', () => {
  it('已撤回：平标签，不出按钮', () => {
    expect(operationUndoView(op({ canUndo: false, undoBlockedReason: 'already_undone' }))).toEqual({
      action: 'none',
      tag: '已撤回',
    })
  })

  it('冲突：禁用形状 + 行内一句「之后又被改过」', () => {
    expect(operationUndoView(op({ canUndo: false, undoBlockedReason: 'conflict' }))).toEqual({
      action: 'blocked',
      note: '之后又被改过',
    })
  })

  it('撤回记录（superseded）不出按钮', () => {
    expect(operationUndoView(op({ canUndo: false, undoBlockedReason: 'superseded' }))).toEqual({
      action: 'none',
    })
  })

  it('没有设备位权限时给禁用形状与原因', () => {
    expect(operationUndoView(op({ canUndo: false, undoBlockedReason: 'forbidden' }))).toEqual({
      action: 'blocked',
      note: '没有设备位管理权限',
    })
  })

  it('能撤回时给按钮', () => {
    expect(operationUndoView(op())).toEqual({ action: 'undo' })
  })
})

describe('相对时间与操作人', () => {
  const now = new Date('2026-11-15T12:00:00.000Z').getTime()

  it('刚刚 / 分钟 / 小时 / 天', () => {
    expect(relativeTime('2026-11-15T11:59:40.000Z', now)).toBe('刚刚')
    expect(relativeTime('2026-11-15T11:40:00.000Z', now)).toBe('20 分钟前')
    expect(relativeTime('2026-11-15T09:00:00.000Z', now)).toBe('3 小时前')
    expect(relativeTime('2026-11-12T12:00:00.000Z', now)).toBe('3 天前')
  })

  it('自己写「我」，别人按名单，名单没有时不露 id', () => {
    expect(actorLabel('user-a', 'user-a', {})).toBe('我')
    expect(actorLabel('user-b', 'user-a', { 'user-b': '李敏' })).toBe('李敏')
    expect(actorLabel('user-c', 'user-a', {})).toBe('其他成员')
    expect(actorLabel(null, 'user-a', {})).toBe('系统')
  })
})

describe('撤回冲突与重算说明', () => {
  it('冲突错误带出 targetIds，用于地图高亮', () => {
    const error = new ORPCError('OPERATION_CONFLICT', {
      status: 409,
      data: { targetIds: ['poi-1', 'slot-2'] },
    })
    expect(conflictTargetIds(error)).toEqual(['poi-1', 'slot-2'])
  })

  it('其它错误不产生高亮', () => {
    expect(conflictTargetIds(new Error('network'))).toEqual([])
    expect(
      conflictTargetIds(new ORPCError('OPERATION_ALREADY_UNDONE', { status: 409, data: {} })),
    ).toEqual([])
  })

  const run = (patch: Partial<RouteRecomputeRun>): RouteRecomputeRun => ({
    id: 'run-1',
    spaceId: 'space-1',
    networkVersion: 1,
    trigger: 'poi_moved',
    status: 'ok',
    mode: 'incremental',
    affectedPairs: 12,
    totalPairs: 40,
    fallbackReason: null,
    changedNodes: 0,
    changedEdges: 0,
    reattached: 0,
    issues: 0,
    reachable: 39,
    total: 40,
    durationMs: 20,
    error: null,
    createdAt: '2026-11-15T02:00:00.000Z',
    ...patch,
  })

  it('增量只报受影响的条数，全量说原因，延后与失败各一句', () => {
    expect(recomputeHint(run({}))).toBe('只重算了 12 条（共 40 条）')
    expect(recomputeHint(run({ mode: 'full', fallbackReason: 'cache_stale' }))).toBe(
      '路网被直接改过，缓存对不上，整张路网重算',
    )
    expect(recomputeHint(run({ mode: 'full', fallbackReason: 'affected_too_many' }))).toBe(
      '改动影响面较大，整张路网重算',
    )
    expect(recomputeHint(run({ status: 'deferred' }))).toBe('编辑器正在改，保存后自动重算')
    expect(recomputeHint(run({ status: 'failed', error: 'boom' }))).toBe(
      '路网重算失败，稍后会自动再试',
    )
    expect(recomputeHint(null)).toBeNull()
  })
})

describe('快捷键走哪条撤销栈', () => {
  it('服务端最近一条可撤回操作：按 id 找到它，按钮据此写步骤名', () => {
    const first = op({ id: 'op-1' })
    const second = op({
      id: 'op-2',
      kind: 'slot_move',
      targetType: 'slot',
      targetIds: ['slot-1'],
      before: [{ id: 'slot-1', version: 1, name: '东门导览屏' }],
      after: [{ id: 'slot-1', version: 2, name: '东门导览屏' }],
    })
    const found = latestUndoableOperation([first, second], 'op-2')
    expect(found?.id).toBe('op-2')
    expect(operationTitle(found as SpaceOperation)).toBe('挪了设备位「东门导览屏」')
    expect(latestUndoableOperation([first], 'op-2')).toBeNull()
    expect(latestUndoableOperation([first], null)).toBeNull()
  })

  it('画路时先撤路网', () => {
    expect(undoTarget({ roadsActive: true, canLocalUndo: true, canServerUndo: true })).toBe('road')
  })

  it('本次会话有本地命令时先本地，否则撤回服务端最近一次', () => {
    expect(undoTarget({ roadsActive: false, canLocalUndo: true, canServerUndo: true })).toBe(
      'local',
    )
    expect(undoTarget({ roadsActive: false, canLocalUndo: false, canServerUndo: true })).toBe(
      'server',
    )
    expect(undoTarget({ roadsActive: false, canLocalUndo: false, canServerUndo: false })).toBe(
      'none',
    )
  })

  it('输入框里按 Ctrl+Z 不触发，页面上按才触发', () => {
    const input = document.createElement('input')
    const textarea = document.createElement('textarea')
    const body = document.createElement('div')
    document.body.append(input, textarea, body)
    expect(isTypingTarget(input)).toBe(true)
    expect(isTypingTarget(textarea)).toBe(true)
    expect(undoShortcut({ key: 'z', ctrlKey: true, target: input })).toBeNull()
    expect(undoShortcut({ key: 'z', metaKey: true, target: body })).toBe('undo')
    expect(undoShortcut({ key: 'Z', metaKey: true, shiftKey: true, target: body })).toBe('redo')
    expect(undoShortcut({ key: 'y', ctrlKey: true, target: body })).toBe('redo')
    input.remove()
    textarea.remove()
    body.remove()
  })
})

describe('幂等键复用', () => {
  it('同一个操作重试拿同一个键，成功后下一次是新键', () => {
    let n = 0
    const make = () => `key-${++n}`
    const keeper = new IdempotencyKeeper()
    expect(keeper.take('op-1', make)).toBe('key-1')
    expect(keeper.take('op-1', make)).toBe('key-1')
    keeper.finish()
    expect(keeper.take('op-1', make)).toBe('key-2')
  })

  it('换了操作就换键，不会把两次撤回当成一次', () => {
    let n = 0
    const make = () => `key-${++n}`
    const keeper = new IdempotencyKeeper()
    expect(keeper.take('op-1', make)).toBe('key-1')
    expect(keeper.take('op-2', make)).toBe('key-2')
  })
})
