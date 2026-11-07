// 由 web/packages/tokens/tokens.source.json 生成（在 web/ 下运行 pnpm gen），勿手改。

/** 主题名 */
export const themes = ['light', 'dark'] as const

/** 语义颜色的解析值（浅/深）。界面代码优先用 cssVar，主题切换才会自动跟随。 */
export const color = {
  light: {
    surface: {
      sidebar: '#F4F4F2',
      page: '#FAFAF9',
      card: '#FFFFFF',
      raised: '#F0F0EE',
      hover: 'rgb(23 23 21 / 0.04)',
      inverse: '#171715',
      inverseHover: '#242422',
      overlay: 'rgb(23 23 21 / 0.32)',
    },
    text: {
      primary: '#171715',
      secondary: '#52524F',
      muted: '#6D6D68',
      inverse: '#FAFAF9',
    },
    line: {
      hairline: 'rgb(23 23 21 / 0.08)',
      strong: 'rgb(23 23 21 / 0.16)',
    },
    accent: {
      primary: '#B4412A',
      fill: '#B4412A',
      fillHover: '#9E3822',
      onFill: '#FFFFFF',
      subtle: 'rgb(180 65 42 / 0.08)',
    },
    status: {
      success: '#157D47',
      successSubtle: 'rgb(21 125 71 / 0.08)',
      warning: '#9D5E00',
      warningSubtle: 'rgb(157 94 0 / 0.08)',
      danger: '#C62F48',
      dangerSubtle: 'rgb(198 47 72 / 0.08)',
      dangerFill: '#C62F48',
      dangerFillHover: '#AD2840',
      onDangerFill: '#FFFFFF',
    },
    focus: {
      ring: '#171715',
    },
  },
  dark: {
    surface: {
      sidebar: '#0F0F0E',
      page: '#151514',
      card: '#1B1B1A',
      raised: '#242422',
      hover: 'rgb(237 237 236 / 0.04)',
      inverse: '#EDEDEC',
      inverseHover: '#DCDCD9',
      overlay: 'rgb(0 0 0 / 0.56)',
    },
    text: {
      primary: '#EDEDEC',
      secondary: '#A1A1A0',
      muted: '#8B8B85',
      inverse: '#171715',
    },
    line: {
      hairline: 'rgb(237 237 236 / 0.08)',
      strong: 'rgb(237 237 236 / 0.16)',
    },
    accent: {
      primary: '#DB6848',
      fill: '#C0462C',
      fillHover: '#B4412A',
      onFill: '#FFFFFF',
      subtle: 'rgb(219 104 72 / 0.08)',
    },
    status: {
      success: '#4CC38A',
      successSubtle: 'rgb(76 195 138 / 0.08)',
      warning: '#E0A23B',
      warningSubtle: 'rgb(224 162 59 / 0.08)',
      danger: '#E85A6D',
      dangerSubtle: 'rgb(232 90 109 / 0.08)',
      dangerFill: '#C62F48',
      dangerFillHover: '#AD2840',
      onDangerFill: '#FFFFFF',
    },
    focus: {
      ring: '#EDEDEC',
    },
  },
} as const

/** 阴影（深色主题不用阴影，值为 none） */
export const shadow = {
  light: {
    sm: '0 1px 2px rgb(23 23 21 / 0.05)',
    lg: '0 8px 24px rgb(23 23 21 / 0.06)',
  },
  dark: {
    sm: 'none',
    lg: 'none',
  },
} as const

