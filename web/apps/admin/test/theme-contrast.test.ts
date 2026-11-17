import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * 三套主题的关键 token 对对比度：正文 ≥ 4.5:1，大字 / 图标 ≥ 3:1（WCAG 2.1 AA）。
 * 直接读 apps/admin/src/objects/tokens.css（后台 token 层），不依赖浏览器；
 * 以后改色板时这里会先红，不用等截图。
 */

const CSS = readFileSync(new URL('../src/objects/tokens.css', import.meta.url), 'utf8')

type Theme = 'light' | 'dark' | 'sepia'
type Rgba = { r: number; g: number; b: number; a: number; text: string }

function varsOf(selector: string): Map<string, string> {
  const at = CSS.indexOf(selector)
  if (at < 0) throw new Error(`tokens.css 里找不到 ${selector}`)
  const open = CSS.indexOf('{', at)
  const close = CSS.indexOf('\n}', open)
  const body = CSS.slice(open + 1, close).replace(/\/\*[\s\S]*?\*\//g, '')
  const out = new Map<string, string>()
  for (const m of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
    const name = m[1]
    const value = m[2]
    if (name && value) out.set(name, value.trim())
  }
  return out
}

const THEMES: Record<Theme, Map<string, string>> = {
  light: varsOf('html:root[data-theme="light"]'),
  dark: varsOf('html:root[data-theme="dark"]'),
  sepia: varsOf('html:root[data-theme="sepia"]'),
}

function resolve(theme: Theme, name: string, seen = 0): string {
  if (seen > 8) throw new Error(`变量循环引用：${name}`)
  const key = name.startsWith('zj-') ? name : `zj-${name}`
  const raw = THEMES[theme].get(key)
  if (raw === undefined) throw new Error(`${theme} 缺少 --${key}`)
  const ref = /^var\(--([\w-]+)\)$/.exec(raw.replace(/\s+/g, ''))
  return ref?.[1] ? resolve(theme, ref[1], seen + 1) : raw
}

function rgba(text: string): Rgba {
  const t = text.trim()
  const hex = /^#([0-9a-fA-F]{6})$/.exec(t)
  if (hex?.[1]) {
    const n = Number.parseInt(hex[1], 16)
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1, text: t }
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[/,]\s*([\d.]+))?\s*\)$/.exec(t)
  if (rgb) {
    return {
      r: Number(rgb[1]),
      g: Number(rgb[2]),
      b: Number(rgb[3]),
      a: rgb[4] === undefined ? 1 : Number(rgb[4]),
      text: t,
    }
  }
  throw new Error(`不认识的色值：${t}`)
}

const over = (fg: Rgba, bg: Rgba): Rgba => {
  if (fg.a >= 1) return fg
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
    text: fg.text,
  }
}

const lin = (v: number) => {
  const c = v / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
const lum = (c: Rgba) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)

