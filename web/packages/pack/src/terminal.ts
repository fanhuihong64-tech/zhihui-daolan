/**
 * 终端定制的运行规则（docs/内容包格式.md §5.3、终端体验设计 §12.3）：终端拿到的是发布时已合并好的完整 terminal 块
 * （设备层有就整体用设备层的，见 select.ts 的 pickTerminal），这里只做「怎么用」：
 *
 * - 回落：可选扩展字段缺省、或值不合法（时刻写错、品牌色不是 #RRGGBB 或白字对比度不到 4.5:1、时长越界）时回落平台默认；
 * - 首页模块：按 moduleOrder 排（去重、未知键丢掉、漏掉的按内置顺序补在后面），再按 modules 开关过滤；
 * - 界面语言：uiLanguages 只取清单 languages 里有的；默认语言 uiDefaultLanguage → 清单默认 → 第一个；
 * - 时段类（主题、音量、开关机）按项目时区的本地时刻算，不依赖网络。
 *
 * 安卓终端 core/customize/TerminalCustomization.kt 逐条照抄，两边用测试向量 terminal-runtime-v1.json 对拍。
 */

import type { PackageTerminalConfig } from '@zhijing/contract'
import { contrastRatio, isHexColor } from '@zhijing/core'

export const TERMINAL_MODULE_ORDER = [
  'search',
  'categories',
  'nearby',
  'routes',
  'time',
  'weather',
  'notices',
] as const
export type TerminalModule = (typeof TERMINAL_MODULE_ORDER)[number]

/** 字体档倍数：在物理尺寸字号系数之上再乘 */
export const FONT_SCALE_MULTIPLIER = { standard: 1, large: 1.25, xlarge: 1.5 } as const
export type TerminalFontScale = keyof typeof FONT_SCALE_MULTIPLIER

/** 主操作按钮上是白字：品牌色对白字至少 4.5:1，不到就回落朱砂 */
export const TERMINAL_BRAND_MIN_CONTRAST = 4.5

export interface TerminalVolumePeriod {
  from: string
  to: string
  percent: number
}

export interface TerminalRuntime {
  /** timed 时按 lightFrom / darkFrom 切换；否则固定 */
  theme: { mode: 'dark' | 'light' | 'timed'; lightFrom: string | null; darkFrom: string | null }
  /** 合格的品牌色（大写 #RRGGBB）；null = 朱砂 */
  brandColor: string | null
  fontScale: TerminalFontScale
  layoutPortrait: 'map' | 'large' | 'list'
  layoutLandscape: 'map' | 'large' | 'list'
  /** 开着的首页模块，按显示顺序 */
  modules: TerminalModule[]
  /** 首页分类键（顺序即显示顺序；名称与图标照内容包） */
  categories: string[]
  attract: { mode: 'drift' | 'still'; driftMs: number; highlights: boolean; carouselMs: number }
  idle: { homeSeconds: number; attractSeconds: number }
  languages: { enabled: string[]; default: string }
  accessibility: { largeText: boolean; voice: boolean; highContrast: boolean; reachBand: boolean }
  keySound: boolean
  /** 按时段音量；null = 内容包没给声音设置，终端不动系统音量 */
  volume: { otherPercent: number; periods: TerminalVolumePeriod[] } | null
  /** 开关机计划（项目时区）；null = 常开 */
  power: { on: string; off: string; offWeekdays: number[] } | null
  guide: {
    enabled: boolean
    persona: string
    tone: 'warm' | 'formal' | 'lively'
    offline: 'local' | 'hide'
  }
}

