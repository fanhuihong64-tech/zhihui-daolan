import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  AMBIENT_STOPS,
  contrastRatio,
  deltaE,
  parseHex,
  type Rgb,
  sampleAmbient,
} from '../src/shell/ambient.ts'

/**
 * 时段底色（三·③）的底线，口径与 theme-contrast 一致：
 * - 三套主题的四锚点与页面底色差 ≤ 6（ΔE*ab），一天里的最大色差也不超过 6，不抢内容；
 * - 相邻小时的变化很小（≤ 1.5），背景是「慢慢挪」而不是整点跳一下；
 * - 正文三档在三主题、任意时刻都 ≥ 4.5:1（取纸面与顶部提亮两头里更差的那个）；
 * - 深色/护眼夜里比白天暗，不刺眼。
 * 直接读 token 层与源码里的同一段算术，改色板时这里先红。
 */

const CSS = readFileSync(new URL('../src/objects/tokens.css', import.meta.url), 'utf8')
const LAYOUT = readFileSync(new URL('../src/objects/layout.css', import.meta.url), 'utf8')

type Theme = 'light' | 'dark' | 'sepia'
type Vars = Map<string, string>

function varsOf(selector: string): Vars {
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

const THEMES: Record<Theme, Vars> = {
  light: varsOf('html:root[data-theme="light"]'),
  dark: varsOf('html:root[data-theme="dark"]'),
  sepia: varsOf('html:root[data-theme="sepia"]'),
}
const ROOT = varsOf(':root {')
const LABEL: Record<Theme, string> = { light: '浅色', dark: '深色', sepia: '护眼' }

function resolve(theme: Theme, name: string, seen = 0): string {
  if (seen > 8) throw new Error(`变量循环引用：${name}`)
  const key = name.startsWith('zj-') ? name : `zj-${name}`
  const raw = THEMES[theme].get(key) ?? ROOT.get(key)
  if (raw === undefined) throw new Error(`${theme} 缺少 --${key}`)
  const ref = /^var\(--([\w-]+)\)$/.exec(raw.replace(/\s+/g, ''))
  return ref?.[1] ? resolve(theme, ref[1], seen + 1) : raw
}

function color(theme: Theme, name: string): Rgb {
  const parsed = parseHex(resolve(theme, name))
  if (!parsed) throw new Error(`${theme} 的 --zj-${name} 不是六位十六进制：${resolve(theme, name)}`)
  return parsed
}

const liftOf = (theme: Theme): number => {
  const raw = ROOT.get('zj-ambient-lift')
  if (raw === undefined) throw new Error('缺少 --zj-ambient-lift')
  const n = Number.parseFloat(raw)
  if (!Number.isFinite(n)) throw new Error(`--zj-ambient-lift 解析不了：${raw}`)
  return n
}

function stopsOf(theme: Theme) {
  return AMBIENT_STOPS.map((s) => ({ hour: s.hour, color: color(theme, `ambient-${s.name}`) }))
}

function sample(theme: Theme, minute: number) {
  const out = sampleAmbient(stopsOf(theme), minute, liftOf(theme))
  if (!out) throw new Error(`${theme} 的时段锚点不足`)
  return out
}

const fmt = (n: number) => n.toFixed(2)

describe('时段底色：三套主题、四个锚点', () => {
  for (const theme of Object.keys(THEMES) as Theme[]) {
    describe(LABEL[theme], () => {
      it('每个锚点与页面底色差 ≤ 6（ΔE），一天里的最大色差也 ≤ 6', () => {
        const base = color(theme, 'surface-page')
        const stops = stopsOf(theme)
        const bad: string[] = []
        for (const [i, stop] of stops.entries()) {
          const d = deltaE(stop.color, base)
          if (d > 6) bad.push(`${AMBIENT_STOPS[i]?.name} ${fmt(d)}`)
        }
        expect(bad, `${LABEL[theme]}：锚点偏离页底 ${bad.join('、')}`).toEqual([])

        let max = 0
        for (const a of stops) for (const b of stops) max = Math.max(max, deltaE(a.color, b.color))
        expect(max, `${LABEL[theme]}：一天里最大色差 ${fmt(max)}`).toBeLessThanOrEqual(6)
      })

      it('相邻时刻的变化很小：每小时 ΔE ≤ 1.5，每分钟 ≤ 0.05', () => {
        let maxHour = 0
        for (let h = 0; h < 24; h += 1) {
          const a = sample(theme, h * 60).page
          const b = sample(theme, ((h + 1) % 24) * 60).page
          maxHour = Math.max(maxHour, deltaE(a, b))
        }
        expect(maxHour, `${LABEL[theme]}：相邻小时最大色差 ${fmt(maxHour)}`).toBeLessThanOrEqual(
          1.5,
        )

        let maxMinute = 0
        for (let m = 0; m < 1440; m += 7) {
          const a = sample(theme, m).page
          const b = sample(theme, m + 1).page
          maxMinute = Math.max(maxMinute, deltaE(a, b))
        }
        expect(maxMinute).toBeLessThanOrEqual(0.05)
      })

      it('正文三档在任意时刻（纸面与顶部两头）都 ≥ 4.5:1', () => {
        const inks = ['text-primary', 'text-secondary', 'text-muted'] as const
        const bad: string[] = []
        for (let h = 0; h < 24; h += 1) {
          for (const minute of [0, 30]) {
            const s = sample(theme, h * 60 + minute)
            for (const ink of inks) {
              const fg = color(theme, ink)
              for (const [where, bg] of [
                ['纸面', s.page],
                ['顶部', s.top],
              ] as const) {
                const r = contrastRatio(fg, bg)
                if (r < 4.5)
                  bad.push(`${String(h).padStart(2, '0')}:${minute} ${ink} on ${where} ${fmt(r)}`)
              }
            }
          }
        }
        expect(bad, `${LABEL[theme]}：${bad.join('；')}`).toEqual([])
      })
    })
  }

  it('深色与护眼夜里不比白天亮（夜里不刺眼）', () => {
    for (const theme of ['dark', 'sepia'] as const) {
      const night = sample(theme, 22 * 60).page
      const noon = sample(theme, 12 * 60).page
      const lum = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
      expect(lum(night), `${LABEL[theme]}：夜里比正午亮`).toBeLessThanOrEqual(lum(noon))
    }
  })

  it('顶部提亮系数在 0–5% 之间（只是纸面柔光）', () => {
    for (const theme of Object.keys(THEMES) as Theme[]) {
      const lift = liftOf(theme)
      expect(lift).toBeGreaterThan(0)
      expect(lift).toBeLessThanOrEqual(0.05)
    }
  })

  it('外壳底色读这套变量，减弱动效时退回纯纸面', () => {
    expect(LAYOUT).toContain('var(--zj-ambient-page')
    expect(LAYOUT).toContain('var(--zj-ambient-top')
    expect(LAYOUT).toMatch(
      /\[data-motion="reduce"\][^{]*\.zj-shell[^{]*\{[^}]*background-image:\s*none/,
    )
    expect(LAYOUT).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.zj-shell\s*\{[^}]*background-image:\s*none/,
    )
  })
})
