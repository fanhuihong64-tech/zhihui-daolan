import { describe, expect, it } from 'vitest'
import { createIntentEngine } from '../src/index.js'
import { ctx } from './fixtures.js'

const engine = createIntentEngine()

describe('知识库意图（M2 I5）', () => {
  it('「问：最近的厕所在哪」：冒号后整句进 value，直接去问答试验台', async () => {
    for (const q of [
      '问：最近的厕所在哪',
      '问:最近的厕所在哪',
      '问一下：最近的厕所在哪',
      'ask: 最近的厕所在哪',
    ]) {
      const r = await engine.parse(q, ctx())
      expect(r.top?.action, q).toBe('knowledge.ask')
      expect(r.top?.slots.value, q).toBe('最近的厕所在哪')
      expect(r.top?.explanation, q).toBe('在问答试验台问「最近的厕所在哪」')
      expect(r.top?.confidence, q).toBeGreaterThan(0.9)
    }
  })

  it('英文问句原样保留', async () => {
    const r = await engine.parse('问：Where is the nearest restroom?', ctx())
    expect(r.top?.slots.value).toBe('Where is the nearest restroom?')
  })

  it('不带冒号的普通句子不当成提问；「知识库」打开知识库', async () => {
    expect((await engine.parse('问题设备', ctx())).top?.action).not.toBe('knowledge.ask')
    for (const q of ['知识库', '打开知识库', '问答试验台']) {
      expect((await engine.parse(q, ctx())).top?.action, q).toBe('knowledge.open')
    }
  })

  it('没有权限：置灰说明', async () => {
    const c = ctx()
    const r = await engine.parse('问：厕所在哪', { ...c, permissions: new Set() })
    expect(r.top).toBeUndefined()
    expect(r.intents[0]?.action).toBe('knowledge.ask')
    expect(r.intents[0]?.denied).toMatch(/查看知识库/)
  })
})

describe('常用短语意图（实时翻译）', () => {
  it('「实时翻译」「常用短语」打开常用短语页；没有权限时置灰', async () => {
    for (const q of ['实时翻译', '常用短语', '打开常用短语', '短语库']) {
      expect((await engine.parse(q, ctx())).top?.action, q).toBe('phrasebook.open')
    }
    const r = await engine.parse('常用短语', { ...ctx(), permissions: new Set() })
    expect(r.top).toBeUndefined()
    expect(r.intents[0]?.action).toBe('phrasebook.open')
  })
})

describe('求助记录意图（现场求助）', () => {
  it('「求助记录」「现场求助」打开求助记录页；没有权限时置灰', async () => {
    for (const q of ['求助记录', '现场求助', '打开求助记录']) {
      expect((await engine.parse(q, ctx())).top?.action, q).toBe('assist.list')
    }
    const r = await engine.parse('求助记录', { ...ctx(), permissions: new Set() })
    expect(r.top).toBeUndefined()
    expect(r.intents[0]?.action).toBe('assist.list')
  })
})
