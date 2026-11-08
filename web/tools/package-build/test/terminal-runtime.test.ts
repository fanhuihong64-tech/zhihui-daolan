import { readFileSync, writeFileSync } from 'node:fs'
import { type PackageTerminalConfig, packageTerminalConfigSchema } from '@zhijing/contract'
import {
  DEFAULT_TERMINAL,
  fontMultiplier,
  powerOffAt,
  terminalRuntime,
  themeAt,
  volumeAt,
} from '@zhijing/pack'
import { describe, expect, it } from 'vitest'

/**
 * 终端定制运行规则测试向量（docs/内容包格式.md §5.3）：清单 / 设备层的 terminal 块 → 终端实际怎么用
 * （回落、模块顺序、界面语言、字体档）与按项目时区的时段规则（主题、音量、开关机）。
 * 文件与 android/core/src/test/resources/terminal-runtime-v1.json 同一份字节，Kotlin 侧 TerminalCustomizationTest 读那份。
 * 重新生成：UPDATE_VECTORS=1 pnpm --filter @zhijing/package-build test terminal-runtime，再复制到安卓测试资源。
 */
const FILE = new URL('./vectors/terminal-runtime-v1.json', import.meta.url)
const ANDROID = new URL(
  '../../../../android/core/src/test/resources/terminal-runtime-v1.json',
  import.meta.url,
)
const CUSTOM = new URL('./vectors/terminal-custom-v1.json', import.meta.url)

interface Case {
  name: string
  terminal: PackageTerminalConfig
  ctx: { languages: string[]; defaultLanguage: string; timeZone: string }
  /** 本地时刻（带偏移的 ISO 8601） */
  at: string[]
}

const LANGS = { languages: ['zh-Hans', 'en', 'ja', 'ko'], defaultLanguage: 'zh-Hans' }
const SH = 'Asia/Shanghai'
/** 2026-11-09 是周一；跨夜、周末、整点边界都取到 */
const DAY = [
  '2026-11-09T00:30:00+08:00',
  '2026-11-09T06:59:00+08:00',
  '2026-11-09T07:00:00+08:00',
  '2026-11-09T07:30:00+08:00',
  '2026-11-09T12:00:00+08:00',
  '2026-11-09T17:59:00+08:00',
  '2026-11-09T18:00:00+08:00',
  '2026-11-09T18:30:00+08:00',
  '2026-11-09T21:59:00+08:00',
  '2026-11-09T22:00:00+08:00',
  '2026-11-09T23:30:00+08:00',
  '2026-11-10T00:30:00+08:00',
  '2026-11-10T07:45:00+08:00',
  '2026-11-15T12:00:00+08:00',
  '2026-11-16T03:00:00+08:00',
]

function cases(): Case[] {
  const custom = JSON.parse(readFileSync(CUSTOM, 'utf8')) as {
    expected: {
      common: PackageTerminalConfig
      layers: Array<{ slotId: string; effective: PackageTerminalConfig }>
    }
  }
  const base = DEFAULT_TERMINAL
  return [
    // 旧版内容包：只有基础字段，扩展字段全部回落平台默认
    { name: 'base-only', terminal: base, ctx: { ...LANGS, timeZone: SH }, at: DAY },
    // 定制向量里每台设备位最终用的 terminal（后台合并的结果）
    {
      name: 'custom-common',
      terminal: custom.expected.common,
      ctx: { ...LANGS, timeZone: SH },
      at: DAY,
    },
    ...custom.expected.layers.map((l, i) => ({
      name: `custom-slot-${i + 1}`,
      terminal: l.effective,
      ctx: { ...LANGS, timeZone: SH },
      at: DAY,
    })),
    {
      // 浅色跨夜（20:00 起浅色到次日 06:00）、特大字、品牌色白字对比度不够（回落朱砂）、模块顺序有重复与缺项
      name: 'overnight-light',
      terminal: {
        ...base,
        brandColor: '#E6B24F',
        themeSchedule: { lightFrom: '20:00', darkFrom: '06:00' },
        fontScale: 'xlarge',
        moduleOrder: ['nearby', 'search', 'nearby', 'weather'],
        modules: { ...base.modules, weather: true, notices: true, time: false },
        attractHighlights: true,
        attractCarouselMs: 12_000,
        uiLanguages: ['en', 'fr', 'ja'],
        uiDefaultLanguage: 'ko',
        accessibility: { largeText: true, voice: true, highContrast: true, reachBand: false },
        sound: {
          keySound: false,
          otherPercent: 20,
          periods: [
            { from: '22:00', to: '07:00', percent: 0 },
            { from: '07:00', to: '12:00', percent: 70 },
            { from: '09:00', to: '18:00', percent: 90 },
            { from: '13:00', to: '13:00', percent: 100 },
          ],
        },
        power: { on: '20:00', off: '07:30', offWeekdays: [7] },
        guide: { enabled: true, persona: '小径', tone: 'lively', offline: 'hide' },
      },
      ctx: { ...LANGS, timeZone: SH },
      at: DAY,
    },
    {
      // 同一时刻换到别的项目时区（欧洲夏令时外）：时段按项目时区算，不按设备时区
      name: 'other-zone',
      terminal: {
        ...base,
        brandColor: '#2b5f92',
        themeSchedule: { lightFrom: '07:00', darkFrom: '18:30' },
        fontScale: 'large',
        sound: {
          keySound: true,
          otherPercent: 40,
          periods: [{ from: '08:00', to: '17:00', percent: 80 }],
        },
        power: { on: '07:30', off: '22:00', offWeekdays: [6, 7] },
      },
      ctx: { languages: [], defaultLanguage: 'en', timeZone: 'Europe/Berlin' },
      at: DAY,
    },
    {
      // 无效的时段与计划回落：浅深同一时刻 → 固定深色；开关机同一时刻 → 常开；全周都关 → 常开
      name: 'degenerate',
      terminal: {
        ...base,
        theme: 'light',
        themeSchedule: { lightFrom: '08:00', darkFrom: '08:00' },
        power: { on: '08:00', off: '08:00', offWeekdays: [] },
        uiLanguages: ['de'],
      },
      ctx: { ...LANGS, timeZone: SH },
      at: DAY.slice(0, 5),
    },
    {
      name: 'all-week-off',
      terminal: {
        ...base,
        power: { on: '07:00', off: '19:00', offWeekdays: [1, 2, 3, 4, 5, 6, 7] },
      },
      ctx: { languages: ['en'], defaultLanguage: 'zh-Hans', timeZone: SH },
      at: DAY.slice(0, 5),
    },
  ]
}

