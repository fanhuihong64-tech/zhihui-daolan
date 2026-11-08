/**
 * 取色器用的颜色换算（HSV ↔ RGB ↔ HEX）与 WCAG 2.x 对比度。与 @zhijing/core 的 contrastRatio 同一公式，
 * 组件库不依赖 core，所以在这里各写一份最小实现。
 */

/** 白与黑：对比度计算的两端（数据，不是界面样式） */
export const WHITE = '#FFFFFF' // check-styles-ignore 对比度计算常量
export const BLACK = '#000000' // check-styles-ignore 对比度计算常量
/** 取色器没有初值时的起点：石青 */
export const START_COLOR = '#2F5B88' // check-styles-ignore 取色器起点（数据）

export type Rgb = [number, number, number]

/** 规范成 #RRGGBB（大写）；也接受 RRGGBB、#RGB；不合法返回 null */
export function normalizeHex(input: string): string | null {
  let t = input.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(t))
    t = t
      .split('')
      .map((c) => c + c)
      .join('')
  return /^[0-9a-f]{6}$/i.test(t) ? `#${t.toUpperCase()}` : null
}

export function hexToRgb(hex: string): Rgb {
  const n = Number.parseInt((normalizeHex(hex) ?? BLACK).slice(1), 16)
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
}

export const rgbToHex = (r: number, g: number, b: number) =>
  `#${[r, g, b]
    .map((v) =>
      Math.round(Math.min(255, Math.max(0, v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`.toUpperCase()

/** h 0–360，s / v 0–1 */
export function hsvToRgb(h: number, s: number, v: number): Rgb {
  const c = v * s
  const hh = (((h % 360) + 360) % 360) / 60
  const x = c * (1 - Math.abs((hh % 2) - 1))
  const [r, g, b] =
    hh < 1
      ? [c, x, 0]
      : hh < 2
        ? [x, c, 0]
        : hh < 3
          ? [0, c, x]
          : hh < 4
            ? [0, x, c]
            : hh < 5
              ? [x, 0, c]
              : [c, 0, x]
  const m = v - c
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)]
}

export function hexToHsv(hex: string): [number, number, number] {
  const [r, g, b] = hexToRgb(hex).map((c) => c / 255) as Rgb
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return [h, max ? d / max : 0, max]
}

const linear = (c: number) => {
  const s = c / 255
  return s <= 0.039_28 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

export function luminance(hex: string) {
  const [r, g, b] = hexToRgb(hex)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/** WCAG 对比度 1–21（两位小数） */
export function contrastOf(a: string, b: string) {
  const la = luminance(a)
  const lb = luminance(b)
  const [hi, lo] = la > lb ? [la, lb] : [lb, la]
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100
}

/** 同色相逐步压低明度，直到对 against 达到 min；达不到时返回黑 */
export function darkenTo(hex: string, against: string, min: number) {
  const [h, s, v] = hexToHsv(hex)
  for (let vv = v; vv >= 0; vv -= 0.01) {
    const out = rgbToHex(...hsvToRgb(h, s, vv))
    if (contrastOf(out, against) >= min) return out
  }
  return BLACK
}
