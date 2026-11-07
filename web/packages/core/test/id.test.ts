import { describe, expect, it } from 'vitest'
import { isUuidV7, uuidV7Timestamp, uuidv7 } from '../src/index.js'

describe('uuidv7', () => {
  it('生成符合 RFC 9562 版本 7 与变体位的 ID', () => {
    const id = uuidv7()
    expect(isUuidV7(id)).toBe(true)
    expect(id[14]).toBe('7')
    expect(['8', '9', 'a', 'b']).toContain(id[19])
  })

  it('时间戳可以从 ID 中还原', () => {
    // 取一个晚于此前所有调用的时刻，避开单调保护
    const future = Date.now() + 3_600_000
    expect(uuidV7Timestamp(uuidv7(future))).toBe(future)
  })

  it('同一毫秒内连续生成严格递增且不重复（含计数器溢出）', () => {
    const now = Date.now() + 60_000
    const ids = Array.from({ length: 4200 }, () => uuidv7(now)) // > 4096，必然触发溢出
    expect(new Set(ids).size).toBe(ids.length)
    const sorted = [...ids].sort()
    expect(sorted).toEqual(ids)
  })

  it('时钟回拨时仍保持递增', () => {
    const later = Date.now() + 120_000
    const a = uuidv7(later)
    const b = uuidv7(later - 5000)
    expect(b > a).toBe(true)
  })

  it('isUuidV7 拒绝其他版本与非字符串', () => {
    expect(isUuidV7('550e8400-e29b-41d4-a716-446655440000')).toBe(false)
    expect(isUuidV7(42)).toBe(false)
    expect(uuidV7Timestamp('not-an-id')).toBeNull()
  })
})
