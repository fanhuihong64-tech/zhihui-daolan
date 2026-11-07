import { cssVarName, HEADER } from './emit-css.ts'
import { bezier, cssColor, cssShadow, dampingRatio, type Model, round, THEMES } from './model.ts'

/** a.b.c 形式的扁平 key → 嵌套对象（保持插入顺序，产物稳定） */
export function nest<T>(flat: Record<string, T>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(flat)) {
    const parts = key.split('.')
    let node = out
    for (const part of parts.slice(0, -1)) {
      node[part] ??= {}
      node = node[part] as Record<string, unknown>
    }
    node[parts.at(-1) as string] = value
  }
  return out
}

const mapValues = <T, U>(obj: Record<string, T>, fn: (v: T, k: string) => U) =>
  Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fn(v, k)]))

const constant = (name: string, value: unknown, doc: string) =>
  `/** ${doc} */\nexport const ${name} = ${JSON.stringify(value, null, 2)} as const\n`

const union = (keys: string[]) => keys.map((k) => `  | '${k}'`).join('\n')

export function emitTs(model: Model): string {
  const colorKeys = Object.keys(model.color.light)
  const m = model.motion
  const parts = [
    `// ${HEADER}。`,
    '',
    constant('themes', THEMES, '主题名'),
    constant(
      'color',
      Object.fromEntries(THEMES.map((t) => [t, nest(mapValues(model.color[t], cssColor))])),
      '语义颜色的解析值（浅/深）。界面代码优先用 cssVar，主题切换才会自动跟随。',
    ),
    constant(
      'shadow',
      Object.fromEntries(THEMES.map((t) => [t, mapValues(model.shadow[t], cssShadow)])),
      '阴影（深色主题不用阴影，值为 none）',
    ),
    constant(
      'cssVar',
      {
        color: nest(Object.fromEntries(colorKeys.map((k) => [k, `var(${cssVarName.color(k)})`]))),
        shadow: mapValues(model.shadow.light, (_, k) => `var(${cssVarName.shadow(k)})`),
        space: mapValues(model.space, (_, k) => `var(${cssVarName.space(k)})`),
        radius: mapValues(model.radius, (_, k) => `var(${cssVarName.radius(k)})`),
        duration: mapValues(m.duration, (_, k) => `var(${cssVarName.duration(k)})`),
        easing: mapValues(m.easing, (_, k) => `var(${cssVarName.easing(k)})`),
        distance: mapValues(m.distance, (_, k) => `var(${cssVarName.distance(k)})`),
        scale: mapValues(m.scale, (_, k) => `var(${cssVarName.scale(k)})`),
        layout: mapValues(model.layout, (_, k) => `var(${cssVarName.layout(k)})`),
        zIndex: mapValues(model.zIndex, (_, k) => `var(${cssVarName.zIndex(k)})`),
        component: nest(
          Object.fromEntries(
            model.component.map((t) => [t.key, `var(${cssVarName.component(t.key)})`]),
          ),
        ),
      },
      'CSS 变量引用（随主题与"减弱动效"自动变化），配合 @zhijing/tokens/tokens.css 使用',
    ),
    constant('space', model.space, '间距（px，8pt 栅格）'),
    constant('radius', model.radius, '圆角（px）：标签 · 控件 · 卡片 · 面板 · 圆形'),
    constant('focus', model.focus, '焦点环（px）'),
    constant('typography', model.typography, '字号阶梯（px，letterSpacing 单位 em）'),
    constant('fontFamily', model.fontFamily, '字体栈'),
    constant('fontWeight', model.fontWeight, '字重：只有 400 与 500'),
    constant(
      'breakpoint',
      model.breakpoint,
      '断点下沿（px）：手机 <768 · 平板 768–1279 · PC ≥1280',
    ),
    constant('touchTarget', model.touchTarget, '最小触控目标（px）：后台 ≥44 · 终端 ≥64'),
    constant('controlHeight', model.controlHeight, '控件高度（px）'),
    constant('layout', model.layout, '后台布局尺寸（px）：侧栏、图标栏、顶栏、抽屉与弹窗宽度'),
    constant('zIndex', model.zIndex, '层级'),
    constant(
      'motion',
      {
        duration: m.duration,
        easing: m.easing,
        easingCss: mapValues(m.easing, bezier),
        distance: m.distance,
        scale: m.scale,
        spring: { ...m.spring, dampingRatio: round(dampingRatio(m.spring)) },
        stagger: m.stagger,
      },
      '动效（时长单位 ms）',
    ),
    'export type Theme = (typeof themes)[number]',
    '',
    `/** 语义颜色 key */\nexport type SemanticColor =\n${union(colorKeys)}`,
    '',
    `/** 组件 token key */\nexport type ComponentToken =\n${union(model.component.map((t) => t.key))}`,
    '',
  ]
  return parts.join('\n')
}
