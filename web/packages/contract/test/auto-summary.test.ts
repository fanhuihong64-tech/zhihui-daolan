import { describe, expect, it } from 'vitest'
import { autoSummary } from '../src/index.js'

const len = (s: string) => Array.from(s).length

describe('autoSummary：从介绍里摘列表上的一两句', () => {
  it('中文：第一句短就带第二句，第三句不要', () => {
    expect(autoSummary('东门在园区北侧。从这里进园最近。往南是游客中心。', 'zh-Hans')).toBe(
      '东门在园区北侧。从这里进园最近。',
    )
  })

  it('中文：第一句够长就不硬塞第二句', () => {
    const first = '东门是园区北侧的入口，售票、安检与租借轮椅都在这里，进门右手边就是导览图。'
    const out = autoSummary(`${first}往南走五分钟是游客中心。`, 'zh-Hans')
    expect(out).toBe(first)
  })

  it('中日韩上限 60 字：无标点的长句截断并加省略号', () => {
    const body = '景德镇陶瓷馆收藏了从宋代到当代的瓷器'.repeat(8)
    const out = autoSummary(body, 'zh-Hans')
    expect(len(out)).toBeLessThanOrEqual(60)
    expect(out.endsWith('…')).toBe(true)
  })

  it('日文：按句号断句，取开头两句', () => {
    expect(autoSummary('最初の文です。次の文です。三番目です。', 'ja')).toBe(
      '最初の文です。次の文です。',
    )
  })

  it('英文：上限 140 字符，超长按空格收口，不劈断单词', () => {
    const body = Array.from({ length: 40 }, (_, i) => `word${i + 1}`).join(' ')
    const out = autoSummary(body, 'en')
    expect(len(out)).toBeLessThanOrEqual(140)
    expect(out.endsWith('…')).toBe(true)
    const last = out.slice(0, -1).trimEnd().split(' ').at(-1) as string
    expect(body.split(' ')).toContain(last)
  })

  it('英文：两句都短时合成一句简介', () => {
    expect(autoSummary('The gate opens at nine. Buses stop outside.', 'en')).toBe(
      'The gate opens at nine. Buses stop outside.',
    )
  })

  it('拉丁句点不断开小数与缩写', () => {
    const body = 'The tower is 3.14 metres wide. Visits start at 9 a.m.'
    expect(autoSummary(body, 'en')).toBe(body)
  })

  it('换行也算断句；换行切出的句子没有句末标点时补一个，不粘连', () => {
    expect(autoSummary('第一行介绍\n第二行介绍\n第三行', 'zh-Hans')).toBe(
      '第一行介绍。第二行介绍。',
    )
    expect(autoSummary('游客中心\n提供轮椅租借\n还有母婴室', 'zh-Hans')).toBe(
      '游客中心。提供轮椅租借。',
    )
    expect(autoSummary('East Gate\nThe gate opens at nine.', 'en')).toBe(
      'East Gate. The gate opens at nine.',
    )
  })

  it('标题行 + 正文：标题行补句号，正文原有标点不重复', () => {
    expect(autoSummary('东门\n东门在园区北侧。', 'zh-Hans')).toBe('东门。东门在园区北侧。')
  })

  it('空文本、只有空白、只有标题（没有介绍）都返回空串', () => {
    expect(autoSummary('', 'zh-Hans')).toBe('')
    expect(autoSummary('   \n\t ', 'zh-Hans')).toBe('')
    expect(autoSummary(undefined, 'zh-Hans')).toBe('')
    expect(autoSummary(null, 'zh-Hans')).toBe('')
  })

  it('不劈断表情：截断处不留半个字形簇', () => {
    const body = `${'介绍文字'.repeat(20)}👨‍👩‍👧‍👦继续介绍`
    const out = autoSummary(body, 'zh-Hans')
    expect(out.endsWith('\u200d')).toBe(false)
    expect(out.endsWith('👨')).toBe(false)
    expect(out.endsWith('👨‍👩‍👧‍👦') || out.endsWith('…')).toBe(true)
  })

  it('没给语种时按内容判断上限（中文 60、英文 140）', () => {
    const zh = autoSummary('中'.repeat(200))
    expect(len(zh)).toBeLessThanOrEqual(60)
    const en = autoSummary(Array.from({ length: 60 }, () => 'word').join(' '))
    expect(len(en)).toBeLessThanOrEqual(140)
  })
})
