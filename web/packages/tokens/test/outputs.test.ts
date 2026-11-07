import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { compile } from 'tailwindcss'
import { describe, expect, it } from 'vitest'
import { cssVarName } from '../scripts/lib/emit-css.ts'
import { camel } from '../scripts/lib/model.ts'
import { CSS_FILE, KOTLIN_FILE, TAILWIND_FILE } from '../scripts/lib/paths.ts'
import { applyTheme, color, cssVar, isTheme, motion, type SemanticColor } from '../src/index.ts'

const css = readFileSync(CSS_FILE, 'utf8')
const kotlin = readFileSync(KOTLIN_FILE, 'utf8')
const semanticKeys = flatKeys(color.light)

/** 取某个选择器块的内容（生成物结构固定，按块起止切） */
function blockOf(selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`没有 ${selector} 块`)
  return css.slice(start, css.indexOf('}', start))
}

describe('CSS 变量产物', () => {
  const colorKeys = flatKeys(color.light)
  it('浅色、深色、跟随系统三块都有完整的语义颜色', () => {
    expect(colorKeys.length).toBeGreaterThan(0)
    const blocks = [
      blockOf(':root,\n[data-theme="light"]'),
      blockOf('[data-theme="dark"]'),
      blockOf('  :root:not([data-theme="light"])'),
    ]
    expect(css).toContain('@media (prefers-color-scheme: dark)')
    for (const block of blocks) {
      for (const k of flatKeys(color.light)) expect(block, k).toContain(`${cssVarName.color(k)}:`)
    }
  })

  it('减弱动效：系统设置与 data-motion="reduce" 都把位移、缩放归零', () => {
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    const reduce = blockOf('[data-motion="reduce"]')
    expect(reduce).toContain('--zj-distance-enter: 0px')
    expect(reduce).toContain('--zj-scale-press: 1')
  })

  it('后台布局尺寸以 --zj-layout-* 输出', () => {
    expect(css).toContain('--zj-layout-sidebar: 240px')
    expect(css).toContain('--zj-layout-sheet: 400px')
  })

  it('深色主题不用阴影', () => {
    expect(blockOf('[data-theme="dark"]')).toContain('--zj-shadow-lg: none')
  })

  it('不出现被禁止的写法', () => {
    const all = css + readFileSync(TAILWIND_FILE, 'utf8')
    expect(all).not.toMatch(
      /transition:\s*all|transition-all|linear-gradient|text-shadow|font-weight:\s*[6-9]00/,
    )
  })
})

describe('Tailwind 4 映射只允许 token 值', async () => {
  const require = createRequire(import.meta.url)
  const twDir = dirname(require.resolve('tailwindcss/package.json'))
  const compiler = await compile(
    `@import 'tailwindcss/theme.css';\n${readFileSync(TAILWIND_FILE, 'utf8')}\n@tailwind utilities;`,
    {
      base: twDir,
      loadStylesheet: async (id) => {
        const path = id === 'tailwindcss/theme.css' ? join(twDir, 'theme.css') : id
        return { path, base: twDir, content: readFileSync(path, 'utf8') }
      },
    },
  )
  const out = (candidates: string[]) => compiler.build(candidates)

  it.each([
    ['bg-surface-page', 'var(--zj-surface-page)'],
    ['text-text-primary', 'var(--zj-text-primary)'],
    ['bg-accent-fill', 'var(--zj-accent-fill)'],
    ['p-4', 'var(--zj-space-4)'],
    ['rounded-card', 'var(--zj-radius-card)'],
    ['shadow-lg', 'var(--zj-shadow-lg)'],
    ['text-body', 'var(--zj-type-body-size)'],
    ['font-medium', 'var(--zj-font-weight-medium)'],
    ['desktop:p-2', '1280px'],
  ])('%s → %s', (cls, expected) => {
    expect(out([cls])).toContain(expected)
  })

  // 任意值（p-[13px]）Tailwind 总会生成，由 D5 起的检查脚本拦截；这里只断言具名类
  it.each(['bg-red-500', 'p-5', 'rounded-xl', 'font-bold', 'md:p-2', 'text-sm', 'shadow-2xl'])(
    '%s 不生成（不是 token）',
    (cls) => {
      expect(out([cls])).not.toContain(`.${cls.replace(':', '\\:')}`)
    },
  )
})

describe('Kotlin 产物', () => {
  it('浅/深两套 ZjColorScheme 字段齐全', () => {
    for (const k of semanticKeys) {
      expect(kotlin).toContain(`val ${camel(k)}: Color,`)
      expect(
        kotlin.match(new RegExp(`\\b${camel(k)} = Color\\(0x[0-9A-F]{8}\\)`, 'g')),
      ).toHaveLength(2)
    }
    expect(kotlin).toContain('package com.zhijing.core.generated')
    expect(kotlin).toContain('CubicBezierEasing(0.22f, 1.0f, 0.36f, 1.0f)')
  })
})

describe('TS 入口', () => {
  it('常量与 CSS 变量引用', () => {
    expect(color.light.surface.page).toBe('#FAFAF9')
    expect(cssVar.color.accent.primary).toBe('var(--zj-accent-primary)')
    expect(cssVar.component.button.primary.bg).toBe('var(--zj-button-primary-bg)')
    expect(motion.easing.standard).toEqual([0.22, 1, 0.36, 1])
    const key: SemanticColor = 'surface.page'
    expect(key).toBe('surface.page')
  })

  it('applyTheme：system 移除属性，交给系统', () => {
    const attrs = new Map<string, string>()
    const root = {
      setAttribute: (n: string, v: string) => void attrs.set(n, v),
      removeAttribute: (n: string) => void attrs.delete(n),
    }
    applyTheme('dark', root)
    expect(attrs.get('data-theme')).toBe('dark')
    applyTheme('system', root)
    expect(attrs.has('data-theme')).toBe(false)
    expect(isTheme('light')).toBe(true)
    expect(isTheme('sepia')).toBe(false)
  })
})

function flatKeys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? flatKeys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  )
}
