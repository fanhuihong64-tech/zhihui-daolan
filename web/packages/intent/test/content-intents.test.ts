import { describe, expect, it } from 'vitest'
import { createIntentEngine } from '../src/index.js'
import { ctx } from './fixtures.js'

const engine = createIntentEngine()

describe('内容意图（M2 I4）', () => {
  it('「导入介绍表」', async () => {
    for (const q of ['导入介绍表', '导入多语言介绍表', '上传介绍表', '介绍表']) {
      const r = await engine.parse(q, ctx())
      expect(r.top?.action, q).toBe('content.import')
    }
  })

  it('「给韶山生成日语语音」：空间与语种进槽位', async () => {
    const r = await engine.parse('给韶山生成日语语音', ctx())
    expect(r.top?.action).toBe('voice.generate')
    expect(r.top?.slots.value).toBe('ja')
    expect(r.top?.slots.project?.id).toBe('p-shaoshan')
    expect(r.top?.explanation).toBe('给「韶山市旅游区」生成日语讲解语音')
    for (const [q, lang] of [
      ['生成英语讲解音频', 'en'],
      ['给韶山配韩语语音', 'ko'],
      ['重新生成中文语音', 'zh-Hans'],
    ] as const) {
      const x = await engine.parse(q, ctx())
      expect(x.top?.action, q).toBe('voice.generate')
      expect(x.top?.slots.value, q).toBe(lang)
    }
  })
})
