import { describe, expect, it } from 'vitest'
import { groupByLang, LANGUAGE_PRESETS, searchLanguages, splitMixedText } from '../src/index.js'

/** 语料是测试作者撰写的中性短句（「测试文本」），不涉及真实地点事实 */
const ENABLED = ['zh-Hans', 'en', 'ja', 'ko']

describe('splitMixedText', () => {
  it('段落各自一种语言：中英韩', () => {
    const text = [
      '测试文本：这里是游客休息的地方，可以坐下来看看风景。',
      'Test text: this is a quiet place where visitors can sit and rest for a while.',
      '테스트 문장: 이곳은 방문객이 앉아서 쉴 수 있는 조용한 곳입니다.',
    ].join('\n')
    const r = splitMixedText(text, ENABLED)
    expect(Object.keys(r.byLang).sort()).toEqual(['en', 'ko', 'zh-Hans'])
    expect(r.byLang['zh-Hans']).toContain('游客休息')
    expect(r.byLang.en).toContain('quiet place')
    expect(r.byLang.ko).toContain('방문객')
  })

  it('同一行里连着写也能拆开', () => {
    const r = splitMixedText(
      '测试文本，沿着这条小路往前走就能到达下一个点位。Follow the path ahead to reach the next stop on the tour. 이 길을 따라가면 다음 장소가 나옵니다.',
      ENABLED,
    )
    expect(r.segments.map((s) => s.lang)).toEqual(['zh-Hans', 'en', 'ko'])
  })

  it('显式标记优先：【EN】、English:、한국어：', () => {
    const r = splitMixedText(
      '【中文】测试文本一。\n【EN】Test text one.\n한국어: 테스트 문장입니다.\n日本語：テスト文です。',
      ENABLED,
    )
    expect(r.byLang['zh-Hans']).toBe('测试文本一。')
    expect(r.byLang.en).toBe('Test text one.')
    expect(r.byLang.ko).toBe('테스트 문장입니다.')
    expect(r.byLang.ja).toBe('テスト文です。')
    expect(r.segments.every((s) => s.by === 'marker' && !s.needsReview)).toBe(true)
  })

  it('中文里夹一个英文名不切开', () => {
    const r = splitMixedText('测试文本：请在 Visitor 服务台旁边排队等候讲解员。', ENABLED)
    expect(r.segments).toHaveLength(1)
    expect(r.segments[0]?.lang).toBe('zh-Hans')
  })

  it('拉丁语系短句用虚词区分英 / 法 / 德 / 西', () => {
    const enabled = ['zh-Hans', 'en', 'fr', 'de', 'es']
    const r = splitMixedText(
      'The path is on the left.\nLe chemin est à gauche et la sortie est au fond.\nDer Weg ist links und die Tür ist hier.\nEl camino es por la izquierda y la salida está en el fondo.',
      enabled,
    )
    expect(r.segments.map((s) => s.lang)).toEqual(['en', 'fr', 'de', 'es'])
  })

  it('项目没启用的语种照报但要人确认', () => {
    const r = splitMixedText('测试文本。\nこれはテスト用の文章です。', ['zh-Hans', 'en'])
    const ja = r.segments.find((s) => s.lang === 'ja')
    expect(ja?.needsReview).toBe(true)
  })

  it('改归属后重新合并', () => {
    expect(
      groupByLang([
        { lang: 'en', text: 'One.' },
        { lang: null, text: '??' },
        { lang: 'en', text: 'Two.' },
      ]),
    ).toEqual({ en: 'One.\n\nTwo.' })
  })
})

describe('语种目录', () => {
  it('预设包含中英日韩，搜索按中文名、自称、代码', () => {
    expect(LANGUAGE_PRESETS[0]?.langs).toEqual(['zh-Hans', 'en', 'ja', 'ko'])
    expect(searchLanguages('泰').map((l) => l.lang)).toContain('th')
    expect(searchLanguages('deutsch').map((l) => l.lang)).toEqual(['de'])
    expect(searchLanguages('vi')[0]?.lang).toBe('vi')
  })
})