/** CSS 变量引用（随主题与"减弱动效"自动变化），配合 @zhijing/tokens/tokens.css 使用 */
export const cssVar = {
  color: {
    surface: {
      sidebar: 'var(--zj-surface-sidebar)',
      page: 'var(--zj-surface-page)',
      card: 'var(--zj-surface-card)',
      raised: 'var(--zj-surface-raised)',
      hover: 'var(--zj-surface-hover)',
      inverse: 'var(--zj-surface-inverse)',
      inverseHover: 'var(--zj-surface-inverse-hover)',
      overlay: 'var(--zj-surface-overlay)',
    },
    text: {
      primary: 'var(--zj-text-primary)',
      secondary: 'var(--zj-text-secondary)',
      muted: 'var(--zj-text-muted)',
      inverse: 'var(--zj-text-inverse)',
    },
    line: {
      hairline: 'var(--zj-line-hairline)',
      strong: 'var(--zj-line-strong)',
    },
    accent: {
      primary: 'var(--zj-accent-primary)',
      fill: 'var(--zj-accent-fill)',
      fillHover: 'var(--zj-accent-fill-hover)',
      onFill: 'var(--zj-accent-on-fill)',
      subtle: 'var(--zj-accent-subtle)',
    },
    status: {
      success: 'var(--zj-status-success)',
      successSubtle: 'var(--zj-status-success-subtle)',
      warning: 'var(--zj-status-warning)',
      warningSubtle: 'var(--zj-status-warning-subtle)',
      danger: 'var(--zj-status-danger)',
      dangerSubtle: 'var(--zj-status-danger-subtle)',
      dangerFill: 'var(--zj-status-danger-fill)',
      dangerFillHover: 'var(--zj-status-danger-fill-hover)',
      onDangerFill: 'var(--zj-status-on-danger-fill)',
    },
    focus: {
      ring: 'var(--zj-focus-ring)',
    },
  },
  shadow: {
    sm: 'var(--zj-shadow-sm)',
    lg: 'var(--zj-shadow-lg)',
  },
  space: {
    '0': 'var(--zj-space-0)',
    '1': 'var(--zj-space-1)',
    '2': 'var(--zj-space-2)',
    '3': 'var(--zj-space-3)',
    '4': 'var(--zj-space-4)',
    '6': 'var(--zj-space-6)',
    '8': 'var(--zj-space-8)',
    '12': 'var(--zj-space-12)',
    '16': 'var(--zj-space-16)',
    '24': 'var(--zj-space-24)',
  },
  radius: {
    tag: 'var(--zj-radius-tag)',
    control: 'var(--zj-radius-control)',
    card: 'var(--zj-radius-card)',
    panel: 'var(--zj-radius-panel)',
    round: 'var(--zj-radius-round)',
  },
  duration: {
    press: 'var(--zj-duration-press)',
    hover: 'var(--zj-duration-hover)',
    menu: 'var(--zj-duration-menu)',
    exit: 'var(--zj-duration-exit)',
    enter: 'var(--zj-duration-enter)',
    layout: 'var(--zj-duration-layout)',
    max: 'var(--zj-duration-max)',
    reduced: 'var(--zj-duration-reduced)',
  },
  easing: {
    standard: 'var(--zj-ease-standard)',
  },
  distance: {
    enterSm: 'var(--zj-distance-enter-sm)',
    enter: 'var(--zj-distance-enter)',
    enterLg: 'var(--zj-distance-enter-lg)',
  },
  scale: {
    press: 'var(--zj-scale-press)',
    pressLg: 'var(--zj-scale-press-lg)',
  },
  layout: {
    sidebar: 'var(--zj-layout-sidebar)',
    rail: 'var(--zj-layout-rail)',
    topbar: 'var(--zj-layout-topbar)',
    bottomNav: 'var(--zj-layout-bottom-nav)',
    sheet: 'var(--zj-layout-sheet)',
    dialog: 'var(--zj-layout-dialog)',
    dialogWide: 'var(--zj-layout-dialog-wide)',
    palette: 'var(--zj-layout-palette)',
    menu: 'var(--zj-layout-menu)',
    popover: 'var(--zj-layout-popover)',
    tooltip: 'var(--zj-layout-tooltip)',
    toast: 'var(--zj-layout-toast)',
    content: 'var(--zj-layout-content)',
  },
  zIndex: {
    base: 'var(--zj-z-base)',
    raised: 'var(--zj-z-raised)',
    sticky: 'var(--zj-z-sticky)',
    nav: 'var(--zj-z-nav)',
    dropdown: 'var(--zj-z-dropdown)',
    overlay: 'var(--zj-z-overlay)',
    modal: 'var(--zj-z-modal)',
    popover: 'var(--zj-z-popover)',
    toast: 'var(--zj-z-toast)',
    tooltip: 'var(--zj-z-tooltip)',
  },
  component: {
    button: {
      primary: {
        bg: 'var(--zj-button-primary-bg)',
        hoverBg: 'var(--zj-button-primary-hover-bg)',
        fg: 'var(--zj-button-primary-fg)',
        radius: 'var(--zj-button-primary-radius)',
      },
      publish: {
        bg: 'var(--zj-button-publish-bg)',
        hoverBg: 'var(--zj-button-publish-hover-bg)',
        fg: 'var(--zj-button-publish-fg)',
        radius: 'var(--zj-button-publish-radius)',
      },
      secondary: {
        bg: 'var(--zj-button-secondary-bg)',
        hoverBg: 'var(--zj-button-secondary-hover-bg)',
        fg: 'var(--zj-button-secondary-fg)',
        border: 'var(--zj-button-secondary-border)',
        radius: 'var(--zj-button-secondary-radius)',
      },
      danger: {
        bg: 'var(--zj-button-danger-bg)',
        hoverBg: 'var(--zj-button-danger-hover-bg)',
        fg: 'var(--zj-button-danger-fg)',
        radius: 'var(--zj-button-danger-radius)',
      },
    },
    input: {
      bg: 'var(--zj-input-bg)',
      fg: 'var(--zj-input-fg)',
      placeholder: 'var(--zj-input-placeholder)',
      border: 'var(--zj-input-border)',
      radius: 'var(--zj-input-radius)',
    },
    card: {
      bg: 'var(--zj-card-bg)',
      border: 'var(--zj-card-border)',
      shadow: 'var(--zj-card-shadow)',
      radius: 'var(--zj-card-radius)',
    },
    nav: {
      bg: 'var(--zj-nav-bg)',
      itemFg: 'var(--zj-nav-item-fg)',
      itemSelectedBg: 'var(--zj-nav-item-selected-bg)',
      itemSelectedFg: 'var(--zj-nav-item-selected-fg)',
      itemSelectedIndicator: 'var(--zj-nav-item-selected-indicator)',
    },
    popover: {
      bg: 'var(--zj-popover-bg)',
      border: 'var(--zj-popover-border)',
      shadow: 'var(--zj-popover-shadow)',
      radius: 'var(--zj-popover-radius)',
    },
  },
} as const

