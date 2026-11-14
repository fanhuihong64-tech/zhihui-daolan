import { describe, expect, it } from 'vitest'
import {
  contract,
  routeNetwork,
  routeRecomputeRunSchema,
  spaceOperation,
  spaceOperationSchema,
  spaceOperationUndoResultSchema,
  ttsJobSchema,
  voiceEstimateSchema,
  voiceScopeSchema,
} from '../src/index.js'

const id = '0190f5d2-6c3a-7b1e-8f00-000000000001'
const other = '0190f5d2-6c3a-7b1e-8f00-000000000002'
const now = new Date().toISOString()

describe('二期 2C：增量重算 / 操作记录 / 批量语音 契约', () => {
  it('重算记录：增量与全量都能解析，统计字段可选兼容旧记录', () => {
    const base = {
      id,
      spaceId: id,
      networkVersion: 3,
      trigger: 'poi_moved',
      status: 'ok',
      changedNodes: 1,
      changedEdges: 1,
      reattached: 1,
      issues: 0,
      reachable: 4,
      total: 5,
      durationMs: 12,
      error: null,
      createdAt: now,
    }
    expect(
      routeRecomputeRunSchema.parse({
        ...base,
        mode: 'incremental',
        affectedPairs: 2,
        totalPairs: 5,
        fallbackReason: null,
      }),
    ).toMatchObject({ mode: 'incremental', affectedPairs: 2 })
    expect(
      routeRecomputeRunSchema.parse({
        ...base,
        mode: 'full',
        affectedPairs: 5,
        totalPairs: 5,
        fallbackReason: 'affected_too_many',
      }).fallbackReason,
    ).toBe('affected_too_many')
    expect(() => routeRecomputeRunSchema.parse({ ...base, mode: 'partial' })).toThrow()
    expect(routeNetwork.recomputeRuns['~orpc'].meta.permission).toBe('space.route.read')
  })

  it('操作记录：批量一条、可撤回判断、撤回结果形状', () => {
    const op = {
      id,
      spaceId: id,
      batchId: other,
      kind: 'poi_batch_move',
      targetType: 'poi',
      targetIds: [id, other],
      before: [{ id, version: 1, x: 10, y: 20 }],
      after: [{ id, version: 2, x: 30, y: 40 }],
      actorUserId: id,
      undoneAt: null,
      undoneBy: null,
      undoOf: null,
      createdAt: now,
      canUndo: true,
      undoBlockedReason: null,
    }
    const parsed = spaceOperationSchema.parse(op)
    expect(parsed.targetIds).toHaveLength(2)
    expect(() => spaceOperationSchema.parse({ ...op, kind: 'poi_paint' })).toThrow()
    expect(() => spaceOperationSchema.parse({ ...op, undoBlockedReason: 'later' })).toThrow()
    // 没有设备位管理权限：条目仍可见，但不能撤回
    expect(
      spaceOperationSchema.parse({
        ...op,
        targetType: 'slot',
        undoBlockedReason: 'forbidden',
        canUndo: false,
      }),
    ).toMatchObject({ targetType: 'slot', canUndo: false, undoBlockedReason: 'forbidden' })
    expect(
      spaceOperationUndoResultSchema.parse({
        operation: { ...op, undoneAt: now, canUndo: false, undoBlockedReason: 'already_undone' },
        undo: { ...op, kind: 'undo', undoOf: id, canUndo: false },
        restored: { poiIds: [id], slotIds: [] },
      }),
    ).toMatchObject({ restored: { poiIds: [id] } })
  })

  it('撤回接口：同一权限点、写接口幂等、错误码齐全', () => {
    expect(spaceOperation.undo['~orpc'].meta).toMatchObject({
      permission: 'space.poi.create',
      idempotent: true,
    })
    expect(spaceOperation.undoLatest['~orpc'].meta).toMatchObject({
      permission: 'space.poi.create',
      idempotent: true,
    })
    expect(spaceOperation.list['~orpc'].meta.permission).toBe('space.poi.read')
    expect(contract.spaceOperation).toBe(spaceOperation)
    const errors = spaceOperation.undo['~orpc'].errorMap
    expect(Object.keys(errors)).toEqual(
      expect.arrayContaining([
        'OPERATION_NOT_FOUND',
        'OPERATION_ALREADY_UNDONE',
        'OPERATION_CONFLICT',
      ]),
    )
  })

  it('语音范围：可按单个对象、多选或整个位置提交，空间可选', () => {
    expect(voiceScopeSchema.parse({ projectId: id, mode: 'selected', poiIds: [id] })).toMatchObject(
      { poiIds: [id] },
    )
    expect(voiceScopeSchema.parse({ projectId: id, mode: 'all', spaceId: id })).toMatchObject({
      spaceId: id,
    })
    expect(() => voiceScopeSchema.parse({ projectId: 'not-a-uuid', mode: 'all' })).toThrow()
  })

  it('语音估算与批次：跳过数、取消 / 重试标记都在', () => {
    const estimate = {
      items: 10,
      toSynthesize: 7,
      deduped: 3,
      skipped: 3,
      chars: 1200,
      usedChars: 0,
      provider: 'edge-readaloud',
    }
    expect(voiceEstimateSchema.parse(estimate).skipped).toBe(3)
    const job = {
      id,
      projectId: id,
      provider: 'edge-readaloud',
      status: 'running',
      total: 10,
      done: 5,
      skipped: 1,
      failed: 1,
      charsEstimated: 1200,
      charsBilled: 600,
      createdAt: now,
      finishedAt: null,
      cancelledAt: null,
      lastRetriedAt: null,
      cancellable: true,
      retryable: true,
      failures: [{ poiTextId: id, format: 'opus', errorKey: 'TTS_PROVIDER_DOWN' }],
      byLang: [{ lang: 'en', total: 10, done: 5, skipped: 1, failed: 1 }],
      poiIds: null,
    }
    expect(ttsJobSchema.parse(job)).toMatchObject({ cancellable: true, retryable: true })
    expect(ttsJobSchema.parse({ ...job, status: 'cancelled' }).status).toBe('cancelled')
    expect(contract.voice.cancel['~orpc'].meta).toMatchObject({
      permission: 'content.voice.generate',
      idempotent: true,
    })
    expect(contract.voice.retryFailed['~orpc'].meta).toMatchObject({
      permission: 'content.voice.generate',
      idempotent: true,
    })
  })
})
