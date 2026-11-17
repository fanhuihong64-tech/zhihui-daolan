import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * 动效（三·②）的三条硬规矩：
 * - 时长与曲线来自 token：按下 150 / 松手 220 / 落定 220 / 行进 200 / 退场 180，唯一曲线 0.22,1,0.36,1；
 * - 只用 transform / opacity / box-shadow（含独立的 translate），不用 transition-all；
 * - prefers-reduced-motion（或应用里「减弱动效」）下全部直接切换：transition: none、animation: none。
 * 直接读样式源码；浏览器里的最终效果由 e2e / 截图看。
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const TOKENS = read('../src/objects/tokens.css')
const COMPONENTS = read('../src/objects/components.css')
const LAYOUT = read('../src/objects/layout.css')
const UI = read('../../../packages/ui/src/styles.css')
const UI_BUTTON = read('../../../packages/ui/src/button.tsx')

/** 找 `[data-motion="reduce"]` 开头的单条规则，看它是否覆盖某个类并真的关掉动效 */
function reduceRule(css: string, marker: string): boolean {
  for (const m of css.matchAll(/[^{}]*\[data-motion="reduce"\][^{}]*\{[^}]*\}/g)) {
    if (m[0].includes(marker) && /transition:\s*none/.test(m[0])) return true
  }
  return false
}

/** 找 `@media (prefers-reduced-motion: reduce)` 里的规则（带 :root:not 的 full 例外） */
function mediaRule(css: string, marker: string): boolean {
  const at = css.indexOf('@media (prefers-reduced-motion: reduce)')
  if (at < 0) return false
  for (const m of css.slice(at).matchAll(/:root:not\(\[data-motion="full"\]\)[^{}]*\{[^}]*\}/g)) {
    if (m[0].includes(marker) && /transition:\s*none/.test(m[0])) return true
  }
  return false
}

const DURATIONS = [
  ['--zj-obj-dur-press', '150ms'],
  ['--zj-obj-dur-release', '220ms'],
  ['--zj-obj-dur-settle', '220ms'],
  ['--zj-obj-dur-row', '200ms'],
  ['--zj-obj-dur-row-out', '180ms'],
] as const

describe('动效 token', () => {
  it('时长档位都在 150–240ms 之间，曲线只有一条', () => {
    for (const [name, value] of DURATIONS) {
      expect(TOKENS, `${name} 应当是 ${value}`).toContain(`${name}: ${value};`)
      const ms = Number.parseInt(value, 10)
      expect(ms).toBeGreaterThanOrEqual(150)
      expect(ms).toBeLessThanOrEqual(240)
    }
    expect(TOKENS).toContain('--zj-obj-ease: cubic-bezier(0.22, 1, 0.36, 1);')
  })

  it('按下比松手短：进入按压态跟手，回弹落点收得住', () => {
    expect(TOKENS).toContain('--zj-obj-dur-press: 150ms;')
    expect(TOKENS).toContain('--zj-obj-dur-release: 220ms;')
  })

  it('没有任何 transition-all', () => {
    for (const [name, css] of [
      ['tokens.css', TOKENS],
      ['components.css', COMPONENTS],
      ['layout.css', LAYOUT],
      ['ui/styles.css', UI],
    ] as const) {
      expect(css, `${name} 出现 transition-all`).not.toMatch(/transition(-property)?:\s*all\b/)
    }
    expect(UI_BUTTON).not.toContain('transition-all')
  })
})

describe('按钮：按下 → 回弹 → 保存落定', () => {
  it('松手用 release 档、按下收到 press 档（同一条曲线）', () => {
    expect(COMPONENTS).toMatch(
      /\.zj-obj-btn \{[\s\S]*?transform var\(--zj-obj-dur-release\) var\(--zj-obj-ease\)/,
    )
    expect(COMPONENTS).toMatch(
      /\.zj-obj-btn:active[^{]*\{[^}]*transition-duration:\s*var\(--zj-obj-dur-press\)/,
    )
  })

  it('保存落定只动 transform：忙时微沉，完成后松开', () => {
    expect(COMPONENTS).toMatch(
      /\.zj-obj-btn\[aria-busy="true"\]\s*\{[^}]*transform:\s*translateY\(var\(--zj-obj-settle-press\)\) scale\(var\(--zj-obj-settle-scale\)\)/,
    )
    expect(UI).toMatch(/\.zj-btn\[aria-busy="true"\]\s*\{[^}]*transform:/)
  })

  it('共用按钮按下 120、松手 200：组件的类上写死两档', () => {
    expect(UI_BUTTON).toContain('duration-(--zj-duration-base)')
    expect(UI_BUTTON).toContain('active:duration-(--zj-duration-press)')
  })
})

describe('列表：新增轻落、删除收起、位置变化不跳', () => {
  it('DataTable 行有位置过渡与新行入场（@starting-style），只用 transform / translate / opacity', () => {
    expect(UI).toMatch(
      /\.zj-table__row\s*\{[^}]*transition:[\s\S]*?transform var\(--zj-duration-base\)/,
    )
    expect(UI).toMatch(/@starting-style\s*\{[^}]*\.zj-table__row/)
    expect(UI).toMatch(/\.zj-table__row--out\s*\{[^}]*animation:\s*zj-row-out/)
    expect(UI).not.toMatch(/zj-row-out[^}]*\b(width|height|top|left)\b/)
  })

  it('纸面行与设备行新增淡入轻落', () => {
    expect(COMPONENTS).toMatch(
      /\.zj-obj-card--row\s*\{[^}]*transition:[\s\S]*?translate var\(--zj-obj-dur-row\)/,
    )
    expect(COMPONENTS).toMatch(/@starting-style\s*\{[^}]*\.zj-obj-card--row/)
    expect(LAYOUT).toMatch(
      /\.zj-device-list > li\s*\{[^}]*transition:\s*translate var\(--zj-obj-dur-row\)/,
    )
  })

  it('抽屉与弹窗的开合改成同一条曲线的 200ms（原来是弹簧）', () => {
    const motion = read('../../../packages/ui/src/lib/provider-base.tsx')
    expect(motion).toContain('sheetRight: retime(p.sheetRight)')
    expect(motion).toContain('sheetBottom: retime(p.sheetBottom)')
    expect(motion).toContain('dialog: retime(p.dialog)')
    expect(motion).toContain("type: 'tween'")
    expect(motion).toContain('duration: tokens.duration.base / 1000')
  })
})

describe('减弱动效：全部直接切换', () => {
  const cases: readonly [string, string, string][] = [
    ['后台按钮', COMPONENTS, '.zj-obj-btn'],
    ['后台纸面行', COMPONENTS, '.zj-obj-card--row'],
    ['概览设备行', COMPONENTS, '.zj-device-list > li'],
    ['共用按钮', UI, '.zj-btn'],
    ['表格行', UI, '.zj-table__row'],
  ]

  for (const [label, css, marker] of cases) {
    it(`${label}：应用内减弱 + 系统 prefers-reduced-motion 都关掉过渡`, () => {
      expect(reduceRule(css, marker), `${label} 缺 [data-motion="reduce"] 规则`).toBe(true)
      expect(mediaRule(css, marker), `${label} 缺系统偏好下的规则`).toBe(true)
    })
  }

  it('外壳底在减弱动效时退回一块纯纸面（没有背景渐变）', () => {
    expect(LAYOUT).toMatch(
      /\[data-motion="reduce"\][^{]*\.zj-shell[^{]*\{[^}]*background-image:\s*none/,
    )
    expect(LAYOUT).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.zj-shell\s*\{[^}]*background-image:\s*none/,
    )
  })
})
