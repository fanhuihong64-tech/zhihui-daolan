import { describe, expect, it } from 'vitest'
import {
  PLATFORM_CUSTOMIZATION,
  terminalCustomizationSchema,
  toPackageTerminal,
  typeCategoryKey,
} from '../src/customize/index.js'
import { type PackageCategory, packageTerminalConfigSchema } from '../src/package/index.js'

/** 首页分类跟随项目分类（t3g）：老数据不变，存过新口径就按项目分类出，新建的默认打开 */
const A = '019a0000-0000-7000-8000-00000000000a'
const B = '019a0000-0000-7000-8000-00000000000b'
const C = '019a0000-0000-7000-8000-00000000000c'
const cat = (id: string, zh: string): PackageCategory => ({
  key: typeCategoryKey(id),
  iconKey: 'ic_poi_scenic',
  names: [{ lang: 'zh-Hans', text: zh }],
  poiIconKeys: ['ic_poi_scenic'],
  poiTypeIds: [id],
})
const LEGACY: PackageCategory[] = [
  {
    key: 'scenic',
    iconKey: 'ic_poi_scenic',
    names: [{ lang: 'zh-Hans', text: '景点' }],
    poiIconKeys: [],
  },
]
const projectCategories = new Map([
  [A, cat(A, '景点')],
  [B, cat(B, '展馆')],
  [C, cat(C, '亲子')],
])
const ctx = {
  categories: LEGACY,
  projectCategories,
  languages: ['zh-Hans'],
  defaultLanguage: 'zh-Hans',
}

describe('首页分类跟随项目分类', () => {
  it('键合内容包格式，旧的固定键照旧合法', () => {
    expect(typeCategoryKey(A)).toMatch(/^[a-z][a-z0-9_]{0,31}$/)
    expect(typeCategoryKey(A)).not.toBe(typeCategoryKey(B))
    const legacy = terminalCustomizationSchema.shape.categories.safeParse([
      { key: 'scenic', enabled: true, name: null },
    ])
    expect(legacy.success).toBe(true)
  })

  it('项目还没有分类：内容包照旧是固定组', () => {
    const t = toPackageTerminal(PLATFORM_CUSTOMIZATION, { ...ctx, projectCategories: new Map() })
    expect(t.categories.map((c) => c.key)).toEqual(['scenic'])
  })

  it('老项目（只存了固定组）：项目分类按图标归组，继承开关与先后，归不上的打开放最后', () => {
    const groups: PackageCategory[] = [
      { key: 'venue', iconKey: 'ic_poi_exhibition', names: [], poiIconKeys: ['ic_poi_exhibition'] },
      { key: 'scenic', iconKey: 'ic_poi_scenic', names: [], poiIconKeys: ['ic_poi_scenic'] },
    ]
    const mixed = new Map([
      [A, cat(A, '景点')],
      [B, { ...cat(B, '展馆'), iconKey: 'ic_poi_exhibition' }],
      [C, { ...cat(C, '亲子'), iconKey: 'ic_poi_rest' }],
    ])
    const values = {
      ...PLATFORM_CUSTOMIZATION,
      categories: [
        { key: 'venue', enabled: true, name: null },
        { key: 'scenic', enabled: false, name: null },
      ],
    }
    const t = toPackageTerminal(values, { ...ctx, categories: groups, projectCategories: mixed })
    expect(t.categories.map((c) => c.names[0]?.text)).toEqual(['展馆', '亲子'])
  })

  it('存过新口径：按存的顺序与开关；项目里后来新建的默认打开接在后面；删掉的不出现', () => {
    const values = {
      ...PLATFORM_CUSTOMIZATION,
      categories: [
        { key: typeCategoryKey(B), typeId: B, enabled: true, name: null },
        { key: typeCategoryKey(A), typeId: A, enabled: false, name: null },
        // 已删掉的分类
        {
          key: typeCategoryKey('019a0000-0000-7000-8000-0000000000ff'),
          typeId: '019a0000-0000-7000-8000-0000000000ff',
          enabled: true,
          name: null,
        },
      ],
    }
    const t = toPackageTerminal(values, ctx)
    expect(t.categories.map((c) => c.names[0]?.text)).toEqual(['展馆', '亲子'])
    expect(t.categories[0]?.poiTypeIds).toEqual([B])
    expect(packageTerminalConfigSchema.safeParse(t).success).toBe(true)
  })
})
