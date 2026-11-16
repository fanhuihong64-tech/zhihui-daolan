import { describe, expect, it } from 'vitest'
import {
  afterSaveFailure,
  afterSaveSuccess,
  editableNameLangs,
  enabledLanguageCount,
  hasOtherLanguage,
  missingNameCount,
  nameKeyOf,
  nameWith,
  primaryLang,
  shouldSaveName,
} from '../src/pages/content/type-names-logic.ts'

describe('类型名称多语种：语种范围', () => {
  it('只启用中文时没有可编辑语种（这块换成添加语种空状态）', () => {
    const langs = [{ lang: 'zh-Hans', enabled: true }]
    expect(hasOtherLanguage(langs)).toBe(false)
    expect(editableNameLangs(langs)).toEqual([])
  })

  it('启用的语种都出格；停用的语种不算', () => {
    expect(editableNameLangs([{ lang: 'en', enabled: true }])).toEqual(['en'])
    expect(editableNameLangs([{ lang: 'en', enabled: false }])).toEqual([])
  })

  it('启用日文、韩文时按项目语种顺序各出一列', () => {
    const langs = [
      { lang: 'zh-Hans', enabled: true },
      { lang: 'ja', enabled: true },
      { lang: 'en', enabled: true },
      { lang: 'ko', enabled: true },
    ]
    expect(hasOtherLanguage(langs)).toBe(true)
    expect(editableNameLangs(langs)).toEqual(['ja', 'en', 'ko'])
    expect(enabledLanguageCount(langs)).toBe(4)
  })

  it('语种代码取主语言子标签：en-US 算英文；繁体单独存 zh-Hant', () => {
    expect(primaryLang('en-US')).toBe('en')
    expect(nameKeyOf('zh-Hans')).toBe('zh')
    expect(nameKeyOf('zh-Hant')).toBe('zh-Hant')
    expect(nameKeyOf('ja')).toBe('ja')
    expect(editableNameLangs([{ lang: 'en-US', enabled: true }])).toEqual(['en'])
    expect(editableNameLangs([{ lang: 'zh-Hant', enabled: true }])).toEqual(['zh-Hant'])
  })

  it('三种语种以内仍是行布局，四种起切卡片', () => {
    const three = ['zh-Hans', 'en', 'ja'].map((lang) => ({ lang, enabled: true }))
    const four = ['zh-Hans', 'en', 'ja', 'ko'].map((lang) => ({ lang, enabled: true }))
    expect(enabledLanguageCount(three)).toBe(3)
    expect(enabledLanguageCount(four)).toBe(4)
  })
})

describe('类型名称多语种：缺译计数', () => {
  const langs = ['en']
  it('空格与只剩空白的格都算缺', () => {
    expect(
      missingNameCount(
        [
          { name: { zh: '景点' } },
          { name: { zh: '停车场', en: '   ' } },
          { name: { zh: '观景台', en: 'Lookout' } },
        ],
        langs,
      ),
    ).toBe(2)
  })
  it('全部填满时为 0（卡头数字消失）', () => {
    expect(missingNameCount([{ name: { zh: '景点', en: 'Scenic spot' } }], langs)).toBe(0)
  })
  it('没有可编辑语种时不计', () => {
    expect(missingNameCount([{ name: { zh: '景点' } }], [])).toBe(0)
  })
  it('被删成 null 的语种算缺', () => {
    expect(missingNameCount([{ name: { zh: '景点', en: null } }], langs)).toBe(1)
  })
})

describe('类型名称多语种：失焦保存整包 name', () => {
  it('只改这一格，别的语种原样带上（服务端按语种合并，结果与老的全量请求一致）', () => {
    const base = { zh: '景点', en: 'Scenic', ja: '名所' }
    expect(nameWith(base, 'en', ' Attraction ')).toEqual({
      zh: '景点',
      en: 'Attraction',
      ja: '名所',
    })
  })
  it('清空一格时传 null 让服务端删这个语种，中文始终保留', () => {
    expect(nameWith({ zh: '景点', en: 'Scenic' }, 'en', '  ')).toEqual({ zh: '景点', en: null })
  })
  it('值没变、或只是首尾空白变化时不发请求', () => {
    expect(shouldSaveName('Scenic', ' Scenic ')).toBe(false)
    expect(shouldSaveName('', '  ')).toBe(false)
    expect(shouldSaveName('Scenic', 'Attraction')).toBe(true)
    expect(shouldSaveName('Scenic', '')).toBe(true)
  })
})

describe('类型名称多语种：保存状态', () => {
  it('成功后显示服务端接受的值并留小勾', () => {
    expect(afterSaveSuccess(' Attraction ')).toEqual({ value: 'Attraction', status: 'saved' })
  })
  it('失败后格子退回上一次存下的名字，状态是 error', () => {
    expect(afterSaveFailure('Scenic')).toEqual({ value: 'Scenic', status: 'error' })
    expect(afterSaveFailure(undefined)).toEqual({ value: '', status: 'error' })
  })
})
