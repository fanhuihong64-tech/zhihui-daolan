import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Logo, LogoMark, MARK, WORDMARK_ZH } from '../src/index.ts'

const brand = (name: string) => readFileSync(resolve(import.meta.dirname, '../brand', name), 'utf8')

describe('径印 logo', () => {
  it('图形标颜色只取 token 变量，浅深主题自动跟随', () => {
    const html = renderToStaticMarkup(<LogoMark />)
    expect(html).toContain('fill="var(--zj-brand-seal)"')
    expect(html).toContain('stroke="var(--zj-brand-on-seal)"')
    expect(html).not.toMatch(/#[0-9a-f]{6}/i)
  })

  it('有无障碍名称；作装饰时隐藏', () => {
    expect(renderToStaticMarkup(<LogoMark />)).toContain('<title>知径</title>')
    const hidden = renderToStaticMarkup(<Logo variant="inline" title={null} />)
    expect(hidden).toContain('aria-hidden="true"')
    expect(hidden).not.toContain('aria-label')
  })

  it('纯墨版用墨色印面', () => {
    expect(renderToStaticMarkup(<LogoMark tone="mono" />)).toContain('var(--zj-text-primary)')
  })

  it('静态 SVG 与组件同一套几何（改几何后要 pnpm gen）', () => {
    for (const f of ['mark.svg', 'mark-mono.svg', 'lockup-light.svg', 'lockup-dark.svg']) {
      expect(brand(f), f).toContain(`d="${MARK.trail}"`)
    }
    expect(brand('lockup-light.svg')).toContain(WORDMARK_ZH)
  })

  it('不用渐变、滤镜、投影', () => {
    for (const f of ['mark.svg', 'lockup-light.svg', 'lockup-dark.svg', 'appicon-adaptive.svg']) {
      expect(brand(f), f).not.toMatch(/Gradient|filter|feDropShadow/)
    }
  })
})
