import { describe, expect, it } from 'vitest'
import {
  initialsOf,
  normalizeText,
  scoreTarget,
  scoreText,
} from '../src/components/command-palette/match.ts'
import { pinyinInitial } from '../src/components/command-palette/pinyin.ts'

describe('中文首字母与部分匹配', () => {
  it('常用汉字取首字母', () => {
    expect(initialsOf('韶山广场')).toBe('ssgc')
    expect(initialsOf('游客中心 03')).toBe('ykzx03')
    expect(initialsOf('Li Na')).toBe('lina')
    expect(pinyinInitial('韶')).toBe('s')
    expect(pinyinInitial('龘')).toBeUndefined()
  })

  it('名称完全相同、前缀、包含依次降低', () => {
    const full = scoreText('韶山广场', '韶山广场')
    const prefix = scoreText('韶山', '韶山广场')
    const contain = scoreText('广场', '韶山广场')
    expect(full).toBeGreaterThan(prefix)
    expect(prefix).toBeGreaterThan(contain)
    expect(contain).toBeGreaterThan(0)
  })

  it('首字母可以搜到中文名称', () => {
    expect(scoreText('ssgc', '韶山广场')).toBeGreaterThan(0)
    expect(scoreText('ss', '韶山广场')).toBeGreaterThan(0)
    expect(scoreText('s', '韶山广场')).toBe(0)
    // 首字母只认开头：设备(sb) 不该命中 导入介绍表(drjsb)
    expect(scoreText('设备', '导入介绍表')).toBe(0)
    expect(scoreText('sb', '导入介绍表')).toBe(0)
  })

  it('别名、编号与关键词参与匹配', () => {
    const target = {
      title: '游客中心',
      aliases: ['YKZX', '游客中心 03'],
      keywords: ['服务中心', '问询'],
    }
    expect(scoreTarget('ykzx', target)).toBeGreaterThan(0)
    expect(scoreTarget('03', target)).toBeGreaterThan(0)
    expect(scoreTarget('问询', target)).toBeGreaterThan(0)
    expect(scoreTarget('停车', target)).toBe(0)
  })

  it('全角、空格与标点不影响匹配', () => {
    expect(normalizeText(' 韶山 · 广场 ')).toBe('韶山广场')
    expect(scoreText('韶山广场', '韶山 · 广场')).toBe(100)
  })
})
