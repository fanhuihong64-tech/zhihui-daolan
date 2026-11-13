import type { RolloutTarget } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import { stageHint, TARGET_STAGE_LABEL, targetStage } from '../src/pages/release/labels.ts'

const base: RolloutTarget = {
  deviceId: 'd',
  deviceName: '东门导览屏',
  online: true,
  batch: 0,
  status: 'queued',
  progress: 0,
  bytes: 0,
  total: 0,
  via: null,
  errorCode: null,
  errorMessage: null,
  attempts: 1,
  updatedAt: '2026-11-13T00:00:00.000Z',
}

const at = (patch: Partial<RolloutTarget>): RolloutTarget => ({ ...base, ...patch })

describe('targetStage（下发页四档人话）', () => {
  it('没轮到的批次是「未轮到」', () => {
    expect(targetStage(at({ status: 'pending' }))).toBe('pending')
    expect(TARGET_STAGE_LABEL.pending).toBe('未轮到')
  })

  it('排队但没送达（多为离线）是「待送达」，送达或终端确认后是「已通知」', () => {
    expect(targetStage(at({ status: 'queued' }))).toBe('delivering')
    expect(targetStage(at({ status: 'queued', deliveredAt: '2026-11-13T00:00:01.000Z' }))).toBe(
      'notified',
    )
    expect(targetStage(at({ status: 'queued', notifiedAt: '2026-11-13T00:00:02.000Z' }))).toBe(
      'notified',
    )
    expect(targetStage(at({ status: 'queued', noticeShownAt: '2026-11-13T00:00:03.000Z' }))).toBe(
      'notified',
    )
  })

  it('下载、校验归「下载中」，等空闲与切换归「待切换」，完成归「已应用」', () => {
    expect(targetStage(at({ status: 'downloading' }))).toBe('downloading')
    expect(targetStage(at({ status: 'verifying' }))).toBe('downloading')
    expect(targetStage(at({ status: 'waiting_idle' }))).toBe('waiting')
    expect(targetStage(at({ status: 'switching' }))).toBe('waiting')
    expect(targetStage(at({ status: 'active' }))).toBe('active')
  })

  it('失败、取消、被接替照旧单列', () => {
    expect(targetStage(at({ status: 'failed' }))).toBe('failed')
    expect(targetStage(at({ status: 'cancelled' }))).toBe('cancelled')
    expect(targetStage(at({ status: 'superseded' }))).toBe('cancelled')
  })
})

describe('stageHint（一句话说明）', () => {
  it('离线且没送达，说明上线后才送达', () => {
    expect(stageHint(at({ status: 'queued', online: false }))).toBe('设备离线，上线后送达')
  })

  it('终端已显示提示时点明，其余不啰嗦', () => {
    expect(
      stageHint(
        at({
          status: 'queued',
          deliveredAt: '2026-11-13T00:00:01.000Z',
          noticeShownAt: '2026-11-13T00:00:02.000Z',
        }),
      ),
    ).toBe('终端已显示更新提示')
    expect(stageHint(at({ status: 'queued', online: true }))).toBeNull()
  })
})