const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/
const validTime = (v: string | null | undefined): v is string => !!v && HHMM.test(v)
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
const intIn = (v: number | null | undefined, min: number, max: number, fallback: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback

/** 平台默认（与 contract 的 PLATFORM_CUSTOMIZATION 一致） */
export const TERMINAL_RUNTIME_DEFAULTS = {
  lightFrom: '07:00',
  darkFrom: '18:30',
  driftMs: 50_000,
  carouselMs: 8_000,
  homeSeconds: 60,
  attractSeconds: 180,
  persona: '导览员',
} as const

export function brandColorOf(value: string | null | undefined): string | null {
  if (!value || !isHexColor(value)) return null
  return contrastRatio(value, '#FFFFFF') >= TERMINAL_BRAND_MIN_CONTRAST ? value.toUpperCase() : null
}

export function moduleOrderOf(t: PackageTerminalConfig): TerminalModule[] {
  const known = new Set<string>(TERMINAL_MODULE_ORDER)
  const order: TerminalModule[] = []
  for (const k of t.moduleOrder ?? [])
    if (known.has(k) && !order.includes(k as TerminalModule)) order.push(k as TerminalModule)
  for (const k of TERMINAL_MODULE_ORDER) if (!order.includes(k)) order.push(k)
  return order.filter((k) => t.modules[k] === true)
}

export function terminalRuntime(
  t: PackageTerminalConfig,
  ctx: { languages: readonly string[]; defaultLanguage: string },
): TerminalRuntime {
  const D = TERMINAL_RUNTIME_DEFAULTS
  const schedule = t.themeSchedule
  const timed =
    !!schedule &&
    validTime(schedule.lightFrom) &&
    validTime(schedule.darkFrom) &&
    schedule.lightFrom !== schedule.darkFrom
  const pool0 = ctx.languages.length ? [...ctx.languages] : [ctx.defaultLanguage]
  const ui = (t.uiLanguages ?? []).filter((l, i, a) => pool0.includes(l) && a.indexOf(l) === i)
  const pool = ui.length ? ui : pool0
  const def =
    t.uiDefaultLanguage && pool.includes(t.uiDefaultLanguage)
      ? t.uiDefaultLanguage
      : pool.includes(ctx.defaultLanguage)
        ? ctx.defaultLanguage
        : (pool[0] as string)
  const sound = t.sound
  const p = t.power
  const offDays = [...new Set((p?.offWeekdays ?? []).filter((d) => d >= 1 && d <= 7))].sort()
  const power =
    p && validTime(p.on) && validTime(p.off) && p.on !== p.off && offDays.length < 7
      ? { on: p.on, off: p.off, offWeekdays: offDays }
      : null
  const a = t.accessibility
  const g = t.guide
  return {
    theme: timed
      ? { mode: 'timed', lightFrom: schedule.lightFrom, darkFrom: schedule.darkFrom }
      : { mode: t.theme === 'light' ? 'light' : 'dark', lightFrom: null, darkFrom: null },
    brandColor: brandColorOf(t.brandColor),
    fontScale: t.fontScale && t.fontScale in FONT_SCALE_MULTIPLIER ? t.fontScale : 'standard',
    layoutPortrait: t.layoutPortrait,
    layoutLandscape: t.layoutLandscape,
    modules: moduleOrderOf(t),
    categories: t.categories.map((c) => c.key),
    attract: {
      mode: t.attractMode,
      driftMs: intIn(t.attractDriftMs, 10_000, 120_000, D.driftMs),
      highlights: t.attractHighlights ?? false,
      carouselMs: intIn(t.attractCarouselMs, 3_000, 60_000, D.carouselMs),
    },
    idle: {
      homeSeconds: intIn(t.idleHomeSeconds, 15, 3600, D.homeSeconds),
      attractSeconds: intIn(t.idleAttractSeconds, 15, 3600, D.attractSeconds),
    },
    languages: { enabled: pool, default: def },
    accessibility: {
      largeText: a?.largeText ?? false,
      voice: a?.voice ?? false,
      highContrast: a?.highContrast ?? false,
      reachBand: a?.reachBand ?? true,
    },
    keySound: sound?.keySound ?? true,
    volume: sound
      ? {
          otherPercent: intIn(sound.otherPercent, 0, 100, 60),
          periods: sound.periods.filter(
            (x) => validTime(x.from) && validTime(x.to) && x.percent >= 0 && x.percent <= 100,
          ),
        }
      : null,
    power,
    guide: {
      enabled: g?.enabled ?? false,
      persona: g?.persona?.trim() ? g.persona : D.persona,
      tone: g?.tone ?? 'warm',
      offline: g?.offline ?? 'local',
    },
  }
}

/** 游客临时开了大字：字体档至少 large */
export function fontMultiplier(rt: TerminalRuntime, largeText: boolean): number {
  const m = FONT_SCALE_MULTIPLIER[rt.fontScale]
  return largeText ? Math.max(m, FONT_SCALE_MULTIPLIER.large) : m
}

/** 项目时区的本地时刻：分钟（0–1439）与星期（1 = 周一 … 7 = 周日） */
export function localClock(epochMs: number, timeZone: string): { minute: number; weekday: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
  }).formatToParts(new Date(epochMs))
  const get = (type: string) => parts.find((x) => x.type === type)?.value ?? ''
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday')) + 1
  return { minute: Number(get('hour')) * 60 + Number(get('minute')), weekday }
}

/** [from, to)：from > to 表示跨夜；from == to 不算任何时刻 */
export function inWindow(minute: number, from: string, to: string): boolean {
  const f = minutesOf(from)
  const t = minutesOf(to)
  if (f === t) return false
  return f < t ? minute >= f && minute < t : minute >= f || minute < t
}

export function themeAt(rt: TerminalRuntime, epochMs: number, timeZone: string): 'dark' | 'light' {
  const th = rt.theme
  if (th.mode !== 'timed' || !th.lightFrom || !th.darkFrom)
    return th.mode === 'light' ? 'light' : 'dark'
  return inWindow(localClock(epochMs, timeZone).minute, th.lightFrom, th.darkFrom)
    ? 'light'
    : 'dark'
}

/** 此刻的音量百分比（第一个命中的时段；都不命中用时段外音量）；null = 不管音量 */
export function volumeAt(rt: TerminalRuntime, epochMs: number, timeZone: string): number | null {
  if (!rt.volume) return null
  const { minute } = localClock(epochMs, timeZone)
  return (
    rt.volume.periods.find((p) => inWindow(minute, p.from, p.to))?.percent ?? rt.volume.otherPercent
  )
}

/**
 * 此刻按开关机计划应关屏：每个不在 offWeekdays 里的日子从 on 开到 off（off ≤ on 时关在次日），其余时间关。
 * 与安卓 PowerPlans.isOffAt（按事件找最近一次开 / 关）对同一计划结果相同。
 */
export function powerOffAt(rt: TerminalRuntime, epochMs: number, timeZone: string): boolean {
  const p = rt.power
  if (!p) return false
  const { minute, weekday } = localClock(epochMs, timeZone)
  const on = minutesOf(p.on)
  const off = minutesOf(p.off)
  const active = (d: number) => !p.offWeekdays.includes(d)
  const yesterday = weekday === 1 ? 7 : weekday - 1
  if (off > on) return !(active(weekday) && minute >= on && minute < off)
  // 跨夜：今天 on 之后开着，或者昨天开的还没到今天的 off
  const fromToday = active(weekday) && minute >= on
  const fromYesterday = active(yesterday) && minute < off
  return !(fromToday || fromYesterday)
}
