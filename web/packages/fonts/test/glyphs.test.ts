import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')
const manifest = JSON.parse(readFileSync(join(ROOT, 'glyphs', 'manifest.json'), 'utf8')) as {
  fontstack: string
  glyphs: number
  ranges: string[]
  missing: string[]
  sdf: { size: number; buffer: number }
}

describe('地图字形（glyph PBF）', () => {
  it('清单里的每个区段文件都在，字符集全覆盖、没有缺字', () => {
    for (const r of manifest.ranges)
      expect(existsSync(join(ROOT, 'glyphs', manifest.fontstack, `${r}.pbf`)), r).toBe(true)
    const charset = new Set(
      [...readFileSync(join(ROOT, 'files', 'charset.txt'), 'utf8')].filter((c) => c !== '\n'),
    )
    const ranges = new Set(
      [...charset].map((c) => {
        const start = Math.floor((c.codePointAt(0) as number) / 256) * 256
        return `${start}-${start + 255}`
      }),
    )
    for (const r of ranges) expect(manifest.ranges, r).toContain(r)
    expect(manifest.missing).toEqual([])
    expect(manifest.sdf).toMatchObject({ size: 24, buffer: 3 })
  })

  it('区段文件是 glyphs.proto：第一个字段是字体栈，名字与区段对得上', () => {
    const start = Math.floor(('韶'.codePointAt(0) as number) / 256) * 256
    const bytes = readFileSync(
      join(ROOT, 'glyphs', manifest.fontstack, `${start}-${start + 255}.pbf`),
    )
    expect(bytes[0]).toBe(0x0a) // field 1, length-delimited（fontstack）
    const text = bytes.subarray(0, 64).toString('latin1')
    expect(text).toContain(manifest.fontstack)
    expect(text).toContain(`${start}-${start + 255}`)
  })
})
