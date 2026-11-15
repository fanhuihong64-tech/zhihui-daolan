import { describe, expect, it } from 'vitest'
import { contrastRatio, darkenToContrast, isHexColor, relativeLuminance } from '../src/color.js'

describe('颜色对比度（WCAG 2.x）', () => {
  it('黑白 21:1、同色 1:1，与顺序无关', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBe(21)
    expect(contrastRatio('#FFFFFF', '#000000')).toBe(21)
    expect(contrastRatio('#2B5F92', '#2b5f92')).toBe(1)
    expect(relativeLuminance('#FFFFFF')).toBe(1)
  })

  it('朱砂 cinnabar.600 上的白字达标，cinnabar.400 不达标', () => {
    expect(contrastRatio('#B4412A', '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio('#DB6848', '#FFFFFF')).toBeLessThan(4.5)
  })

  it('加深到达标：同色相、刚好过线；已达标原样返回（大写）', () => {
    const out = darkenToContrast('#E8A33D')
    expect(contrastRatio(out, '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(out, '#FFFFFF')).toBeLessThan(5)
    expect(darkenToContrast('#2b5f92')).toBe('#2B5F92')
    expect(isHexColor(out)).toBe(true)
    expect(isHexColor('#fff')).toBe(false)
  })
})
