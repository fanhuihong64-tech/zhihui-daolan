/**
 * WCAG 2.x 对比度与色相工具，以及"哪些颜色必须在哪些面上达到多少对比度"的检查清单。
 * 测试（test/contrast.test.ts）与报告（generated/CONTRAST.md）共用这一份清单。
 */
import { type Model, type Rgba, THEMES, type Theme } from './model.ts'

const channel = (v: number) => {
  const c = v / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export function luminance(c: Rgba): number {
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b)
}

/** 半透明色叠在不透明底色上的实际颜色 */
export function composite(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a
  return {
    r: Math.round(top.r * a + bottom.r * (1 - a)),
    g: Math.round(top.g * a + bottom.g * (1 - a)),
    b: Math.round(top.b * a + bottom.b * (1 - a)),
    a: 1,
  }
}

export function contrast(fg: Rgba, bg: Rgba): number {
  const f = fg.a < 1 ? composite(fg, bg) : fg
  const l1 = luminance(f)
  const l2 = luminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

/** HSL 色相（0–360），灰色返回 NaN */
export function hue(c: Rgba): number {
  const r = c.r / 255
  const g = c.g / 255
  const b = c.b / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  if (d === 0) return Number.NaN
  let h: number
  if (max === r) h = ((g - b) / d) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return (h * 60 + 360) % 360
}

export function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

export interface ContrastCheck {
  theme: Theme
  fg: string
  bg: string
  /** 叠加底：bg 是半透明色时，先叠在这个面上 */
  over?: string
  ratio: number
  min: number
  /** 用途说明（进报告） */
  note: string
}

const TAGS = [
  'cinnabar',
  'ochre',
  'gamboge',
  'malachite',
  'azurite',
  'sky',
  'rouge',
  'ink',
] as const
const TAG_NAMES: Record<(typeof TAGS)[number], string> = {
  cinnabar: '朱砂',
  ochre: '赭石',
  gamboge: '藤黄',
  malachite: '石绿',
  azurite: '石青',
  sky: '天青',
  rouge: '胭脂',
  ink: '墨',
}
/** 浅色数据色里藤黄（2）、天青（5）对白卡不到 3:1：只做带标签的面积填充 */
const FILL_ONLY: Record<Theme, number[]> = { light: [2, 5], dark: [] }

const SURFACES = ['surface.sidebar', 'surface.page', 'surface.card', 'surface.raised'] as const

/** 必须满足的对比度清单。新增语义色时在这里登记它的用途与门槛。 */
export function contrastChecks(model: Model): ContrastCheck[] {
  const checks: ContrastCheck[] = []
  for (const theme of THEMES) {
    const c = model.color[theme]
    const pick = (key: string) => {
      const v = c[key]
      if (!v) throw new Error(`缺少语义色 ${key}（${theme}）`)
      return v
    }
    const add = (fg: string, bg: string, min: number, note: string, over?: string) => {
      const bgColor = over ? composite(pick(bg), pick(over)) : pick(bg)
      checks.push({ theme, fg, bg, over, ratio: contrast(pick(fg), bgColor), min, note })
    }
    for (const surface of SURFACES) {
      add('text.primary', surface, 4.5, '主文字')
      add('text.secondary', surface, 4.5, '次文字')
      add('text.muted', surface, 4.5, '弱文字（说明、元信息）')
      add('accent.primary', surface, 4.5, '朱砂文字：关键数字、"您在这里"')
      add('status.success', surface, 4.5, '成功文字与图标')
      add('status.warning', surface, 4.5, '警告文字与图标')
      add('status.danger', surface, 4.5, '危险文字与图标')
      add('status.info', surface, 4.5, '信息文字与图标（石青）')
      add('accent.secondary', surface, 4.5, '文字链接、地图选中项说明（石青）')
      add('focus.ring', surface, 3, '焦点环（非文字，WCAG 1.4.11 ≥3:1）')
    }
    add('text.primary', 'surface.hover', 4.5, '悬停行、菜单项上的主文字', 'surface.raised')
    add('text.secondary', 'surface.hover', 4.5, '悬停行、菜单项上的次文字', 'surface.card')
    add('text.muted', 'surface.hover', 4.5, '悬停行上的弱文字（元信息）', 'surface.card')
    add('text.inverse', 'surface.inverse', 4.5, '主按钮：墨底白字')
    add('text.inverse', 'surface.inverseHover', 4.5, '主按钮悬停')
    add('accent.onFill', 'accent.fill', 4.5, '发布按钮：朱砂上的白字')
    add('accent.onFill', 'accent.fillHover', 4.5, '发布按钮悬停')
    add('status.onDangerFill', 'status.dangerFill', 4.5, '危险按钮上的白字')
    add('status.onDangerFill', 'status.dangerFillHover', 4.5, '危险按钮悬停')
    add('accent.primary', 'accent.subtle', 4.5, '选中态：浅朱砂底上的朱砂字', 'surface.card')
    add('status.success', 'status.successSubtle', 4.5, '成功徽标', 'surface.card')
    add('status.warning', 'status.warningSubtle', 4.5, '警告徽标', 'surface.card')
    add('status.danger', 'status.dangerSubtle', 4.5, '危险徽标', 'surface.card')
    add('status.info', 'status.infoSubtle', 4.5, '信息徽标、信息提示条', 'surface.card')
    add('accent.secondaryHover', 'surface.card', 4.5, '文字链接悬停')
    add('accent.secondary', 'accent.secondarySubtle', 4.5, '石青浅底上的石青字', 'surface.card')
    add('brand.onSeal', 'brand.seal', 4.5, '品牌印面上的白色小径（logo、图标）')
    // 标签色点只是装饰，意思由旁边的文字承担，不设门槛
    for (const tag of TAGS) {
      add(
        `tag.${tag}.text`,
        `tag.${tag}.bg`,
        4.5,
        `标签「${TAG_NAMES[tag]}」：浅底同色加深字`,
        'surface.card',
      )
    }
    for (let i = 1; i <= 8; i++) {
      const fillOnly = FILL_ONLY[theme].includes(i)
      add(
        `dataviz.${i}`,
        'surface.card',
        fillOnly ? 1.8 : 3,
        fillOnly
          ? `数据色 ${i}：只做带标签的面积填充，不做细线（豁免 3:1）`
          : `数据色 ${i}：图形对卡片 ≥3:1`,
      )
    }
    for (const key of ['map.poi', 'map.selected', 'map.youAreHere', 'map.device', 'map.route'])
      add(key, 'surface.card', 3, '地图标记与路线（图形 ≥3:1）')
    add('map.poi', 'map.poiRing', 3, '点位标记与白描边')
  }
  return checks
}
