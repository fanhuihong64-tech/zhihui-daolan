import { describe, expect, it } from 'vitest'
import { composite, contrast, contrastChecks } from '../scripts/lib/contrast.ts'
import { buildModel, parseHex } from '../scripts/lib/model.ts'

const model = buildModel()
const checks = contrastChecks(model)

describe('对比度工具', () => {
  it('黑白 21:1，同色 1:1', () => {
    expect(contrast(parseHex('#000000'), parseHex('#FFFFFF'))).toBeCloseTo(21, 5)
    expect(contrast(parseHex('#777777'), parseHex('#777777'))).toBeCloseTo(1, 5)
  })

  it('半透明色先叠加再计算', () => {
    const half = { ...parseHex('#000000'), a: 0.5 }
    expect(composite(half, parseHex('#FFFFFF'))).toEqual({ r: 128, g: 128, b: 128, a: 1 })
  })
})

describe('墨白配色对比度（WCAG AA）', () => {
  it.each(
    checks.map(
      (c) => [`${c.theme} · ${c.fg} on ${c.bg}${c.over ? `（叠在 ${c.over}）` : ''}`, c] as const,
    ),
  )('%s', (_, c) => {
    expect(c.ratio, `${c.note}：${c.ratio.toFixed(2)} < ${c.min}`).toBeGreaterThanOrEqual(c.min)
  })

  it('清单覆盖主/次/弱文字 × 四种面 × 两套主题，以及朱砂上的白字', () => {
    for (const fg of ['text.primary', 'text.secondary', 'text.muted']) {
      for (const theme of ['light', 'dark']) {
        expect(checks.filter((c) => c.fg === fg && c.theme === theme && !c.over)).toHaveLength(4)
      }
    }
    expect(checks.filter((c) => c.fg === 'accent.onFill' && c.bg === 'accent.fill')).toHaveLength(2)
  })
})