/** 间距（px，8pt 栅格） */
export const space = {
  '0': 0,
  '1': 4,
  '2': 8,
  '3': 12,
  '4': 16,
  '6': 24,
  '8': 32,
  '12': 48,
  '16': 64,
  '24': 96,
} as const

/** 圆角（px）：标签 · 控件 · 卡片 · 面板 · 圆形 */
export const radius = {
  tag: 6,
  control: 8,
  card: 12,
  panel: 16,
  round: 9999,
} as const

/** 焦点环（px） */
export const focus = {
  ringWidth: 2,
  ringOffset: 2,
} as const

/** 字号阶梯（px，letterSpacing 单位 em） */
export const typography = {
  caption: {
    fontSize: 12,
    lineHeight: 18,
    letterSpacing: 0,
  },
  small: {
    fontSize: 13,
    lineHeight: 20,
    letterSpacing: 0,
  },
  body: {
    fontSize: 14,
    lineHeight: 22,
    letterSpacing: 0,
  },
  bodyLarge: {
    fontSize: 16,
    lineHeight: 24,
    letterSpacing: 0,
  },
  title: {
    fontSize: 20,
    lineHeight: 28,
    letterSpacing: 0,
  },
  headline: {
    fontSize: 24,
    lineHeight: 32,
    letterSpacing: 0,
  },
  display: {
    fontSize: 32,
    lineHeight: 40,
    letterSpacing: 0,
  },
  hero: {
    fontSize: 44,
    lineHeight: 52,
    letterSpacing: -0.01,
  },
  terminalBody: {
    fontSize: 24,
    lineHeight: 32,
    letterSpacing: 0,
  },
  terminalTitle: {
    fontSize: 32,
    lineHeight: 40,
    letterSpacing: 0,
  },
  terminalHeadline: {
    fontSize: 48,
    lineHeight: 56,
    letterSpacing: 0,
  },
  terminalDisplay: {
    fontSize: 72,
    lineHeight: 80,
    letterSpacing: -0.01,
  },
  terminalCode: {
    fontSize: 120,
    lineHeight: 120,
    letterSpacing: -0.02,
  },
} as const

/** 字体栈 */
export const fontFamily = {
  sans: [
    'Geist',
    'ZJ Noto Sans SC',
    'HarmonyOS Sans SC',
    'PingFang SC',
    'Microsoft YaHei',
    'system-ui',
    'sans-serif',
  ],
  mono: [
    'Geist Mono',
    'ZJ Noto Sans SC',
    'HarmonyOS Sans SC',
    'ui-monospace',
    'SFMono-Regular',
    'Menlo',
    'monospace',
  ],
} as const

