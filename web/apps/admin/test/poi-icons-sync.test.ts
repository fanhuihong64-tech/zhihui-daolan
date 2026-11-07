import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * 后台编辑器的点位图标与终端用的图标是同一套：docs/assets/terminal-icons/ 是源（generate.py 生成），
 * 后台 src/pages/space-editor/poi-icons/ 是拷贝。两边任何一个改了另一个没跟上，后台看到的和终端显示的就不一样。
 */
const ADMIN = join(import.meta.dirname, '..', 'src', 'pages', 'space-editor', 'poi-icons')
const DOCS = join(import.meta.dirname, '..', '..', '..', '..', 'docs', 'assets', 'terminal-icons')
const svgs = (dir: string) =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.svg'))
    .sort()

describe('点位图标与终端图标一致', () => {
  it('文件清单相同', () => {
    expect(svgs(ADMIN)).toEqual(svgs(DOCS))
    expect(svgs(ADMIN).length).toBeGreaterThan(0)
  })

  it.each(svgs(DOCS))('%s 逐字节一致', (file) => {
    expect(readFileSync(join(ADMIN, file)).equals(readFileSync(join(DOCS, file)))).toBe(true)
  })
})
