/**
 * 颜色对比度（WCAG 2.x 相对亮度与对比度）。终端定制的品牌色检查用它：主操作按钮上是白字，
 * 白字对品牌色不足 4.5:1 时不收，给出同色相加深后的替代色（终端体验设计 §12.2）。
 */

const HEX = /^#([0-9a-f]{6})$/i

export function isHexColor(value: string): boolean {
  return HEX.test(value)
}

function channels(hex: string): [number, number, number] {
  const m = HEX.exec(hex)
  if (!m?.[1]) throw new Error(`不是 #RRGGBB 颜色：${hex}`)
  const n = Number.parseInt(m[1], 16)
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
}

const linear = (c: number) => {
  const s = c / 255
  return s <= 0.039_28 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

/** 相对亮度 0–1 */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = channels(hex)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/** 对比度 1–21，保留两位小数（与检查工具的显示一致） */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  const [hi, lo] = la > lb ? [la, lb] : [lb, la]
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100
}

const toHex = (r: number, g: number, b: number) =>
  `#${[r, g, b]
    .map((v) =>
      Math.round(Math.min(255, Math.max(0, v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase()}`

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const [rr, gg, bb] = [r / 255, g / 255, b / 255]
  const max = Math.max(rr, gg, bb)
  const min = Math.min(rr, gg, bb)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === rr) h = (gg - bb) / d + (gg < bb ? 6 : 0)
  else if (max === gg) h = (bb - rr) / d + 2
  else h = (rr - gg) / d + 4
  return [h / 6, s, l]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255]
  const hue = (p: number, q: number, t0: number) => {
    let t = t0
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [hue(p, q, h + 1 / 3) * 255, hue(p, q, h) * 255, hue(p, q, h - 1 / 3) * 255]
}

/**
 * 同色相、同饱和度逐步降低明度，直到对 `against` 的对比度达到 `min`；本来就够时原样返回（大写）。
 * 明度降到 0 仍不够（理论上不会：黑对白 21:1）时返回最后一个值。
 */
export function darkenToContrast(hex: string, against = '#FFFFFF', min = 4.5): string {
  const [r, g, b] = channels(hex)
  const start = toHex(r, g, b)
  if (contrastRatio(start, against) >= min) return start
  const [h, s, l0] = rgbToHsl(r, g, b)
  let out = start
  for (let l = l0; l >= 0; l -= 0.005) {
    out = toHex(...hslToRgb(h, s, Math.max(0, l)))
    if (contrastRatio(out, against) >= min) return out
  }
  return out
}
