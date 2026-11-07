/**
 * 读取 tokens.source.json，解析引用，产出各生成器共用的"已解析模型"。
 *
 * 引用写法：`{primitive.color.gray.900}`，带透明度 `{primitive.color.gray.900 / 0.08}`。
 * 分层规则（由 test/rules.test.ts 强制）：semantic 只能引用 primitive，component 只能引用 semantic。
 */
import { readFileSync } from 'node:fs'
import { SOURCE_FILE } from './paths.ts'

export const THEMES = ['light', 'dark'] as const
export type Theme = (typeof THEMES)[number]

export interface Rgba {
  r: number
  g: number
  b: number
  /** 0–1 */
  a: number
}

export interface ShadowLayer {
  x: number
  y: number
  blur: number
  spread: number
  color: Rgba
}

export interface TypeStyle {
  fontSize: number
  lineHeight: number
  /** em */
  letterSpacing: number
}

/** 组件层的一条 token：引用了哪个语义 token、解析出的值。 */
export type ComponentToken =
  | { kind: 'color'; key: string; ref: string; value: Record<Theme, Rgba> }
  | { kind: 'shadow'; key: string; ref: string; value: Record<Theme, ShadowLayer[]> }
  | { kind: 'radius'; key: string; ref: string; value: number }

export interface Model {
  /** 语义颜色：key 形如 surface.page */
  color: Record<Theme, Record<string, Rgba>>
  /** 语义颜色的引用来源（主题 → key → 原始引用字符串），给 JSON 与报告用 */
  colorRefs: Record<Theme, Record<string, string>>
  shadow: Record<Theme, Record<string, ShadowLayer[]>>
  radius: Record<string, number>
  focus: { ringWidth: number; ringOffset: number }
  typography: Record<string, TypeStyle>
  space: Record<string, number>
  fontFamily: Record<string, string[]>
  fontWeight: Record<string, number>
  breakpoint: Record<string, number>
  touchTarget: Record<string, number>
  controlHeight: Record<string, number>
  /** 后台布局尺寸（侧栏、抽屉、弹窗宽度等，px）；只给网页用，不进 Kotlin */
  layout: Record<string, number>
  zIndex: Record<string, number>
  motion: {
    duration: Record<string, number>
    easing: Record<string, [number, number, number, number]>
    distance: Record<string, number>
    scale: Record<string, number>
    spring: { stiffness: number; damping: number; mass: number }
    stagger: { interval: number; maxItems: number }
  }
  component: ComponentToken[]
  /** 原始源文件（JSON 产物里原样带上原始值层） */
  source: Source
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
export type Source = {
  primitive: Record<string, Json>
  semantic: Record<string, Json>
  component: Record<string, Json>
} & Record<string, Json>

const REF = /^\{([a-zA-Z0-9_.]+)(?:\s*\/\s*([0-9.]+))?\}$/

export function loadSource(file = SOURCE_FILE): Source {
  return JSON.parse(readFileSync(file, 'utf8')) as Source
}

export function parseRef(value: string): { path: string; alpha: number | undefined } | undefined {
  const m = REF.exec(value)
  if (!m?.[1]) return undefined
  const alpha = m[2] === undefined ? undefined : Number(m[2])
  if (alpha !== undefined && !(alpha >= 0 && alpha <= 1)) {
    throw new Error(`透明度必须在 0–1 之间：${value}`)
  }
  return { path: m[1], alpha }
}

export function parseHex(hex: string): Rgba {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex)
  if (!m?.[1]) throw new Error(`颜色必须是 #RRGGBB：${hex}`)
  const n = Number.parseInt(m[1], 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 }
}

function get(root: Json, path: string): Json {
  let node: Json = root
  for (const part of path.split('.')) {
    if (node === null || typeof node !== 'object' || Array.isArray(node) || !(part in node)) {
      throw new Error(`引用不存在：{${path}}`)
    }
    node = (node as Record<string, Json>)[part] as Json
  }
  return node
}

/** 把对象拍平成 `a.b.c → 叶子`，叶子判定由调用方给出。 */
export function flatten(
  node: Json,
  isLeaf: (value: Json) => boolean,
  prefix = '',
  out: Record<string, Json> = {},
): Record<string, Json> {
  if (isLeaf(node)) {
    out[prefix] = node
    return out
  }
  if (node === null || typeof node !== 'object' || Array.isArray(node)) {
    throw new Error(`无法识别的 token 值（${prefix}）：${JSON.stringify(node)}`)
  }
  for (const [k, v] of Object.entries(node)) {
    if (k.startsWith('$')) continue
    flatten(v, isLeaf, prefix ? `${prefix}.${k}` : k, out)
  }
  return out
}

