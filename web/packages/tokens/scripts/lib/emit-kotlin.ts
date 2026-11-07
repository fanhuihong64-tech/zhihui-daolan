import { HEADER } from './emit-css.ts'
import { argbHex, camel, dampingRatio, type Model, round, type THEMES } from './model.ts'
import { KOTLIN_PACKAGE } from './paths.ts'

const I1 = '    '
const I2 = I1.repeat(2)

const float = (n: number) => {
  const s = String(round(n, 4))
  return `${s.includes('.') ? s : `${s}.0`}f`
}

/** Kotlin 标识符：数字开头的 key 加前缀，如 space 4 → s4 */
const ident = (key: string, prefix: string) => (/^\d/.test(key) ? `${prefix}${key}` : camel(key))

function obj(name: string, doc: string, entries: string[]): string[] {
  return [
    `${I1}/** ${doc} */`,
    `${I1}object ${name} {`,
    ...entries.map((e) => `${I2}${e}`),
    `${I1}}`,
    '',
  ]
}

/**
 * Kotlin（Jetpack Compose 风格）：语义颜色两套 + 尺寸、字号、动效常量。
 * 只依赖 Compose 的 Color / Dp / TextUnit / CubicBezierEasing，纯常量，不含主题逻辑。
 * 阴影不导出：终端（深色为主）按规范不用阴影，靠面的明度差 + 细线。
 */
export function emitKotlin(model: Model): string {
  const keys = Object.keys(model.color.light)
  const scheme = (theme: (typeof THEMES)[number]) => [
    `${I1}val ${theme === 'light' ? 'Light' : 'Dark'} = ZjColorScheme(`,
    ...keys.map(
      (k) =>
        `${I2}${camel(k)} = Color(${argbHex(model.color[theme][k] ?? { r: 0, g: 0, b: 0, a: 0 })}),`,
    ),
    `${I1})`,
    '',
  ]
  const m = model.motion
  const [e1, e2, e3, e4] = m.easing.standard ?? [0, 0, 1, 1]
  return [
    `// ${HEADER}。`,
    '@file:Suppress("unused", "MagicNumber")',
    '',
    `package ${KOTLIN_PACKAGE}`,
    '',
    'import androidx.compose.animation.core.CubicBezierEasing',
    'import androidx.compose.ui.graphics.Color',
    'import androidx.compose.ui.unit.TextUnit',
    'import androidx.compose.ui.unit.dp',
    'import androidx.compose.ui.unit.sp',
    '',
    '/** 语义颜色（浅/深两套字段完全一致）。组件只用这里的语义色，不直接写色值。 */',
    'class ZjColorScheme(',
    ...keys.map((k) => `${I1}val ${camel(k)}: Color,`),
    ')',
    '',
    '/** 文字样式：字号、行高、字距（em）。 */',
    `class ZjTextStyle(val fontSize: TextUnit, val lineHeight: TextUnit, val letterSpacingEm: Float)`,
    '',
    '/** 墨白 MONO 设计 token。 */',
    'object ZjTokens {',
    ...scheme('light'),
    ...scheme('dark'),
    ...obj(
      'Space',
      '间距（8pt 栅格），s4 = 16.dp',
      Object.entries(model.space).map(([k, v]) => `val ${ident(k, 's')} = ${v}.dp`),
    ),
    ...obj(
      'Radius',
      '圆角：标签 · 控件 · 卡片 · 面板 · 圆形',
      Object.entries(model.radius).map(([k, v]) => `val ${camel(k)} = ${v}.dp`),
    ),
    ...obj(
      'Typography',
      '字号阶梯（后台 + 终端大字 terminal*）',
      Object.entries(model.typography).map(
        ([k, t]) =>
          `val ${camel(k)} = ZjTextStyle(${t.fontSize}.sp, ${t.lineHeight}.sp, ${float(t.letterSpacing)})`,
      ),
    ),
    ...obj(
      'FontWeight',
      '字重：只有 400 与 500',
      Object.entries(model.fontWeight).map(([k, v]) => `const val ${camel(k)} = ${v}`),
    ),
    ...obj(
      'Breakpoint',
      '断点下沿：手机 <768 · 平板 768–1279 · PC ≥1280',
      Object.entries(model.breakpoint).map(([k, v]) => `val ${camel(k)} = ${v}.dp`),
    ),
    ...obj(
      'TouchTarget',
      '最小触控目标：后台 ≥44 · 终端 ≥64',
      Object.entries(model.touchTarget).map(([k, v]) => `val ${camel(k)} = ${v}.dp`),
    ),
    ...obj(
      'ControlHeight',
      '控件高度',
      Object.entries(model.controlHeight).map(([k, v]) => `val ${camel(k)} = ${v}.dp`),
    ),
    ...obj(
      'ZIndex',
      '层级（Modifier.zIndex）',
      Object.entries(model.zIndex).map(([k, v]) => `const val ${camel(k)} = ${float(v)}`),
    ),
    ...obj('Motion', '动效：全局一条曲线；时长 ms，上限 350', [
      ...Object.entries(m.duration).map(([k, v]) => `const val ${camel(`duration.${k}`)}Ms = ${v}`),
      `val easing = CubicBezierEasing(${float(e1)}, ${float(e2)}, ${float(e3)}, ${float(e4)})`,
      ...Object.entries(m.distance).map(([k, v]) => `val ${camel(`distance.${k}`)} = ${v}.dp`),
      ...Object.entries(m.scale).map(([k, v]) => `const val ${camel(`scale.${k}`)} = ${float(v)}`),
      `const val springStiffness = ${float(m.spring.stiffness)}`,
      `/** 由 stiffness ${m.spring.stiffness} / damping ${m.spring.damping} / mass ${m.spring.mass} 换算 */`,
      `const val springDampingRatio = ${float(dampingRatio(m.spring))}`,
      `const val staggerIntervalMs = ${m.stagger.interval}`,
      `const val staggerMaxItems = ${m.stagger.maxItems}`,
    ]).slice(0, -1),
    '}',
    '',
  ]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
}