function ratio(theme: Theme, fgName: string, bgName: string): number {
  const bg = rgba(resolve(theme, bgName))
  const fg = over(rgba(resolve(theme, fgName)), bg)
  const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

const TEXT_ROLES = ['text-primary', 'text-secondary', 'text-muted'] as const
const SURFACES = ['surface-page', 'surface-card', 'surface-raised', 'surface-sunken'] as const
const LABEL = { light: '浅色', dark: '深色', sepia: '护眼' } as const

const fmt = (n: number) => n.toFixed(2)

describe('三套主题的对比度（读 tokens.css 实际取值）', () => {
  for (const theme of Object.keys(THEMES) as Theme[]) {
    describe(LABEL[theme], () => {
      it('正文在主文字 / 次文字 / 弱文字 × 四种面上都 ≥ 4.5:1', () => {
        const bad: string[] = []
        for (const fg of TEXT_ROLES) {
          for (const bg of SURFACES) {
            const r = ratio(theme, fg, bg)
            if (r < 4.5) bad.push(`${fg} on ${bg} = ${fmt(r)}`)
          }
        }
        expect(bad, `${LABEL[theme]}：${bad.join('；')}`).toEqual([])
      })

      it('朱砂与状态色做正文时 ≥ 4.5:1', () => {
        const bad: string[] = []
        for (const fg of [
          'accent-primary',
          'status-success',
          'status-warning',
          'status-danger',
          'status-info',
        ]) {
          for (const bg of ['surface-page', 'surface-card'] as const) {
            const r = ratio(theme, fg, bg)
            if (r < 4.5) bad.push(`${fg} on ${bg} = ${fmt(r)}`)
          }
        }
        expect(bad, `${LABEL[theme]}：${bad.join('；')}`).toEqual([])
      })

      it('实心按钮的字 ≥ 4.5:1', () => {
        expect(ratio(theme, 'accent-on-fill', 'accent-fill')).toBeGreaterThanOrEqual(4.5)
        expect(ratio(theme, 'status-on-danger-fill', 'status-danger-fill')).toBeGreaterThanOrEqual(
          4.5,
        )
      })

      it('图标与图形记号（朱砂、状态色、选中线）≥ 3:1', () => {
        const bad: string[] = []
        for (const fg of [
          'accent-primary',
          'status-success',
          'status-warning',
          'status-danger',
          'status-info',
          'accent-secondary',
        ]) {
          for (const bg of ['surface-page', 'surface-raised'] as const) {
            const r = ratio(theme, fg, bg)
            if (r < 3) bad.push(`${fg} on ${bg} = ${fmt(r)}`)
          }
        }
        expect(bad, `${LABEL[theme]}：${bad.join('；')}`).toEqual([])
      })

      it('状态字与标签字叠在 page / card / raised 的浅底上 ≥ 4.5:1', () => {
        const tags = ['cinnabar', 'ochre', 'gamboge', 'malachite', 'azurite', 'sky', 'rouge', 'ink']
        const pairs: [string, string][] = [
          ...['success', 'warning', 'danger', 'info'].map(
            (s) => [`status-${s}`, `status-${s}-subtle`] as [string, string],
          ),
          ...tags.map((t) => [`tag-${t}-text`, `tag-${t}-bg`] as [string, string]),
        ]
        const bad: string[] = []
        for (const [fgName, bgName] of pairs) {
          for (const surface of ['surface-page', 'surface-card', 'surface-raised'] as const) {
            const base = rgba(resolve(theme, surface))
            const fill = over(rgba(resolve(theme, bgName)), base)
            const fg = over(rgba(resolve(theme, fgName)), fill)
            const [hi, lo] = [lum(fg), lum(fill)].sort((a, b) => b - a) as [number, number]
            const r = (hi + 0.05) / (lo + 0.05)
            if (r < 4.5) bad.push(`${fgName} on ${bgName} / ${surface} = ${fmt(r)}`)
          }
        }
        expect(bad, `${LABEL[theme]}：${bad.join('；')}`).toEqual([])
      })

      it('五种物件靠面阶分得开（任意两种面 ≥ 1.03:1）', () => {
        const steps = ['surface-page', 'surface-card', 'surface-raised', 'surface-sunken'] as const
        for (const a of steps) {
          for (const b of steps) {
            if (a >= b) continue
            expect(ratio(theme, a, b), `${a} vs ${b}`).toBeGreaterThanOrEqual(1.03)
          }
        }
      })
    })
  }

  it('图上点位与大屏同一套墨色，三主题不变', () => {
    const ink = [
      'map-poi',
      'map-poi-ring',
      'map-selected',
      'map-you-are-here',
      'map-device',
      'map-route',
      'map-highlight',
      // 组件层地图记号（概览小地图、MapMarker）也钉成同一套
      'map-marker-default-fill',
      'map-marker-default-ring',
      'map-marker-selected-fill',
      'map-marker-selected-ring',
      'map-marker-selected-halo',
      'map-marker-you-are-here-fill',
      'map-marker-you-are-here-ring',
      'map-marker-device-fill',
      'map-marker-device-ring',
      'map-marker-route-stroke',
    ] as const
    for (const key of ink) {
      const values = (Object.keys(THEMES) as Theme[]).map((t) => resolve(t, key))
      expect(new Set(values).size, `${key} 三主题应一致：${values.join(' / ')}`).toBe(1)
    }
  })

  it('打印与图片检视器的局部浅色主题也是浅色纸面', () => {
    // 局部 data-theme="light" 依赖这三条选择器同时存在（见 tokens.css 顶部说明）
    expect(CSS).toContain('html:root[data-theme="light"],')
    expect(CSS).toContain('[data-theme="light"] {')
    expect(CSS).toContain('[data-theme="dark"] {')
    expect(CSS).toContain('[data-theme="sepia"] {')
  })
})
