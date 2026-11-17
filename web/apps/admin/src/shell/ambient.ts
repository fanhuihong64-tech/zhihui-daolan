/**
 * 工作台的时段底色：纸面在一天里极淡地换色温（清晨偏暖、正午近中性、黄昏转暖、夜里收亮），
 * 每分钟取一次时间，在 tokens.css 的四个锚点之间线性插值，写回 --zj-ambient-page / --zj-ambient-top。
 *
 * 为什么颜色在 CSS 而不在这里：三套主题的色值唯一出处是 objects/tokens.css（样式门要求），
 * 这里只做「按分钟取色」的算术，色值运行时从计算样式里读。纯函数（parseHex / sampleAmbient /
 * deltaE / contrastRatio）给 test/ambient-background.test.ts 直接用，测试与线上是同一段算术。
 *
 * 没有逐帧动画：一分钟才写一次变量，相邻两次的变化远小于 1 个色阶；减弱动效时整层退回静态纸面。
 */
import { type RefObject, useEffect } from 'react'

/** 一天里的四个锚点（小时）：清晨、正午、黄昏、夜里 */
export const AMBIENT_STOPS = [
  { name: 'dawn', hour: 6 },
  { name: 'noon', hour: 12 },
  { name: 'dusk', hour: 18 },
  { name: 'night', hour: 22 },
] as const

export type AmbientStopName = (typeof AMBIENT_STOPS)[number]['name']
export type Rgb = readonly [r: number, g: number, b: number]
export interface AmbientStop {
  hour: number
  color: Rgb
}
export interface AmbientSample {
  /** 纸面底色（渐变到底部的颜色） */
  page: Rgb
  /** 顶部略亮一点的那头（渐变起点的颜色） */
  top: Rgb
}

const HEX = /^#([0-9a-fA-F]{6})$/

/** `#rrggbb` → RGB；不是六位十六进制就返回 null（token 缺失时调用方退回静态纸面） */
export function parseHex(text: string): Rgb | null {
  const m = HEX.exec(text.trim())
  if (!m?.[1]) return null
  const n = Number.parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const
}

export function toCss(color: Rgb): string {
  // 纸面颜色是按分钟插值出来的，不是字面色值；token 层的色值仍是唯一出处
  return `rgb(${Math.round(color[0])} ${Math.round(color[1])} ${Math.round(color[2])})` // check-styles-ignore
}

export function mixColor(a: Rgb, b: Rgb, t: number): Rgb {
  const k = Math.min(1, Math.max(0, t))
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k] as const
}

/**
 * 第 minute 分钟（0–1439）的纸面颜色：锚点按小时排序，跨零点用「夜里 → 次日清晨」这一段接上；
 * 顶部颜色是把纸面朝白提 lift（默认 2%），只提亮一点点，像纸面自带的一层柔光。
 */
export function sampleAmbient(
  stops: readonly AmbientStop[],
  minute: number,
  lift = 0.02,
): AmbientSample | null {
  if (stops.length < 2) return null
  const sorted = [...stops].sort((a, b) => a.hour - b.hour)
  const first = sorted[0]
  if (!first) return null
  const loop: AmbientStop[] = [...sorted, { hour: first.hour + 24, color: first.color }]
  const m = ((minute % 1440) + 1440) % 1440
  // 第一段之前（零点到清晨）：接在前一天夜里的后面
  const at = m < first.hour * 60 ? m + 1440 : m
  let i = 0
  while (i < loop.length - 2 && at >= (loop[i + 1]?.hour ?? 0) * 60) i++
  const a = loop[i]
  const b = loop[i + 1]
  if (!a || !b) return null
  const span = (b.hour - a.hour) * 60
  const page = mixColor(a.color, b.color, span === 0 ? 0 : (at - a.hour * 60) / span)
  const top = mixColor(page, [255, 255, 255], lift)
  return { page, top }
}

/* ── 测色：单测与对比度沿用 theme-contrast 的口径 ─────────────────── */

const linear = (v: number) => {
  const c = v / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export function relativeLuminance(c: Rgb): number {
  return 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2])
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ]
  return (hi + 0.05) / (lo + 0.05)
}

/** CIE L*a*b*（D65 白点），只为算色差用 */
export function labOf(c: Rgb): [number, number, number] {
  const [r, g, b] = [linear(c[0]), linear(c[1]), linear(c[2])]
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))]
}

/** ΔE*ab（CIE76）：纸面这种小色差用它最直观，数值越大越看得出 */
export function deltaE(a: Rgb, b: Rgb): number {
  const [l1, a1, b1] = labOf(a)
  const [l2, a2, b2] = labOf(b)
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2)
}

/* ── 运行时：从 token 层读锚点，每分钟刷一次 ─────────────────────── */

/** 从计算样式里读四个锚点；缺色或格式不对就返回 null（调用方退回静态纸面） */
export function readAmbientStops(root?: HTMLElement): AmbientStop[] | null {
  const doc = typeof document === 'undefined' ? null : document
  if (!doc) return null
  const style = getComputedStyle(root ?? doc.documentElement)
  const out: AmbientStop[] = []
  for (const stop of AMBIENT_STOPS) {
    const color = parseHex(style.getPropertyValue(`--zj-ambient-${stop.name}`))
    if (!color) return null
    out.push({ hour: stop.hour, color })
  }
  return out
}

/** 顶部提亮系数：读 --zj-ambient-lift（缺省 0.02），仍由 token 层决定 */
function readLift(root?: HTMLElement): number {
  const doc = typeof document === 'undefined' ? null : document
  if (!doc) return 0.02
  const style = getComputedStyle(root ?? doc.documentElement)
  const raw = Number.parseFloat(style.getPropertyValue('--zj-ambient-lift'))
  return Number.isFinite(raw) && raw >= 0 && raw <= 1 ? raw : 0.02
}

export interface AmbientOptions {
  /** 主题设置里关掉时整层退回静态纸面 */
  enabled: boolean
  /** 主题（浅/深/护眼）：切主题后要按新的一套锚点重新取色 */
  theme: string
  /** 减弱动效时不做时段变化：直接给纸面底色，避免背景在后台悄悄变 */
  motion: 'reduce' | 'full'
}

const MINUTE = 60_000

/** 给外壳根节点写 --zj-ambient-page / --zj-ambient-top；关掉或减弱动效时清掉这两个变量 */
export function useAmbientBackground(
  ref: RefObject<HTMLElement | null>,
  { enabled, theme, motion }: AmbientOptions,
): void {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const clear = () => {
      el.style.removeProperty('--zj-ambient-page')
      el.style.removeProperty('--zj-ambient-top')
    }
    const systemReduce =
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!enabled || motion === 'reduce' || systemReduce) {
      clear()
      return
    }
    const update = () => {
      const stops = readAmbientStops()
      if (!stops) {
        clear()
        return
      }
      const now = new Date()
      const sample = sampleAmbient(stops, now.getHours() * 60 + now.getMinutes(), readLift())
      if (!sample) {
        clear()
        return
      }
      el.style.setProperty('--zj-ambient-page', toCss(sample.page))
      el.style.setProperty('--zj-ambient-top', toCss(sample.top))
    }
    update()
    const timer = window.setInterval(update, MINUTE)
    // 切走再回来时补一次（后台标签页的定时器会被浏览器降频）
    const onVisible = () => {
      if (!document.hidden) update()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      clear()
    }
  }, [ref, enabled, theme, motion])
}
