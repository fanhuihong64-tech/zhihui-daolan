import { describe, expect, it } from 'vitest'
import {
  afterSaveFailure,
  afterSaveSuccess,
  editableNameLangs,
  hasOtherLanguage,
  missingNameCount,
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

  it('启用了英文才出现英文格；停用的语种不算', () => {
    expect(editableNameLangs([{ lang: 'en', enabled: true }])).toEqual(['en'])
    expect(editableNameLangs([{ lang: 'en', enabled: false }])).toEqual([])
  })

  it('契约还不接受的语种不给出输入格（避免存了又丢）', () => {
    const langs = [
      { lang: 'zh-Hans', enabled: true },
      { lang: 'ja', enabled: true },
      { lang: 'en', enabled: true },
    ]
    expect(hasOtherLanguage(langs)).toBe(true)
    expect(editableNameLangs(langs)).toEqual(['en'])
  })

  it('语种代码取主语言子标签：zh-Hant 仍算中文，en-US 算英文', () => {
    expect(primaryLang('zh-Hant')).toBe('zh')
    expect(primaryLang('en-US')).toBe('en')
    expect(editableNameLangs([{ lang: 'en-US', enabled: true }])).toEqual(['en'])
  })
})

describe('类型名称多语种：缺译计数', () => {
  const langs = ['en'] as const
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
})

describe('类型名称多语种：失焦保存整包 name', () => {
  it('只改这一格，别的语种原样带上（服务端整包替换）', () => {
    const base = { zh: '景点', en: 'Scenic', ja: '名所' }
    expect(nameWith(base as never, 'en', ' Attraction ')).toEqual({
      zh: '景点',
      en: 'Attraction',
      ja: '名所',
    })
  })
  it('清空一格时去掉这个语种键，中文始终保留', () => {
    expect(nameWith({ zh: '景点', en: 'Scenic' }, 'en', '  ')).toEqual({ zh: '景点' })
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
