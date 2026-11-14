import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 物件样式的作用域防线：
 * 1. 物件的面、边、底部暗边都来自 --zj-obj-* 变量，必须挂在 :root。
 *    手机抽屉和弹窗 portal 到 body，离开 .zj-objects 后仍要拿得到这些变量，否则按钮会变成平文字。
 * 2. 纸面/面板只描述自己，不允许写后代 button 规则去改里面的按钮长相。
 */
const read = (file: string) => readFileSync(join(import.meta.dirname, '../..', file), 'utf8')
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

describe('物件样式作用域', () => {
  it('物件变量挂在 :root，portal 出去的按钮也拿得到', () => {
    const tokens = read('src/objects/tokens.css')
    expect(tokens).toMatch(/:root\s*\{[\s\S]*?--zj-obj-card:/)
    expect(tokens).toMatch(/:root\s*\{[\s\S]*?--zj-obj-edge-secondary:/)
    // 不能再退回只写在 .zj-objects 里
    expect(tokens).not.toMatch(/^\.zj-objects\s*\{/m)
  })

  it('纸面与面板的规则不碰里面的按钮', () => {
    const css = stripComments(
      `${read('src/objects/components.css')}\n${read('src/objects/layout.css')}`,
    )
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    const paper = rules.filter(([, selector]) => /\.zj-obj-(surface|panel)\b/.test(selector ?? ''))
    expect(paper.length).toBeGreaterThan(0)
    for (const [, selector = ''] of paper) {
      expect(selector).not.toMatch(/(^|[\s>+~])button\b/)
      expect(selector).not.toMatch(/\.zj-obj-btn\b/)
    }
  })
})
