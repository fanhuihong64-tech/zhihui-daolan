import { describe, expect, it } from 'vitest'
import {
  deviceMessageTypeSchema,
  deviceRolloutNoticeShownSchema,
  rolloutNoticePayloadSchema,
  updateContentParamsSchema,
} from '../src/index.js'

const sha = 'a'.repeat(64)
const oldParams = {
  releaseId: 'r1',
  rolloutId: 'o1',
  releaseSeq: 3,
  contentHash: sha,
  full: { url: 'https://example.com/full.zip', size: 1000, sha256: sha },
  deltas: [],
  switchWhen: 'immediate',
  maxBytesPerSecond: null,
}

describe('B3-5 下发即通知（只加可选字段）', () => {
  it('老的 updateContent 参数不带 notice 照样能解析（旧后台 / 旧终端兼容）', () => {
    const parsed = updateContentParamsSchema.safeParse(oldParams)
    expect(parsed.success).toBe(true)
  })

  it('notice 是可选字段，带上时字段齐全', () => {
    const parsed = updateContentParamsSchema.safeParse({
      ...oldParams,
      notice: {
        kind: 'customize',
        versionLabel: 'ZJ1.1',
        estimatedBytes: 120_000,
        title: '有新内容正在更新',
        quiet: false,
      },
    })
    expect(parsed.success).toBe(true)
  })

  it('notice 种类只认约定的五种', () => {
    const notice = {
      kind: 'unknown',
      versionLabel: 'ZJ1.1',
      estimatedBytes: 1,
      title: '有新内容正在更新',
      quiet: false,
    }
    expect(updateContentParamsSchema.safeParse({ ...oldParams, notice }).success).toBe(false)
  })

  it('rollout.notice 是已知消息类型，payload 字段齐全且 batch 从 0 起', () => {
    expect(deviceMessageTypeSchema.options).toContain('rollout.notice')
    const payload = {
      rolloutId: '0193b0a0-0000-7000-8000-000000000000',
      releaseSeq: 3,
      versionLabel: 'ZJ1.3',
      kind: 'content',
      estimatedBytes: 10_000_000,
      batch: 0,
      expectedStartAt: null,
      title: '有新内容正在更新',
      quiet: false,
    }
    expect(rolloutNoticePayloadSchema.safeParse(payload).success).toBe(true)
    expect(rolloutNoticePayloadSchema.safeParse({ ...payload, batch: -1 }).success).toBe(false)
  })

  it('终端回执事件：rollout_notice_shown 的 data 只认 rolloutId', () => {
    const id = '0193b0a0-0000-7000-8000-000000000000'
    expect(deviceRolloutNoticeShownSchema.safeParse({ rolloutId: id }).success).toBe(true)
    expect(deviceRolloutNoticeShownSchema.safeParse({}).success).toBe(false)
  })
})
