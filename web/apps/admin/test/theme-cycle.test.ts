import { describe, expect, it } from 'vitest'
import { nextTheme, THEME_CYCLE } from '../src/settings.ts'

describe('主题切换件的一按轮换', () => {
  it('太阳 → 叶子 → 月 → 太阳', () => {
    expect(THEME_CYCLE).toEqual(['light', 'sepia', 'dark'])
    expect(nextTheme('light', 'light')).toBe('sepia')
    expect(nextTheme('sepia', 'sepia')).toBe('dark')
    expect(nextTheme('dark', 'dark')).toBe('light')
  })

  it('从「跟随系统」出发时接着当前解析结果轮换', () => {
    expect(nextTheme('system', 'light')).toBe('sepia')
    expect(nextTheme('system', 'dark')).toBe('light')
    // 系统没有护眼档，解析结果只会是浅或深
    expect(nextTheme('system', 'sepia')).toBe('dark')
  })
})
