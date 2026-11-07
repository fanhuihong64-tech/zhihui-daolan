import { describe, expect, it } from 'vitest'
import { createIntentEngine } from '../src/index.js'
import { parseLabel } from '../src/rules.js'
import { ctx } from './fixtures.js'

const engine = createIntentEngine()

describe('空间意图（M2 I2）', () => {
  it('「在韶山新建点位叫 韶山军博园」：空间与名称都进槽位', async () => {
    for (const q of [
      '在韶山新建点位叫 韶山军博园',
      '在韶山新建点位叫韶山军博园',
      '在韶山新建一个点位，名为“韶山军博园”',
      '韶山 新增点位 命名为 韶山军博园',
    ]) {
      const r = await engine.parse(q, ctx())
      expect(r.top?.action, q).toBe('poi.create')
      expect(r.top?.slots.space?.id, q).toBe('s-shaoshan')
      expect(r.top?.slots.name, q).toBe('韶山军博园')
    }
    const r = await engine.parse('在韶山新建点位叫 韶山军博园', ctx())
    expect(r.clarify).toBe(false)
    expect(r.top?.explanation).toBe('在「韶山市旅游区」上新建点位「韶山军博园」')
  })

  it('没说空间时用当前空间；没说名称也能新建', async () => {
    const r = await engine.parse('新建点位叫 观景台', ctx())
    expect(r.top?.action).toBe('poi.create')
    expect(r.top?.slots.space?.id).toBe('s-demo')
    expect(r.top?.slots.name).toBe('观景台')
    const plain = await engine.parse('新建点位', ctx())
    expect(plain.top?.action).toBe('poi.create')
    expect(plain.top?.slots.name).toBeUndefined()
  })

  it('「把 韶山军博园 移到 韶山红色记忆城 附近」：被移动的与参照的分开', async () => {
    for (const q of [
      '把韶山军博园移到韶山红色记忆城附近',
      '把 韶山军博园 移到 韶山红色记忆城 旁边',
      '将韶山军博园挪到韶山红色记忆城那边',
    ]) {
      const r = await engine.parse(q, ctx())
      expect(r.top?.action, q).toBe('poi.move')
      expect(r.top?.slots.poi?.id, q).toBe('poi-military')
      expect(r.top?.slots.near?.id, q).toBe('poi-memory')
    }
    const r = await engine.parse('把韶山军博园移到韶山红色记忆城附近', ctx())
    expect(r.top?.explanation).toBe('把点位「韶山军博园」移到「韶山红色记忆城」附近')
  })

  it('移动缺参照点：仍识别为移动，参照点为空', async () => {
    const r = await engine.parse('移动韶山军博园', ctx())
    expect(r.top?.action).toBe('poi.move')
    expect(r.top?.slots.poi?.id).toBe('poi-military')
    expect(r.top?.slots.near).toBeUndefined()
  })

  it('没有 space.poi.create 时置灰并说明', async () => {
    const r = await engine.parse(
      '在韶山新建点位叫 韶山军博园',
      ctx({ permissions: new Set(['space.poi.read', 'space.space.read']) }),
    )
    const hit = r.intents.find((i) => i.action === 'poi.create')
    expect(hit?.denied).toContain('权限')
  })
})

describe('名称提取', () => {
  it('取「叫 / 名为 / 命名为」之后到句末，去引号与空白', () => {
    const chars = (s: string) => [...s]
    expect(parseLabel(chars('新建点位叫 观景台'))?.value).toBe('观景台')
    expect(parseLabel(chars('新建点位，名为「东门」'))?.value).toBe('东门')
    expect(parseLabel(chars('新建点位命名为"游客中心"'))?.value).toBe('游客中心')
    expect(parseLabel(chars('新建点位'))).toBeUndefined()
    expect(parseLabel(chars('新建点位叫'))).toBeUndefined()
  })
})