const isScalar = (v: Json) => typeof v === 'string' || typeof v === 'number'

function resolvePrimitiveColor(source: Source, value: Json, where: string): Rgba {
  if (typeof value !== 'string') throw new Error(`${where} 必须是颜色引用`)
  const ref = parseRef(value)
  if (!ref) throw new Error(`${where} 必须引用原始值层：${value}`)
  if (!ref.path.startsWith('primitive.color.')) {
    throw new Error(`${where} 只能引用 primitive.color.*：${value}`)
  }
  const raw = get(source, ref.path)
  if (typeof raw !== 'string') throw new Error(`${value} 不是颜色`)
  const rgba = parseHex(raw)
  return { ...rgba, a: ref.alpha ?? 1 }
}

function resolvePrimitiveNumber(source: Source, value: Json, where: string): number {
  if (typeof value === 'number') return value
  if (typeof value !== 'string') throw new Error(`${where} 必须是数字或引用`)
  const ref = parseRef(value)
  if (!ref?.path.startsWith('primitive.')) {
    throw new Error(`${where} 只能引用 primitive.*：${value}`)
  }
  const raw = get(source, ref.path)
  if (typeof raw !== 'number') throw new Error(`${value} 不是数字`)
  return raw
}

function numberMap(node: Json, where: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(flatten(node, (x) => typeof x === 'number'))) {
    if (typeof v !== 'number') throw new Error(`${where}.${k} 必须是数字`)
    out[k] = v
  }
  return out
}

export function buildModel(source: Source = loadSource()): Model {
  const p = source.primitive as Record<string, Json>
  const s = source.semantic as Record<string, Json>

  const color = {} as Model['color']
  const colorRefs = {} as Model['colorRefs']
  const shadow = {} as Model['shadow']
  const semColor = s.color as Record<string, Json>
  const semShadow = s.shadow as Record<string, Json>
  for (const theme of THEMES) {
    color[theme] = {}
    colorRefs[theme] = {}
    for (const [key, value] of Object.entries(flatten(semColor[theme] as Json, isScalar))) {
      color[theme][key] = resolvePrimitiveColor(source, value, `semantic.color.${theme}.${key}`)
      colorRefs[theme][key] = String(value)
    }
    shadow[theme] = {}
    for (const [key, layers] of Object.entries(semShadow[theme] as Record<string, Json>)) {
      if (!Array.isArray(layers)) throw new Error(`semantic.shadow.${theme}.${key} 必须是数组`)
      shadow[theme][key] = layers.map((layer, i) => {
        const l = layer as Record<string, Json>
        const where = `semantic.shadow.${theme}.${key}[${i}]`
        return {
          x: Number(l.x ?? 0),
          y: Number(l.y ?? 0),
          blur: Number(l.blur ?? 0),
          spread: Number(l.spread ?? 0),
          color: resolvePrimitiveColor(source, l.color as Json, where),
        }
      })
    }
  }

  const radius: Record<string, number> = {}
  for (const [k, v] of Object.entries(s.radius as Record<string, Json>)) {
    radius[k] = resolvePrimitiveNumber(source, v, `semantic.radius.${k}`)
  }

  const typography: Record<string, TypeStyle> = {}
  for (const [k, v] of Object.entries(s.typography as Record<string, Json>)) {
    const t = v as Record<string, Json>
    const where = `semantic.typography.${k}`
    typography[k] = {
      fontSize: resolvePrimitiveNumber(source, t.fontSize as Json, `${where}.fontSize`),
      lineHeight: resolvePrimitiveNumber(source, t.lineHeight as Json, `${where}.lineHeight`),
      letterSpacing: resolvePrimitiveNumber(
        source,
        t.letterSpacing as Json,
        `${where}.letterSpacing`,
      ),
    }
  }

  const focus = s.focus as Record<string, Json>
  const easing: Model['motion']['easing'] = {}
  for (const [k, v] of Object.entries(p.easing as Record<string, Json>)) {
    if (!Array.isArray(v) || v.length !== 4 || v.some((n) => typeof n !== 'number')) {
      throw new Error(`primitive.easing.${k} 必须是 4 个数字的贝塞尔曲线`)
    }
    easing[k] = v as [number, number, number, number]
  }
  const spring = numberMap(p.spring as Json, 'primitive.spring')
  const stagger = numberMap(p.stagger as Json, 'primitive.stagger')

  const model: Model = {
    color,
    colorRefs,
    shadow,
    radius,
    focus: { ringWidth: Number(focus.ringWidth), ringOffset: Number(focus.ringOffset) },
    typography,
    space: numberMap(p.space as Json, 'primitive.space'),
    fontFamily: p.fontFamily as Record<string, string[]>,
    fontWeight: numberMap(p.fontWeight as Json, 'primitive.fontWeight'),
    breakpoint: numberMap(p.breakpoint as Json, 'primitive.breakpoint'),
    touchTarget: numberMap(p.touchTarget as Json, 'primitive.touchTarget'),
    controlHeight: numberMap(p.controlHeight as Json, 'primitive.controlHeight'),
    layout: numberMap(p.layout as Json, 'primitive.layout'),
    zIndex: numberMap(p.zIndex as Json, 'primitive.zIndex'),
    motion: {
      duration: numberMap(p.duration as Json, 'primitive.duration'),
      easing,
      distance: numberMap(p.distance as Json, 'primitive.distance'),
      scale: numberMap(p.scale as Json, 'primitive.scale'),
      spring: {
        stiffness: spring.stiffness ?? Number.NaN,
        damping: spring.damping ?? Number.NaN,
        mass: spring.mass ?? 1,
      },
      stagger: {
        interval: stagger.interval ?? Number.NaN,
        maxItems: stagger.maxItems ?? Number.NaN,
      },
    },
    component: [],
    source,
  }
  model.component = resolveComponents(model, source.component as Json)
  return model
}

