import { bezier, cssColor, cssShadow, kebab, type Model, rem, THEMES, type Theme } from './model.ts'

export const HEADER =
  '由 web/packages/tokens/tokens.source.json 生成（在 web/ 下运行 pnpm gen），勿手改'

/** 每个 CSS 变量名都从这里来，TS 产物与 Tailwind 映射共用，保证三处一致。 */
export const cssVarName = {
  color: (key: string) => `--zj-${kebab(key)}`,
  shadow: (key: string) => `--zj-shadow-${kebab(key)}`,
  space: (key: string) => `--zj-space-${kebab(key)}`,
  radius: (key: string) => `--zj-radius-${kebab(key)}`,
  focus: (key: string) => `--zj-focus-${kebab(key)}`,
  typeSize: (key: string) => `--zj-type-${kebab(key)}-size`,
  typeLineHeight: (key: string) => `--zj-type-${kebab(key)}-line-height`,
  typeLetterSpacing: (key: string) => `--zj-type-${kebab(key)}-letter-spacing`,
  fontFamily: (key: string) => `--zj-font-${kebab(key)}`,
  fontWeight: (key: string) => `--zj-font-weight-${kebab(key)}`,
  breakpoint: (key: string) => `--zj-breakpoint-${kebab(key)}`,
  touchTarget: (key: string) => `--zj-touch-${kebab(key)}`,
  controlHeight: (key: string) => `--zj-control-${kebab(key)}`,
  layout: (key: string) => `--zj-layout-${kebab(key)}`,
  zIndex: (key: string) => `--zj-z-${kebab(key)}`,
  duration: (key: string) => `--zj-duration-${kebab(key)}`,
  easing: (key: string) => `--zj-ease-${kebab(key)}`,
  distance: (key: string) => `--zj-distance-${kebab(key)}`,
  scale: (key: string) => `--zj-scale-${kebab(key)}`,
  stagger: () => '--zj-stagger-interval',
  component: (key: string) => `--zj-${kebab(key)}`,
}

const fontStack = (families: string[]) =>
  families.map((f) => (/[\s\d]/.test(f) && !f.includes('-') ? `'${f}'` : f)).join(', ')

const decl = (name: string, value: string | number) => `  ${name}: ${value};`

function foundation(model: Model): string[] {
  const lines: string[] = []
  const section = (title: string) => lines.push('', `  /* ${title} */`)
  section('间距（8pt 栅格）')
  for (const [k, v] of Object.entries(model.space)) lines.push(decl(cssVarName.space(k), `${v}px`))
  section('圆角：标签 · 控件 · 卡片 · 面板；嵌套圆角 = 外圆角 − 内边距')
  for (const [k, v] of Object.entries(model.radius))
    lines.push(decl(cssVarName.radius(k), `${v}px`))
  section('焦点环')
  lines.push(decl(cssVarName.focus('ringWidth'), `${model.focus.ringWidth}px`))
  lines.push(decl(cssVarName.focus('ringOffset'), `${model.focus.ringOffset}px`))
  section('字体（中文走 ZJ Noto Sans SC 子集，西文与数字走 Geist）')
  for (const [k, v] of Object.entries(model.fontFamily)) {
    lines.push(decl(cssVarName.fontFamily(k), fontStack(v)))
  }
  for (const [k, v] of Object.entries(model.fontWeight))
    lines.push(decl(cssVarName.fontWeight(k), v))
  section('字号阶梯（后台 + 终端大字）')
  for (const [k, t] of Object.entries(model.typography)) {
    lines.push(decl(cssVarName.typeSize(k), rem(t.fontSize)))
    lines.push(decl(cssVarName.typeLineHeight(k), rem(t.lineHeight)))
    lines.push(
      decl(cssVarName.typeLetterSpacing(k), t.letterSpacing === 0 ? '0' : `${t.letterSpacing}em`),
    )
  }
  section('断点（媒体查询里不能用变量，这里只作参考；Tailwind 映射里是字面值）')
  for (const [k, v] of Object.entries(model.breakpoint))
    lines.push(decl(cssVarName.breakpoint(k), `${v}px`))
  section('触控目标与控件高度')
  for (const [k, v] of Object.entries(model.touchTarget))
    lines.push(decl(cssVarName.touchTarget(k), `${v}px`))
  for (const [k, v] of Object.entries(model.controlHeight)) {
    lines.push(decl(cssVarName.controlHeight(k), `${v}px`))
  }
  section(
    '后台布局尺寸：侧栏、图标栏、顶栏、抽屉与弹窗宽度（组件用 w-(--zj-layout-sheet) 这样的写法）',
  )
  for (const [k, v] of Object.entries(model.layout))
    lines.push(decl(cssVarName.layout(k), `${v}px`))
  section('层级')
  for (const [k, v] of Object.entries(model.zIndex)) lines.push(decl(cssVarName.zIndex(k), v))
  section('动效：全局一条曲线；时长上限 350ms')
  for (const [k, v] of Object.entries(model.motion.duration)) {
    lines.push(decl(cssVarName.duration(k), `${v}ms`))
  }
  for (const [k, v] of Object.entries(model.motion.easing))
    lines.push(decl(cssVarName.easing(k), bezier(v)))
  for (const [k, v] of Object.entries(model.motion.distance)) {
    lines.push(decl(cssVarName.distance(k), `${v}px`))
  }
  for (const [k, v] of Object.entries(model.motion.scale)) lines.push(decl(cssVarName.scale(k), v))
  lines.push(decl(cssVarName.stagger(), `${model.motion.stagger.interval}ms`))
  return lines
}

