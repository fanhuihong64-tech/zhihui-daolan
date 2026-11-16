import { describe, expect, it } from 'vitest'
import {
  afterSaveFailure,
  afterSaveSuccess,
  editableNameLangs,
  hasOtherLanguage,
  layoutForWidth,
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
  })

  it('语种代码取主语言子标签：en-US 算英文；繁体单独存 zh-Hant', () => {
    expect(primaryLang('en-US')).toBe('en')
    expect(nameKeyOf('zh-Hans')).toBe('zh')
    expect(nameKeyOf('zh-Hant')).toBe('zh-Hant')
    expect(nameKeyOf('ja')).toBe('ja')
    expect(editableNameLangs([{ lang: 'en-US', enabled: true }])).toEqual(['en'])
    expect(editableNameLangs([{ lang: 'zh-Hant', enabled: true }])).toEqual(['zh-Hant'])
  })

  it('布局按块的实际宽度换，不按语种个数', () => {
    // 1440 内容区约 1112px：3 个可编辑语种每个能分到 ≥200px → 行式
    expect(layoutForWidth(1112, 3)).toBe('row')
    // 同样的 3 个语种，块只有 684 / 358 → 卡片
    expect(layoutForWidth(684, 3)).toBe('cards')
    expect(layoutForWidth(358, 3)).toBe('cards')
    // 1440 下启用 7 个语种（6 个可编辑）→ 行式放不下，自动换卡片
    expect(layoutForWidth(1112, 6)).toBe('cards')
    // 只有一个可编辑语种时，窄块也放得下行
    expect(layoutForWidth(684, 1)).toBe('row')
    // 阈值边界：3 个语种要 812px
    expect(layoutForWidth(812, 3)).toBe('row')
    expect(layoutForWidth(811, 3)).toBe('cards')
    expect(layoutForWidth(0, 3)).toBe('row')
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
