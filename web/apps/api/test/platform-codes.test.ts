import { describe, expect, it } from 'vitest'
import {
  projectCodeFromName,
  randomSlugTail,
  shortNameFromName,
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

describe('设备命名用的项目简称（按用户感知字符截断）', () => {
  it('普通中文：去空白后取前 12 个字', () => {
    expect(shortNameFromName('韶山红色记忆城')).toBe('韶山红色记忆城')
    expect(shortNameFromName(' 韶山 红色 记忆城 ')).toBe('韶山红色记忆城')
    expect(shortNameFromName('一二三四五六七八九十一二三')).toBe('一二三四五六七八九十一二')
  })

  it('英文：去空白后仍按字符截断', () => {
    expect(shortNameFromName('Sunrise Park')).toBe('SunrisePark')
    expect(shortNameFromName('Sunrise National Park')).toBe('SunriseNatio')
  })

  it('含 ZWJ 组合表情：家庭表情整体算一个字，不劈开', () => {
    const family = '👨‍👩‍👧'
    // 11 个汉字 + 1 个家庭表情 = 12 个字，正好放下
    const eleven = '一二三四五六七八九十一'
    expect(shortNameFromName(`${eleven}${family}`)).toBe(`${eleven}${family}`)
    expect(shortNameFromName(`${eleven}${family}多`)).toBe(`${eleven}${family}`)
    // 13 个家庭表情只留 12 个，结果仍是合法字符串
    const many = family.repeat(13)
    expect(shortNameFromName(many)).toBe(family.repeat(12))
    expect(shortNameFromName(many).isWellFormed()).toBe(true)
  })

  it('生僻字（扩展 B 区）：一个码点算一个字，不切出孤立代理', () => {
    const rare = '\u{20000}'
    expect(shortNameFromName(rare.repeat(13))).toBe(rare.repeat(12))
    expect(shortNameFromName(rare.repeat(13)).isWellFormed()).toBe(true)
    // UTF-16 长度是 24，不能再按 slice(0, 12) 只留 6 个字
    expect(shortNameFromName(rare.repeat(13)).length).toBe(24)
  })
})
