import { describe, expect, it } from 'vitest'
import { poiTypeNameSchema } from '../src/entities/common.js'
import { poiTypeSchema } from '../src/entities/poi.js'
import { packagePoisSchema } from '../src/package/index.js'

describe('点位类型名称（poiTypeNameSchema）', () => {
  it('中文必填，只填中文也合法', () => {
    expect(poiTypeNameSchema.parse({ zh: '景点' })).toEqual({ zh: '景点' })
  })

  it('英文、日文、韩文、法文等主语言子标签都收', () => {
    const name = { zh: '景点', en: 'Sights', ja: '見どころ', ko: '명소', fr: 'Sites' }
    expect(poiTypeNameSchema.parse(name)).toEqual(name)
  })

  it('繁体中文单独存 zh-Hant', () => {
    expect(poiTypeNameSchema.parse({ zh: '景点', 'zh-Hant': '景點' })).toEqual({
      zh: '景点',
      'zh-Hant': '景點',
    })
  })

  it('可选语种传 null 表示删除（合并语义）', () => {
    const parsed = poiTypeNameSchema.parse({ zh: '景点', en: null })
    expect(parsed.en).toBeNull()
  })

  it('中文不能为 null、不能为空串', () => {
    expect(poiTypeNameSchema.safeParse({ zh: null }).success).toBe(false)
    expect(poiTypeNameSchema.safeParse({ zh: '' }).success).toBe(false)
    expect(poiTypeNameSchema.safeParse({}).success).toBe(false)
  })

  it('不支持的语种键（含 zh-Hans，应写 zh）被拒', () => {
    expect(poiTypeNameSchema.safeParse({ zh: '景点', 'zh-Hans': '景點' }).success).toBe(false)
    expect(poiTypeNameSchema.safeParse({ zh: '景点', 中文: '景點' }).success).toBe(false)
    expect(poiTypeNameSchema.safeParse({ zh: '景点', 'en-US': 'Sights' }).success).toBe(false)
  })

  it('单个语种名称限 1–2000 字', () => {
    expect(poiTypeNameSchema.safeParse({ zh: '景'.repeat(2000) }).success).toBe(true)
    expect(poiTypeNameSchema.safeParse({ zh: '景'.repeat(2001) }).success).toBe(false)
    expect(poiTypeNameSchema.safeParse({ zh: '景点', en: '' }).success).toBe(false)
  })

  it('PoiType 的 name 用这套规则（其他多语言文本不受影响）', () => {
    const base = {
      id: '019a5d00-0000-7000-8000-000000000001',
      tenantId: '019a5d00-0000-7000-8000-000000000002',
      projectId: '019a5d00-0000-7000-8000-000000000003',
      name: { zh: '景点', ja: '見どころ' },
      icon: null,
      iconKey: 'ic_poi_scenic',
      sort: 10,
      poiCount: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      version: 1,
    }
    expect(poiTypeSchema.parse(base).name).toEqual({ zh: '景点', ja: '見どころ' })
  })
})

describe('内容包点位类型（v1.8，向下兼容）', () => {
  const poi = {
    id: 'p1',
    spaceId: 's1',
    code: 'SSGC',
    iconKey: 'ic_poi_scenic',
    x: 10,
    y: 20,
    displayLevel: 'mid',
    labelPrinted: false,
    texts: [{ lang: 'zh-Hans', title: '韶山广场', summary: null, body: null, script: null }],
    aliases: [],
    searchKeys: [],
    openHours: [],
    images: [],
    audio: [],
  }

  it('老包没有 types / typeId 时照常解析', () => {
    const parsed = packagePoisSchema.parse({ pois: [poi] })
    expect(parsed.types).toBeUndefined()
    expect(parsed.pois[0]?.typeId).toBeUndefined()
  })

  it('新包带类型表与 typeId 时解析出语种名', () => {
    const parsed = packagePoisSchema.parse({
      pois: [{ ...poi, typeId: 't1' }],
      types: [
        {
          id: 't1',
          iconKey: 'ic_poi_scenic',
          names: [
            { lang: 'zh-Hans', text: '景点' },
            { lang: 'ja', text: '見どころ' },
          ],
        },
      ],
    })
    expect(parsed.types?.[0]?.names[1]).toEqual({ lang: 'ja', text: '見どころ' })
    expect(parsed.pois[0]?.typeId).toBe('t1')
  })

  it('类型图标位可以为 null', () => {
    const parsed = packagePoisSchema.parse({
      pois: [],
      types: [{ id: 't1', iconKey: null, names: [{ lang: 'zh-Hans', text: '未分类' }] }],
    })
    expect(parsed.types?.[0]?.iconKey).toBeNull()
  })
})
