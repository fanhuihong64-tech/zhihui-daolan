import { uuidv7 } from '@zhijing/core'
import { describe, expect, it } from 'vitest'
import {
  cursorPageInputSchema,
  idempotencyKeySchema,
  idSchema,
  projectListInputSchema,
  projectSchema,
  timestampSchema,
} from '../src/index.js'

const sampleProject = () => ({
  id: uuidv7(),
  tenantId: uuidv7(),
  name: '示例展馆',
  code: 'CD-MUSEUM',
  kind: 'museum' as const,
  address: null,
  center: null,
  languages: ['zh' as const],
  timeZone: 'Asia/Shanghai',
  status: 'active' as const,
  shortName: null,
  hiddenDeviceTypes: [],
  createdAt: '2026-11-07T09:00:00.000Z',
  updatedAt: '2026-11-07T09:00:00.000Z',
  version: 0,
})

describe('契约级约定', () => {
  it('ID 只接受 UUIDv7', () => {
    expect(idSchema.safeParse(uuidv7()).success).toBe(true)
    expect(idSchema.safeParse('550e8400-e29b-41d4-a716-446655440000').success).toBe(false)
  })

  it('时间只接受 UTC（Z 结尾）', () => {
    expect(timestampSchema.safeParse('2026-11-07T09:00:00Z').success).toBe(true)
    expect(timestampSchema.safeParse('2026-11-07T17:00:00+08:00').success).toBe(false)
  })

  it('分页：limit 默认 20、上限 100', () => {
    expect(cursorPageInputSchema.parse({})).toEqual({ limit: 20 })
    expect(cursorPageInputSchema.safeParse({ limit: 101 }).success).toBe(false)
    expect(projectListInputSchema.parse({ limit: 5, status: 'draft' })).toEqual({
      limit: 5,
      status: 'draft',
    })
  })

  it('幂等键格式', () => {
    expect(idempotencyKeySchema.safeParse(uuidv7()).success).toBe(true)
    expect(idempotencyKeySchema.safeParse('短').success).toBe(false)
  })

  it('可编辑实体带非负整数 version', () => {
    expect(projectSchema.safeParse(sampleProject()).success).toBe(true)
    expect(projectSchema.safeParse({ ...sampleProject(), version: -1 }).success).toBe(false)
    expect(projectSchema.safeParse({ ...sampleProject(), version: undefined }).success).toBe(false)
  })
})
