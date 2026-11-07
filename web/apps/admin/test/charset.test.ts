import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 预览页与 e2e 的中文文案必须全部在字体子集里：子集外的字会回退系统字体，
 * 不同机器上字形不同，视觉回归截图就不稳定（D4 交接注意事项）。
 */
const require = createRequire(import.meta.url)
const charsetFile = join(require.resolve('@zhijing/fonts/fonts.css'), '..', 'files', 'charset.txt')
const charset = new Set(readFileSync(charsetFile, 'utf8'))

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    if (e.isDirectory()) return e.name === '__screenshots__' ? [] : walk(p)
    return /\.(tsx?|html)$/.test(e.name) ? [p] : []
  })
}

const root = join(import.meta.dirname, '..')
const uiSrc = join(root, '..', '..', 'packages', 'ui', 'src')
const files = [
  ...walk(join(root, 'src')),
  ...walk(join(root, 'e2e')),
  join(root, 'index.html'),
  // 组件库自带的文案（"请选择""没有匹配项""撤销"…）也会上屏
  ...walk(uiSrc),
]

describe('文案只用字体子集里的字', () => {
  it.each(files.map((f) => [f.replace(join(root, '..', '..'), ''), f]))('%s', (_, file) => {
    const source = readFileSync(file, 'utf8')
      // 注释里的字不上屏
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/<!--[\s\S]*?-->/g, '')
    const missing = [
      ...new Set([...source].filter((c) => /[\u3400-\u9fff]/.test(c) && !charset.has(c))),
    ]
    expect(missing, `子集外的字：${missing.join('')}`).toEqual([])
  })
})
