import { describe, expect, it } from 'vitest'
import {
  addDays,
  barRatio,
  dayInZone,
  formatDuration,
  formatRate,
  presetRange,
  validRange,
} from '../src/pages/insight-data.ts'

describe('insight-data', () => {
  it('dayInZone 按项目时区切日', () => {
    // UTC 2026-03-01 17:30 = 上海 2026-03-02 01:30 = 纽约 2026-03-01 12:30
    const now = new Date('2026-03-01T17:30:00.000Z')
    expect(dayInZone(now, 'Asia/Shanghai')).toBe('2026-03-02')
    expect(dayInZone(now, 'America/New_York')).toBe('2026-03-01')
  })

  it('addDays 跨月', () => {
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2026-02-28', 2)).toBe('2026-03-02')
  })

  it('presetRange 含起止两天', () => {
    const now = new Date('2026-03-10T02:00:00.000Z') // 上海 10:00，仍是 03-10
    expect(presetRange('today', 'Asia/Shanghai', now)).toEqual({
      from: '2026-03-10',
      to: '2026-03-10',
    })
    expect(presetRange('7d', 'Asia/Shanghai', now)).toEqual({
      from: '2026-03-04',
      to: '2026-03-10',
    })
    expect(presetRange('30d', 'Asia/Shanghai', now)).toEqual({
      from: '2026-02-09',
      to: '2026-03-10',
    })
  })

  it('validRange', () => {
    expect(validRange('2026-03-01', '2026-03-02')).toBe(true)
    expect(validRange('2026-03-02', '2026-03-01')).toBe(false)
    expect(validRange('2026-3-1', '2026-03-01')).toBe(false)
  })

  it('formatDuration 分档', () => {
    expect(formatDuration(null)).toBe('—')
    expect(formatDuration(0)).toBe('—')
    expect(formatDuration(45_000)).toBe('45 秒')
    expect(formatDuration(125_000)).toBe('2 分 5 秒')
    expect(formatDuration(7_200_000)).toBe('2 小时 0 分')
  })

  it('formatRate', () => {
    expect(formatRate(null)).toBe('—')
    expect(formatRate(0.5)).toBe('50.0%')
    expect(formatRate(1)).toBe('100.0%')
  })

  it('barRatio', () => {
    expect(barRatio(5, 10)).toBe(0.5)
    expect(barRatio(0, 10)).toBe(0)
    expect(barRatio(5, 0)).toBe(0)
  })
})