function themeVars(model: Model, theme: Theme): string[] {
  const lines = [`  color-scheme: ${theme};`]
  for (const [k, v] of Object.entries(model.color[theme]))
    lines.push(decl(cssVarName.color(k), cssColor(v)))
  for (const [k, v] of Object.entries(model.shadow[theme])) {
    lines.push(decl(cssVarName.shadow(k), cssShadow(v)))
  }
  return lines
}

/** 组件层只写成对语义变量的引用，换主题时自动跟随。 */
function componentVars(model: Model): string[] {
  return model.component.map((t) => {
    const target =
      t.kind === 'color'
        ? cssVarName.color(t.ref.replace(/^color\./, ''))
        : t.kind === 'shadow'
          ? cssVarName.shadow(t.ref.replace(/^shadow\./, ''))
          : cssVarName.radius(t.ref.replace(/^radius\./, ''))
    return decl(cssVarName.component(t.key), `var(${target})`)
  })
}

function reducedMotion(model: Model): string[] {
  const m = model.motion
  const lines: string[] = []
  for (const k of Object.keys(m.duration)) {
    if (k === 'fast' || k === 'press' || k === 'hover' || k === 'max' || k === 'reduced') continue
    lines.push(decl(cssVarName.duration(k), `${m.duration.reduced}ms`))
  }
  for (const k of Object.keys(m.distance)) lines.push(decl(cssVarName.distance(k), '0px'))
  for (const k of Object.keys(m.scale)) lines.push(decl(cssVarName.scale(k), 1))
  lines.push(decl(cssVarName.stagger(), '0ms'))
  return lines
}

const block = (selector: string, lines: string[], indent = '') =>
  [`${indent}${selector} {`, ...lines.map((l) => `${indent}${l}`), `${indent}}`].join('\n')

export function emitCss(model: Model): string {
  const [light, dark] = THEMES
  return [
    `/* ${HEADER}。 */`,
    '/*',
    ' * 主题：<html data-theme="light|dark">；不写 data-theme 时跟随系统（prefers-color-scheme）。',
    ' * 局部主题：任意元素加 data-theme 即可，组件变量会在该元素上按新主题重新解析。',
    ' * 动效：系统开启"减弱动效"或 <html data-motion="reduce"> 时，位移与缩放归零、时长缩短，只剩淡入淡出；',
    ' *       data-motion="full" 可在应用内覆盖系统设置。',
    ' */',
    '',
    block(':root', foundation(model).slice(1)),
    '',
    block(`:root,\n[data-theme="${light}"]`, themeVars(model, light)),
    '',
    block(`[data-theme="${dark}"]`, themeVars(model, dark)),
    '',
    '@media (prefers-color-scheme: dark) {',
    block(`:root:not([data-theme="${light}"])`, themeVars(model, dark), '  '),
    '}',
    '',
    '/* 组件层：只引用语义变量 */',
    block(':root,\n[data-theme]', componentVars(model)),
    '',
    '@media (prefers-reduced-motion: reduce) {',
    block(':root:not([data-motion="full"])', reducedMotion(model), '  '),
    '}',
    '',
    block('[data-motion="reduce"]', reducedMotion(model)),
    '',
  ].join('\n')
}