function resolveComponents(model: Model, node: Json): ComponentToken[] {
  const out: ComponentToken[] = []
  for (const [key, value] of Object.entries(flatten(node, isScalar))) {
    const where = `component.${key}`
    const ref = typeof value === 'string' ? parseRef(value) : undefined
    if (!ref || ref.alpha !== undefined) {
      throw new Error(`${where} 必须是不带透明度的语义层引用：${String(value)}`)
    }
    const [layer, group, ...rest] = ref.path.split('.')
    const name = rest.join('.')
    if (layer !== 'semantic') throw new Error(`${where} 只能引用 semantic.*：${value}`)
    if (group === 'color') {
      const v = {} as Record<Theme, Rgba>
      for (const theme of THEMES) {
        const c = model.color[theme][name]
        if (!c) throw new Error(`引用不存在：${value}（${where}）`)
        v[theme] = c
      }
      out.push({ kind: 'color', key, ref: `${group}.${name}`, value: v })
    } else if (group === 'shadow') {
      const v = {} as Record<Theme, ShadowLayer[]>
      for (const theme of THEMES) {
        const c = model.shadow[theme][name]
        if (!c) throw new Error(`引用不存在：${value}（${where}）`)
        v[theme] = c
      }
      out.push({ kind: 'shadow', key, ref: `${group}.${name}`, value: v })
    } else if (group === 'radius') {
      const r = model.radius[name]
      if (r === undefined) throw new Error(`引用不存在：${value}（${where}）`)
      out.push({ kind: 'radius', key, ref: `${group}.${name}`, value: r })
    } else {
      throw new Error(`${where} 暂只支持引用 semantic.color / shadow / radius：${value}`)
    }
  }
  return out
}

/* ---------- 名称与格式工具 ---------- */

/** surface.page → surface-page；successSubtle → success-subtle */
export const kebab = (key: string) =>
  key
    .split('.')
    .map((part) => part.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase())
    .join('-')

/** surface.page → surfacePage */
export const camel = (key: string) =>
  key
    .split('.')
    .map((part, i) => (i === 0 ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join('')

const hex2 = (n: number) => n.toString(16).padStart(2, '0').toUpperCase()

/** 不透明 → #RRGGBB；带透明度 → rgb(r g b / a) */
export function cssColor(c: Rgba): string {
  if (c.a >= 1) return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`
  return `rgb(${c.r} ${c.g} ${c.b} / ${round(c.a, 3)})`
}

/** Compose Color 的 ARGB 十六进制 */
export function argbHex(c: Rgba): string {
  return `0x${hex2(Math.round(c.a * 255))}${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`
}

export function cssShadow(layers: ShadowLayer[]): string {
  if (layers.length === 0) return 'none'
  return layers
    .map((l) => {
      const parts = [l.x, l.y, l.blur, ...(l.spread ? [l.spread] : [])].map(px)
      return `${parts.join(' ')} ${cssColor(l.color)}`
    })
    .join(', ')
}

const px = (n: number) => (n === 0 ? '0' : `${n}px`)

export const round = (n: number, digits = 4) => Number(n.toFixed(digits))

export const rem = (px: number) => `${round(px / 16, 4)}rem`

export const bezier = (e: readonly number[]) => `cubic-bezier(${e.join(', ')})`

/** 由 stiffness / damping / mass 求阻尼比（Compose 的 spring 用阻尼比） */
export const dampingRatio = (s: { stiffness: number; damping: number; mass: number }) =>
  s.damping / (2 * Math.sqrt(s.stiffness * s.mass))
