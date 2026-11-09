import { describe, expect, it } from 'vitest'
import {
  checkQuality,
  contentHashInput,
  deriveSummary,
  estimateReadMs,
  fitDisplayText,
  fuzzyScore,
  langCellValue,
  matchKey,
  normalizeContent,
  parseHeader,
  protectTerms,
  sheetLang,
} from '../src/index.js'

describe('列名映射', () => {
  it.each([
    ['编号', 'code', null],
    ['点位名称', 'title', null],
    ['英文名称', 'title', 'en'],
    ['日文简介', 'summary', 'ja'],
    ['介绍(EN)', 'body', 'en'],
    ['Intro_ja', 'body', 'ja'],
    ['简介-韩', 'summary', 'ko'],
    ['讲解词（日本語）', 'script', 'ja'],
    ['title_zh-TW', 'title', 'zh-Hant'],
    ['English', 'body', 'en'],
    ['语种', 'lang', null],
    ['别名', 'alias', null],
    ['类型', 'type', null],
    ['点位分类', 'type', null],
    ['备注', null, null],
  ])('%s → %s / %s', (header, field, lang) => {
    expect(parseHeader(header)).toEqual({ field, lang })
  })
  it('工作表名与语种列取值', () => {
    expect(sheetLang('日本語')).toBe('ja')
    expect(sheetLang('Korean')).toBe('ko')
    expect(sheetLang('Sheet1')).toBeNull()
    expect(langCellValue('zh')).toBe('zh-Hans')
    expect(langCellValue('英文')).toBe('en')
  })
})

describe('内容规范化与哈希输入', () => {
  it('换行、首尾空白、连续空行不影响哈希输入', () => {
    const a = contentHashInput({ title: ' 标题 ', body: '第一段\r\n\r\n\r\n第二段  ' })
    const b = contentHashInput({ title: '标题', body: '第一段\n\n第二段' })
    expect(a).toBe(b)
    expect(normalizeContent('全角　空格')).toBe('全角　空格')
  })
})

describe('点位匹配', () => {
  it('规范化去括号说明、空白、后缀；模糊分数', () => {
    expect(matchKey('游客中心（北门）')).toBe(matchKey('游客 中心'))
    expect(matchKey('Main  Gate')).toBe('maingate')
    expect(fuzzyScore('游客服务中心', '游客中心')).toBeGreaterThan(0.6)
    expect(fuzzyScore('停车场', '展览馆')).toBeLessThan(0.3)
  })
})

describe('术语保护、朗读时长、质检', () => {
  it('占位往返：固定译法与不译', () => {
    const p = protectTerms('欢迎来到知径园区，请到游客中心。', [
      { term: '知径园区', mode: 'keep' },
      { term: '游客中心', mode: 'fixed', translation: 'Visitor Centre' },
    ])
    expect(p.text).toBe('欢迎来到⟦T0⟧，请到⟦T1⟧。')
    expect(p.restore('Welcome to ⟦T0⟧. Please go to the ⟦ T1 ⟧.')).toBe(
      'Welcome to 知径园区. Please go to the Visitor Centre.',
    )
  })
  it('朗读时长按语种估算', () => {
    expect(estimateReadMs('一'.repeat(250), 'zh-Hans')).toBe(60_000)
    expect(estimateReadMs(Array(150).fill('word').join(' '), 'en')).toBe(60_000)
  })
  it('质检规则正反例', () => {
    const clean = checkQuality({
      lang: 'zh-Hans',
      title: '游客中心',
      body: '提供问询服务。',
      script: '提供问询服务。',
    })
    expect(clean).toEqual([])
    const bad = checkQuality(
      {
        lang: 'en',
        title: ' Gate ',
        body: 'Hello world.. 你好. Hello world again here. Hello world again here.',
      },
      { forbidden: ['Hello world again'] },
    )
    const rules = new Set(bad.map((i) => i.rule))
    for (const r of [
      'whitespace',
      'punctuation',
      'duplicate',
      'forbidden_term',
      'residual_source',
      'missing_script',
    ])
      expect(rules, r).toContain(r)
  })
})

describe('简介自动摘取与屏上缩短', () => {
  it('短正文整段即简介，取第一段', () => {
    expect(deriveSummary('第一段介绍。\n\n第二段细节。')).toBe('第一段介绍。')
    expect(deriveSummary('')).toBe('')
    expect(deriveSummary(null)).toBe('')
  })
  it('长正文在句末收尾，不硬切半句', () => {
    const body = `${'景区位于山中，环境清幽。'.repeat(8)}后面还有很多很多内容继续往下写不会停`
    const s = deriveSummary(body, 60)
    expect(s.length).toBeLessThanOrEqual(60)
    expect(s.endsWith('。')).toBe(true)
  })
  it('没有句末时硬截加省略号；fitDisplayText 同规则且压平空白', () => {
    const s = deriveSummary('没有标点的一长串文字'.repeat(20), 30)
    expect(s.endsWith('…')).toBe(true)
    expect(fitDisplayText('  多  余\n空白  ', 100)).toBe('多 余 空白')
    expect(fitDisplayText('短文本', 100)).toBe('短文本')
  })
})
