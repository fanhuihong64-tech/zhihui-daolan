import { describe, expect, it } from 'vitest'
import {
  projectCodeFromName,
  randomSlugTail,
  slugFromName,
  suffixedCode,
} from '../src/modules/platform/codes.js'

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/
const CODE = /^[A-Z0-9-]{2,32}$/

describe('名称 → 可读编号', () => {
  it('纯中文取拼音首字母', () => {
    expect(slugFromName('韶山红色记忆城')).toBe('sshsjyc')
    expect(projectCodeFromName('韶山红色记忆城')).toBe('SSHSJYC')
  })

  it('中文 + 数字保留数字', () => {
    expect(slugFromName('验收视口390客户')).toBe('yssk390kh')
    expect(projectCodeFromName('验收视口390客户')).toBe('YSSK390KH')
  })

  it('纯英文小写连写，项目短码大写', () => {
    expect(slugFromName('Sunrise Park')).toBe('sunrisepark')
    expect(projectCodeFromName('Sunrise Park')).toBe('SUNRISEPARK')
  })

  it('中英混排按原顺序取首字母与字母数字', () => {
    expect(slugFromName('西湖 West Lake 2 号')).toBe('xhwestlake2h')
  })

  it('符号与空白跳过；一个可读字符都没有时退回随机', () => {
    expect(slugFromName('——— / \\ ！？')).toMatch(/^c-[a-z2-7]{6}$/)
    expect(projectCodeFromName('——— / \\ ！？')).toMatch(/^P-[A-Z2-7]{6}$/)
  })

  it('超长名称截断到上限，仍符合正则', () => {
    const long = '韶山红色记忆城'.repeat(12)
    const slug = slugFromName(long)
    const code = projectCodeFromName(long)
    expect(slug.length).toBeLessThanOrEqual(48)
    expect(code.length).toBeLessThanOrEqual(32)
    expect(slug).toMatch(SLUG)
    expect(code).toMatch(CODE)
  })

  it('生僻字不在表里时跳过，不影响其他字', () => {
    expect(slugFromName('龘园')).toBe('y')
    expect(slugFromName('龘')).toMatch(/^c-[a-z2-7]{6}$/)
    expect(projectCodeFromName('龘')).toMatch(/^P-[A-Z2-7]{6}$/)
  })
  it('全角字母数字按兼容分解处理', () => {
    expect(slugFromName('ＡＢＣ１２３')).toBe('abc123')
  })

  it('撞名候选：原名、-2、-3，且不超过长度上限', () => {
    expect(suffixedCode('abc', 1, 63)).toBe('abc')
    expect(suffixedCode('abc', 2, 63)).toBe('abc-2')
    expect(suffixedCode('abc', 9, 63)).toBe('abc-9')
    const long = 'a'.repeat(40)
    expect(suffixedCode(long, 12, 32)).toHaveLength(32)
    expect(suffixedCode(long, 12, 32)).toMatch(/-12$/)
  })

  it('随机尾巴是 6 位小写 base32', () => {
    expect(randomSlugTail()).toMatch(/^[a-z2-7]{6}$/)
  })
})
