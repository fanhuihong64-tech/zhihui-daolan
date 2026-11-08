import { describe, expect, it } from 'vitest'
import { formatSeconds, waitedSeconds } from '../src/pages/assist/format.ts'

describe('求助时长', () => {
  it('秒、分秒、时分三档；负数按 0', () => {
    expect(formatSeconds(0)).toBe('0 秒')
    expect(formatSeconds(45.8)).toBe('45 秒')
    expect(formatSeconds(65)).toBe('1 分 05 秒')
    expect(formatSeconds(3600 + 600)).toBe('1 小时 10 分')
    expect(formatSeconds(-3)).toBe('0 秒')
  })

  it('已等多久从后台收到算', () => {
    const receivedAt = '2026-11-09T00:00:00.000Z'
    expect(waitedSeconds({ receivedAt }, Date.parse(receivedAt) + 90_000)).toBe(90)
  })
})
