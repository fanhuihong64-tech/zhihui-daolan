import { describe, expect, it } from 'vitest'
import {
  fingerprintRequest,
  generateIdempotencyKey,
  IDEMPOTENCY_HEADER,
  IDEMPOTENCY_TTL_SECONDS,
  idempotencyScope,
  isValidIdempotencyKey,
  stableStringify,
} from '../src/index.js'

describe('幂等键', () => {
  it('约定常量', () => {
    expect(IDEMPOTENCY_HEADER).toBe('Idempotency-Key')
    expect(IDEMPOTENCY_TTL_SECONDS).toBe(86_400)
  })

  it('生成的键合法且不重复', () => {
    const a = generateIdempotencyKey()
    const b = generateIdempotencyKey()
    expect(isValidIdempotencyKey(a)).toBe(true)
    expect(a).not.toBe(b)
  })

  it('校验长度与字符集', () => {
    expect(isValidIdempotencyKey('short')).toBe(false)
    expect(isValidIdempotencyKey('x'.repeat(129))).toBe(false)
    expect(isValidIdempotencyKey('含中文的键名字很长很长')).toBe(false)
    expect(isValidIdempotencyKey('order:2026-11-07.abc_1')).toBe(true)
  })

  it('作用域按租户与操作隔离', () => {
    expect(idempotencyScope({ tenantId: 't1', operation: 'project.create', key: 'k' })).toBe(
      't1:project.create:k',
    )
  })

  it('稳定序列化与键顺序无关', () => {
    expect(stableStringify({ b: 1, a: [{ d: 2, c: 3 }], u: undefined })).toBe(
      '{"a":[{"c":3,"d":2}],"b":1}',
    )
  })

  it('同内容同指纹，不同内容或不同操作不同指纹', async () => {
    const a = await fingerprintRequest('project.create', { name: '一号馆', tags: ['a'] })
    const b = await fingerprintRequest('project.create', { tags: ['a'], name: '一号馆' })
    const c = await fingerprintRequest('project.create', { name: '二号馆', tags: ['a'] })
    const d = await fingerprintRequest('project.update', { name: '一号馆', tags: ['a'] })
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).not.toBe(d)
  })
})