function compute(c: Case) {
  const rt = terminalRuntime(c.terminal, c.ctx)
  return {
    runtime: rt,
    fontMultiplier: fontMultiplier(rt, false),
    fontMultiplierLargeText: fontMultiplier(rt, true),
    at: c.at.map((iso) => {
      const ms = Date.parse(iso)
      return {
        at: iso,
        theme: themeAt(rt, ms, c.ctx.timeZone),
        volume: volumeAt(rt, ms, c.ctx.timeZone),
        powerOff: powerOffAt(rt, ms, c.ctx.timeZone),
      }
    }),
  }
}

function build() {
  return { cases: cases().map((c) => ({ ...c, expected: compute(c) })) }
}

describe('终端定制运行规则测试向量（Node ↔ Kotlin 对拍）', () => {
  if (process.env.UPDATE_VECTORS) writeFileSync(FILE, `${JSON.stringify(build(), null, 2)}\n`)
  const vector = JSON.parse(readFileSync(FILE, 'utf8')) as ReturnType<typeof build>

  it('重算结果与向量一致，Android 那份字节相同', () => {
    expect(vector).toEqual(JSON.parse(JSON.stringify(build())))
    expect(readFileSync(ANDROID).equals(readFileSync(FILE))).toBe(true)
    // 定制合并向量也给 Kotlin 一份（校验设备层选用规则）
    expect(
      readFileSync(
        new URL(
          '../../../../android/core/src/test/resources/terminal-custom-v1.json',
          import.meta.url,
        ),
      ).equals(readFileSync(CUSTOM)),
    ).toBe(true)
  })

  it('向量里每个 terminal 都符合清单契约', () => {
    for (const c of vector.cases)
      expect(packageTerminalConfigSchema.safeParse(c.terminal).success, c.name).toBe(true)
  })

  it('关键规则', () => {
    const by = (n: string) => {
      const c = vector.cases.find((x) => x.name === n)
      if (!c) throw new Error(n)
      return c.expected
    }
    const old = by('base-only')
    expect(old.runtime).toMatchObject({
      theme: { mode: 'dark' },
      fontScale: 'standard',
      modules: ['search', 'categories', 'nearby', 'time'],
      volume: null,
      power: null,
      keySound: true,
      attract: { highlights: false, carouselMs: 8000 },
    })
    const night = by('overnight-light')
    expect(night.runtime.brandColor).toBeNull()
    expect(night.runtime.modules).toEqual(['nearby', 'search', 'weather', 'categories', 'notices'])
    expect(night.runtime.languages).toEqual({ enabled: ['en', 'ja'], default: 'en' })
    expect(night.fontMultiplier).toBe(1.5)
    const at = (iso: string) => night.at.find((x) => x.at === iso)
    expect(at('2026-11-09T23:30:00+08:00')).toMatchObject({
      theme: 'light',
      volume: 0,
      powerOff: false,
    })
    expect(at('2026-11-09T12:00:00+08:00')).toMatchObject({
      theme: 'dark',
      volume: 90,
      powerOff: true,
    })
    // 周日不开机：周日 12:00 关；周一凌晨 03:00 也关（周日没开，就没有跨夜开着的那段）
    expect(at('2026-11-15T12:00:00+08:00')?.powerOff).toBe(true)
    expect(at('2026-11-16T03:00:00+08:00')?.powerOff).toBe(true)
    expect(by('other-zone').runtime.brandColor).toBe('#2B5F92')
    expect(by('degenerate').runtime).toMatchObject({ theme: { mode: 'light' }, power: null })
    expect(by('all-week-off').runtime.power).toBeNull()
  })
})