/**
 * Tailwind 4 映射：先 `--*: initial` 清空 Tailwind 默认主题，再只放入 token。
 * 这样 bg-red-500、p-5、rounded-xl 这类非 token 的类名根本不会生成。
 * 用 `@theme inline`，工具类直接写 var(--zj-…)，在使用处按当前主题解析。
 */
export function emitTailwind(model: Model): string {
  const v = (name: string) => `var(${name})`
  const lines: string[] = ['  --*: initial;', '']
  lines.push('  /* 颜色：只有语义层 */')
  for (const k of Object.keys(model.color.light)) {
    lines.push(decl(`--color-${kebab(k)}`, v(cssVarName.color(k))))
  }
  lines.push('', '  /* 间距 */')
  for (const k of Object.keys(model.space))
    lines.push(decl(`--spacing-${k}`, v(cssVarName.space(k))))
  lines.push('', '  /* 圆角 */')
  for (const k of Object.keys(model.radius))
    lines.push(decl(`--radius-${kebab(k)}`, v(cssVarName.radius(k))))
  lines.push('', '  /* 阴影（深色主题为 none） */')
  for (const k of Object.keys(model.shadow.light)) {
    lines.push(decl(`--shadow-${kebab(k)}`, v(cssVarName.shadow(k))))
  }
  lines.push('', '  /* 字体与字重（只有 400 / 500） */')
  for (const k of Object.keys(model.fontFamily)) {
    lines.push(decl(`--font-${kebab(k)}`, v(cssVarName.fontFamily(k))))
  }
  for (const k of Object.keys(model.fontWeight)) {
    lines.push(decl(`--font-weight-${kebab(k)}`, v(cssVarName.fontWeight(k))))
  }
  lines.push('', '  /* 字号（含行高与字距） */')
  for (const k of Object.keys(model.typography)) {
    const name = kebab(k)
    lines.push(decl(`--text-${name}`, v(cssVarName.typeSize(k))))
    lines.push(decl(`--text-${name}--line-height`, v(cssVarName.typeLineHeight(k))))
    lines.push(decl(`--text-${name}--letter-spacing`, v(cssVarName.typeLetterSpacing(k))))
  }
  lines.push(
    '',
    '  /* 断点：手机 <768（默认，不加前缀）· 平板 768–1279 · PC ≥1280（媒体查询只能用字面值） */',
  )
  for (const [k, px] of Object.entries(model.breakpoint))
    lines.push(decl(`--breakpoint-${kebab(k)}`, `${px}px`))
  lines.push('', '  /* 动效：transition-colors 等默认用全局曲线与悬停时长 */')
  for (const k of Object.keys(model.motion.easing)) {
    lines.push(decl(`--ease-${kebab(k)}`, v(cssVarName.easing(k))))
  }
  lines.push(decl('--default-transition-duration', v(cssVarName.duration('hover'))))
  lines.push(decl('--default-transition-timing-function', v(cssVarName.easing('standard'))))
  return [
    `/* ${HEADER}。 */`,
    '/*',
    ' * 用法（admin 的入口 CSS）：',
    " *   @import 'tailwindcss';",
    " *   @import '@zhijing/tokens/tokens.css';",
    " *   @import '@zhijing/tokens/tailwind.css';",
    ' * 只允许 token 值：默认调色板、默认间距倍数、默认圆角/阴影/字号都已清空。',
    ' * 层级用 z-(--zj-z-modal) 这样的变量写法；任意值（如 p-[13px]）与裸色值由 web/tools/check-styles 禁止（pnpm lint:styles）。',
    ' */',
    '',
    block('@theme inline', lines),
    '',
  ].join('\n')
}
