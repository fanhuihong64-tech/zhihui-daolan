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
      overlay: 'rgb(23 23 21 / 0.48)',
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
      secondary: '#2B5F92',
      secondaryHover: '#24537F',
      secondarySubtle: 'rgb(43 95 146 / 0.08)',
    },
    status: {
      success: '#2C7653',
      successSubtle: 'rgb(44 118 83 / 0.08)',
      warning: '#8A5E00',
      warningSubtle: 'rgb(138 94 0 / 0.08)',
      danger: '#BA2A52',
      dangerSubtle: 'rgb(186 42 82 / 0.08)',
      info: '#2B5F92',
      infoSubtle: 'rgb(43 95 146 / 0.08)',
      dangerFill: '#BA2A52',
      dangerFillHover: '#9E2246',
      onDangerFill: '#FFFFFF',
    },
    map: {
      poi: '#171715',
      poiRing: '#FFFFFF',
      selected: '#2B5F92',
      youAreHere: '#B4412A',
      device: '#171715',
      route: '#2B5F92',
      highlight: 'rgb(226 164 58 / 0.32)',
    },
    dataviz: {
      '1': '#326699',
      '2': '#F2AF30',
      '3': '#BD4C31',
      '4': '#038C65',
      '5': '#8BBFDE',
      '6': '#5E3312',
      '7': '#D06188',
      '8': '#27303B',
    },
    tag: {
      cinnabar: {
        dot: '#B4412A',
        text: '#9E3822',
        bg: 'rgb(180 65 42 / 0.1)',
      },
      ochre: {
        dot: '#9C6440',
        text: '#7E4F30',
        bg: 'rgb(156 100 64 / 0.1)',
      },
      gamboge: {
        dot: '#E2A43A',
        text: '#7A5300',
        bg: 'rgb(226 164 58 / 0.1)',
      },
      malachite: {
        dot: '#2C7653',
        text: '#23664A',
        bg: 'rgb(44 118 83 / 0.1)',
      },
      azurite: {
        dot: '#2B5F92',
        text: '#24537F',
        bg: 'rgb(43 95 146 / 0.1)',
      },
      sky: {
        dot: '#4E93C2',
        text: '#2B6A93',
        bg: 'rgb(78 147 194 / 0.1)',
      },
      rouge: {
        dot: '#BE2D4E',
        text: '#A3274A',
        bg: 'rgb(190 45 78 / 0.1)',
      },
      ink: {
        dot: '#52524F',
        text: '#3F3F3C',
        bg: 'rgb(82 82 79 / 0.1)',
      },
    },
    brand: {
      seal: '#B4412A',
      onSeal: '#FFFFFF',
      night: '#141B24',
      nightRaised: '#1A2330',
      paper: '#F6F3EC',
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
      secondary: '#82AADB',
      secondaryHover: '#8DB3E0',
      secondarySubtle: 'rgb(130 170 219 / 0.08)',
    },
    status: {
      success: '#5DBE8E',
      successSubtle: 'rgb(93 190 142 / 0.08)',
      warning: '#E6B24F',
      warningSubtle: 'rgb(230 178 79 / 0.08)',
      danger: '#EE6E8A',
      dangerSubtle: 'rgb(238 110 138 / 0.08)',
      info: '#82AADB',
      infoSubtle: 'rgb(130 170 219 / 0.08)',
      dangerFill: '#BA2A52',
      dangerFillHover: '#9E2246',
      onDangerFill: '#FFFFFF',
    },
    map: {
      poi: '#EDEDEC',
      poiRing: '#1B1B1A',
      selected: '#82AADB',
      youAreHere: '#DB6848',
      device: '#EDEDEC',
      route: '#82AADB',
      highlight: 'rgb(230 178 79 / 0.32)',
    },
    dataviz: {
      '1': '#6FA1D4',
      '2': '#FBB633',
      '3': '#E96849',
      '4': '#6AD4A9',
      '5': '#A7D1EA',
      '6': '#955C32',
      '7': '#E383A2',
      '8': '#D6E8FF',
    },
    tag: {
      cinnabar: {
        dot: '#B4412A',
        text: '#E58A6E',
        bg: 'rgb(180 65 42 / 0.16)',
      },
      ochre: {
        dot: '#9C6440',
        text: '#D3A27D',
        bg: 'rgb(156 100 64 / 0.16)',
      },
      gamboge: {
        dot: '#E2A43A',
        text: '#E9BC64',
        bg: 'rgb(226 164 58 / 0.16)',
      },
      malachite: {
        dot: '#2C7653',
        text: '#6CC89A',
        bg: 'rgb(44 118 83 / 0.16)',
      },
      azurite: {
        dot: '#2B5F92',
        text: '#8DB3E0',
        bg: 'rgb(43 95 146 / 0.16)',
      },
      sky: {
        dot: '#4E93C2',
        text: '#9CCBEA',
        bg: 'rgb(78 147 194 / 0.16)',
      },
      rouge: {
        dot: '#BE2D4E',
        text: '#EE8197',
        bg: 'rgb(190 45 78 / 0.16)',
      },
      ink: {
        dot: '#52524F',
        text: '#BDBDBA',
        bg: 'rgb(82 82 79 / 0.16)',
      },
    },
    brand: {
      seal: '#B4412A',
      onSeal: '#FFFFFF',
      night: '#141B24',
      nightRaised: '#1A2330',
      paper: '#F6F3EC',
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
      secondary: 'var(--zj-accent-secondary)',
      secondaryHover: 'var(--zj-accent-secondary-hover)',
      secondarySubtle: 'var(--zj-accent-secondary-subtle)',
    },
    status: {
      success: 'var(--zj-status-success)',
      successSubtle: 'var(--zj-status-success-subtle)',
      warning: 'var(--zj-status-warning)',
      warningSubtle: 'var(--zj-status-warning-subtle)',
      danger: 'var(--zj-status-danger)',
      dangerSubtle: 'var(--zj-status-danger-subtle)',
      info: 'var(--zj-status-info)',
      infoSubtle: 'var(--zj-status-info-subtle)',
      dangerFill: 'var(--zj-status-danger-fill)',
      dangerFillHover: 'var(--zj-status-danger-fill-hover)',
      onDangerFill: 'var(--zj-status-on-danger-fill)',
    },
    map: {
      poi: 'var(--zj-map-poi)',
      poiRing: 'var(--zj-map-poi-ring)',
      selected: 'var(--zj-map-selected)',
      youAreHere: 'var(--zj-map-you-are-here)',
      device: 'var(--zj-map-device)',
      route: 'var(--zj-map-route)',
      highlight: 'var(--zj-map-highlight)',
    },
    dataviz: {
      '1': 'var(--zj-dataviz-1)',
      '2': 'var(--zj-dataviz-2)',
      '3': 'var(--zj-dataviz-3)',
      '4': 'var(--zj-dataviz-4)',
      '5': 'var(--zj-dataviz-5)',
      '6': 'var(--zj-dataviz-6)',
      '7': 'var(--zj-dataviz-7)',
      '8': 'var(--zj-dataviz-8)',
    },
    tag: {
      cinnabar: {
        dot: 'var(--zj-tag-cinnabar-dot)',
        text: 'var(--zj-tag-cinnabar-text)',
        bg: 'var(--zj-tag-cinnabar-bg)',
      },
      ochre: {
        dot: 'var(--zj-tag-ochre-dot)',
        text: 'var(--zj-tag-ochre-text)',
        bg: 'var(--zj-tag-ochre-bg)',
      },
      gamboge: {
        dot: 'var(--zj-tag-gamboge-dot)',
        text: 'var(--zj-tag-gamboge-text)',
        bg: 'var(--zj-tag-gamboge-bg)',
      },
      malachite: {
        dot: 'var(--zj-tag-malachite-dot)',
        text: 'var(--zj-tag-malachite-text)',
        bg: 'var(--zj-tag-malachite-bg)',
      },
      azurite: {
        dot: 'var(--zj-tag-azurite-dot)',
        text: 'var(--zj-tag-azurite-text)',
        bg: 'var(--zj-tag-azurite-bg)',
      },
      sky: {
        dot: 'var(--zj-tag-sky-dot)',
        text: 'var(--zj-tag-sky-text)',
        bg: 'var(--zj-tag-sky-bg)',
      },
      rouge: {
        dot: 'var(--zj-tag-rouge-dot)',
        text: 'var(--zj-tag-rouge-text)',
        bg: 'var(--zj-tag-rouge-bg)',
      },
      ink: {
        dot: 'var(--zj-tag-ink-dot)',
        text: 'var(--zj-tag-ink-text)',
        bg: 'var(--zj-tag-ink-bg)',
      },
    },
    brand: {
      seal: 'var(--zj-brand-seal)',
      onSeal: 'var(--zj-brand-on-seal)',
      night: 'var(--zj-brand-night)',
      nightRaised: 'var(--zj-brand-night-raised)',
      paper: 'var(--zj-brand-paper)',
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
    fast: 'var(--zj-duration-fast)',
    base: 'var(--zj-duration-base)',
    slow: 'var(--zj-duration-slow)',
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
    navItem: 'var(--zj-layout-nav-item)',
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
    overlayStacked: 'var(--zj-z-overlay-stacked)',
    modalStacked: 'var(--zj-z-modal-stacked)',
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
    badge: {
      success: {
        fg: 'var(--zj-badge-success-fg)',
        bg: 'var(--zj-badge-success-bg)',
      },
      warning: {
        fg: 'var(--zj-badge-warning-fg)',
        bg: 'var(--zj-badge-warning-bg)',
      },
      danger: {
        fg: 'var(--zj-badge-danger-fg)',
        bg: 'var(--zj-badge-danger-bg)',
      },
      info: {
        fg: 'var(--zj-badge-info-fg)',
        bg: 'var(--zj-badge-info-bg)',
      },
      neutral: {
        fg: 'var(--zj-badge-neutral-fg)',
        bg: 'var(--zj-badge-neutral-bg)',
      },
    },
    link: {
      fg: 'var(--zj-link-fg)',
      hoverFg: 'var(--zj-link-hover-fg)',
    },
    chart: {
      series: {
        '1': 'var(--zj-chart-series-1)',
        '2': 'var(--zj-chart-series-2)',
        '3': 'var(--zj-chart-series-3)',
        '4': 'var(--zj-chart-series-4)',
        '5': 'var(--zj-chart-series-5)',
        '6': 'var(--zj-chart-series-6)',
        '7': 'var(--zj-chart-series-7)',
        '8': 'var(--zj-chart-series-8)',
      },
    },
    mapMarker: {
      default: {
        fill: 'var(--zj-map-marker-default-fill)',
        ring: 'var(--zj-map-marker-default-ring)',
      },
      selected: {
        fill: 'var(--zj-map-marker-selected-fill)',
        ring: 'var(--zj-map-marker-selected-ring)',
        halo: 'var(--zj-map-marker-selected-halo)',
      },
      youAreHere: {
        fill: 'var(--zj-map-marker-you-are-here-fill)',
        ring: 'var(--zj-map-marker-you-are-here-ring)',
      },
      device: {
        fill: 'var(--zj-map-marker-device-fill)',
        ring: 'var(--zj-map-marker-device-ring)',
      },
      route: {
        stroke: 'var(--zj-map-marker-route-stroke)',
      },
    },
    tagChip: {
      cinnabar: {
        dot: 'var(--zj-tag-chip-cinnabar-dot)',
        fg: 'var(--zj-tag-chip-cinnabar-fg)',
        bg: 'var(--zj-tag-chip-cinnabar-bg)',
      },
      ochre: {
        dot: 'var(--zj-tag-chip-ochre-dot)',
        fg: 'var(--zj-tag-chip-ochre-fg)',
        bg: 'var(--zj-tag-chip-ochre-bg)',
      },
      gamboge: {
        dot: 'var(--zj-tag-chip-gamboge-dot)',
        fg: 'var(--zj-tag-chip-gamboge-fg)',
        bg: 'var(--zj-tag-chip-gamboge-bg)',
      },
      malachite: {
        dot: 'var(--zj-tag-chip-malachite-dot)',
        fg: 'var(--zj-tag-chip-malachite-fg)',
        bg: 'var(--zj-tag-chip-malachite-bg)',
      },
      azurite: {
        dot: 'var(--zj-tag-chip-azurite-dot)',
        fg: 'var(--zj-tag-chip-azurite-fg)',
        bg: 'var(--zj-tag-chip-azurite-bg)',
      },
      sky: {
        dot: 'var(--zj-tag-chip-sky-dot)',
        fg: 'var(--zj-tag-chip-sky-fg)',
        bg: 'var(--zj-tag-chip-sky-bg)',
      },
      rouge: {
        dot: 'var(--zj-tag-chip-rouge-dot)',
        fg: 'var(--zj-tag-chip-rouge-fg)',
        bg: 'var(--zj-tag-chip-rouge-bg)',
      },
      ink: {
        dot: 'var(--zj-tag-chip-ink-dot)',
        fg: 'var(--zj-tag-chip-ink-fg)',
        bg: 'var(--zj-tag-chip-ink-bg)',
      },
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
  control: 10,
  card: 14,
  panel: 18,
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
  sidebar: 264,
  rail: 72,
  navItem: 40,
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
  overlayStacked: 1250,
  modalStacked: 1260,
  popover: 1300,
  toast: 1400,
  tooltip: 1500,
} as const

/** 动效（时长单位 ms） */
export const motion = {
  duration: {
    fast: 120,
    base: 200,
    slow: 320,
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
  | 'accent.secondary'
  | 'accent.secondaryHover'
  | 'accent.secondarySubtle'
  | 'status.success'
  | 'status.successSubtle'
  | 'status.warning'
  | 'status.warningSubtle'
  | 'status.danger'
  | 'status.dangerSubtle'
  | 'status.info'
  | 'status.infoSubtle'
  | 'status.dangerFill'
  | 'status.dangerFillHover'
  | 'status.onDangerFill'
  | 'map.poi'
  | 'map.poiRing'
  | 'map.selected'
  | 'map.youAreHere'
  | 'map.device'
  | 'map.route'
  | 'map.highlight'
  | 'dataviz.1'
  | 'dataviz.2'
  | 'dataviz.3'
  | 'dataviz.4'
  | 'dataviz.5'
  | 'dataviz.6'
  | 'dataviz.7'
  | 'dataviz.8'
  | 'tag.cinnabar.dot'
  | 'tag.cinnabar.text'
  | 'tag.cinnabar.bg'
  | 'tag.ochre.dot'
  | 'tag.ochre.text'
  | 'tag.ochre.bg'
  | 'tag.gamboge.dot'
  | 'tag.gamboge.text'
  | 'tag.gamboge.bg'
  | 'tag.malachite.dot'
  | 'tag.malachite.text'
  | 'tag.malachite.bg'
  | 'tag.azurite.dot'
  | 'tag.azurite.text'
  | 'tag.azurite.bg'
  | 'tag.sky.dot'
  | 'tag.sky.text'
  | 'tag.sky.bg'
  | 'tag.rouge.dot'
  | 'tag.rouge.text'
  | 'tag.rouge.bg'
  | 'tag.ink.dot'
  | 'tag.ink.text'
  | 'tag.ink.bg'
  | 'brand.seal'
  | 'brand.onSeal'
  | 'brand.night'
  | 'brand.nightRaised'
  | 'brand.paper'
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
  | 'badge.success.fg'
  | 'badge.success.bg'
  | 'badge.warning.fg'
  | 'badge.warning.bg'
  | 'badge.danger.fg'
  | 'badge.danger.bg'
  | 'badge.info.fg'
  | 'badge.info.bg'
  | 'badge.neutral.fg'
  | 'badge.neutral.bg'
  | 'link.fg'
  | 'link.hoverFg'
  | 'chart.series.1'
  | 'chart.series.2'
  | 'chart.series.3'
  | 'chart.series.4'
  | 'chart.series.5'
  | 'chart.series.6'
  | 'chart.series.7'
  | 'chart.series.8'
  | 'mapMarker.default.fill'
  | 'mapMarker.default.ring'
  | 'mapMarker.selected.fill'
  | 'mapMarker.selected.ring'
  | 'mapMarker.selected.halo'
  | 'mapMarker.youAreHere.fill'
  | 'mapMarker.youAreHere.ring'
  | 'mapMarker.device.fill'
  | 'mapMarker.device.ring'
  | 'mapMarker.route.stroke'
  | 'tagChip.cinnabar.dot'
  | 'tagChip.cinnabar.fg'
  | 'tagChip.cinnabar.bg'
  | 'tagChip.ochre.dot'
  | 'tagChip.ochre.fg'
  | 'tagChip.ochre.bg'
  | 'tagChip.gamboge.dot'
  | 'tagChip.gamboge.fg'
  | 'tagChip.gamboge.bg'
  | 'tagChip.malachite.dot'
  | 'tagChip.malachite.fg'
  | 'tagChip.malachite.bg'
  | 'tagChip.azurite.dot'
  | 'tagChip.azurite.fg'
  | 'tagChip.azurite.bg'
  | 'tagChip.sky.dot'
  | 'tagChip.sky.fg'
  | 'tagChip.sky.bg'
  | 'tagChip.rouge.dot'
  | 'tagChip.rouge.fg'
  | 'tagChip.rouge.bg'
  | 'tagChip.ink.dot'
  | 'tagChip.ink.fg'
  | 'tagChip.ink.bg'