/** 字重：只有 400 与 500 */
export const fontWeight = {
  regular: 400,
  medium: 500,
} as const

/** 断点下沿（px）：手机 <768 · 平板 768–1279 · PC ≥1280 */
export const breakpoint = {
  tablet: 768,
  desktop: 1280,
} as const

/** 最小触控目标（px）：后台 ≥44 · 终端 ≥64 */
export const touchTarget = {
  admin: 44,
  terminal: 64,
} as const

/** 控件高度（px） */
export const controlHeight = {
  sm: 32,
  md: 36,
  lg: 44,
} as const

/** 后台布局尺寸（px）：侧栏、图标栏、顶栏、抽屉与弹窗宽度 */
export const layout = {
  sidebar: 240,
  rail: 64,
  topbar: 56,
  bottomNav: 56,
  sheet: 400,
  dialog: 480,
  dialogWide: 640,
  palette: 560,
  menu: 200,
  popover: 288,
  tooltip: 240,
  toast: 360,
  content: 1440,
} as const

/** 层级 */
export const zIndex = {
  base: 0,
  raised: 10,
  sticky: 100,
  nav: 200,
  dropdown: 1000,
  overlay: 1100,
  modal: 1200,
  popover: 1300,
  toast: 1400,
  tooltip: 1500,
} as const

/** 动效（时长单位 ms） */
export const motion = {
  duration: {
    press: 120,
    hover: 160,
    menu: 200,
    exit: 200,
    enter: 320,
    layout: 320,
    max: 350,
    reduced: 160,
  },
  easing: {
    standard: [0.22, 1, 0.36, 1],
  },
  easingCss: {
    standard: 'cubic-bezier(0.22, 1, 0.36, 1)',
  },
  distance: {
    enterSm: 6,
    enter: 8,
    enterLg: 12,
  },
  scale: {
    press: 0.98,
    pressLg: 0.97,
  },
  spring: {
    stiffness: 380,
    damping: 34,
    mass: 1,
    dampingRatio: 0.8721,
  },
  stagger: {
    interval: 40,
    maxItems: 6,
  },
} as const

export type Theme = (typeof themes)[number]

/** 语义颜色 key */
export type SemanticColor =
  | 'surface.sidebar'
  | 'surface.page'
  | 'surface.card'
  | 'surface.raised'
  | 'surface.hover'
  | 'surface.inverse'
  | 'surface.inverseHover'
  | 'surface.overlay'
  | 'text.primary'
  | 'text.secondary'
  | 'text.muted'
  | 'text.inverse'
  | 'line.hairline'
  | 'line.strong'
  | 'accent.primary'
  | 'accent.fill'
  | 'accent.fillHover'
  | 'accent.onFill'
  | 'accent.subtle'
  | 'status.success'
  | 'status.successSubtle'
  | 'status.warning'
  | 'status.warningSubtle'
  | 'status.danger'
  | 'status.dangerSubtle'
  | 'status.dangerFill'
  | 'status.dangerFillHover'
  | 'status.onDangerFill'
  | 'focus.ring'

/** 组件 token key */
export type ComponentToken =
  | 'button.primary.bg'
  | 'button.primary.hoverBg'
  | 'button.primary.fg'
  | 'button.primary.radius'
  | 'button.publish.bg'
  | 'button.publish.hoverBg'
  | 'button.publish.fg'
  | 'button.publish.radius'
  | 'button.secondary.bg'
  | 'button.secondary.hoverBg'
  | 'button.secondary.fg'
  | 'button.secondary.border'
  | 'button.secondary.radius'
  | 'button.danger.bg'
  | 'button.danger.hoverBg'
  | 'button.danger.fg'
  | 'button.danger.radius'
  | 'input.bg'
  | 'input.fg'
  | 'input.placeholder'
  | 'input.border'
  | 'input.radius'
  | 'card.bg'
  | 'card.border'
  | 'card.shadow'
  | 'card.radius'
  | 'nav.bg'
  | 'nav.itemFg'
  | 'nav.itemSelectedBg'
  | 'nav.itemSelectedFg'
  | 'nav.itemSelectedIndicator'
  | 'popover.bg'
  | 'popover.border'
  | 'popover.shadow'
  | 'popover.radius'
