import { existsSync, readFileSync, statSync } from 'node:fs'
import { fontFamily } from '@zhijing/tokens'
import { describe, expect, it } from 'vitest'

const pkg = (p: string) => new URL(`../${p}`, import.meta.url)
const css = readFileSync(pkg('fonts.css'), 'utf8')
const faces = [...css.matchAll(/@font-face\s*{([^}]*)}/g)].map((m) => m[1] ?? '')

describe('@font-face', () => {
  it('四个字体文件都存在、是 woff2、体积受控', () => {
    const srcs = faces.map((f) => /url\("\.\/(files\/[^"]+)"\)/.exec(f)?.[1])
    expect(srcs).toHaveLength(4)
    for (const src of srcs) {
      if (!src) throw new Error('缺少 src')
      const buf = readFileSync(pkg(src))
      expect(buf.subarray(0, 4).toString('latin1'), src).toBe('wOF2')
      expect(statSync(pkg(src)).size, src).toBeLessThan(700 * 1024)
    }
  })

  it('全部 font-display: swap，字重只在 400–500', () => {
    for (const face of faces) {
      expect(face).toContain('font-display: swap')
      const weight = /font-weight:\s*([^;]+);/.exec(face)?.[1] ?? ''
      for (const w of weight.split(/\s+/)) expect(['400', '500']).toContain(w)
    }
  })

  it('数字等宽、禁止伪粗体', () => {
    expect(css).toContain('font-variant-numeric: tabular-nums')
    expect(css).toContain('font-synthesis-weight: none')
  })

  it('字体名与 tokens 的字体栈一致', () => {
    const declared = new Set(faces.map((f) => /font-family:\s*"([^"]+)"/.exec(f)?.[1]))
    expect(fontFamily.sans[0]).toBe('Geist')
    expect(fontFamily.mono[0]).toBe('Geist Mono')
    for (const name of [fontFamily.sans[0], fontFamily.sans[1], fontFamily.mono[0]]) {
      expect(declared.has(name), name).toBe(true)
    }
  })
})

describe('子集与许可', () => {
  const charset = readFileSync(pkg('files/charset.txt'), 'utf8')

  it('收录 GB2312 一级字、常用标点与产品用字', () => {
    const decoder = new TextDecoder('gb18030')
    let level1 = 0
    for (let hi = 0xb0; hi <= 0xd7; hi++) {
      for (let lo = 0xa1; lo <= 0xfe; lo++) {
        if (hi === 0xd7 && lo > 0xf9) continue
        const ch = decoder.decode(new Uint8Array([hi, lo]))
        expect(charset.includes(ch), ch).toBe(true)
        level1++
      }
    }
    expect(level1).toBe(3755)
    for (const ch of '知径导览，。、：；？！“”（）《》…—·')
      expect(charset.includes(ch), ch).toBe(true)
  })

  it('许可证文件随字体入库', () => {
    for (const f of ['licenses/OFL-Geist.txt', 'licenses/OFL-NotoSansSC.txt']) {
      expect(existsSync(pkg(f)), f).toBe(true)
      expect(readFileSync(pkg(f), 'utf8')).toContain('SIL Open Font License')
    }
  })
})
