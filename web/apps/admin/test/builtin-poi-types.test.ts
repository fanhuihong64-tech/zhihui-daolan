import { describe, expect, it } from 'vitest'
import {
  BUILTIN_POI_TYPES,
  builtinTypeByIcon,
  builtinTypeByName,
  guessBuiltinType,
} from '../src/pages/space-editor/builtin-poi-types.ts'

/**
 * 内置点位类型与「按名称猜类型」：纯规则。
 * 用户只打一个名字，类型块自己亮起来；猜不中就留空，绝不硬塞「景点」。
 */
describe('内置点位类型', () => {
  it('目录覆盖常用类型，每个都有四种语言名和线性图标', () => {
    const keys = BUILTIN_POI_TYPES.map((t) => t.key)
    for (const key of [
      'scenic',
      'exhibition',
      'memorial',
      'visitor_center',
      'ticket',
      'toilet',
      'parking',
      'entrance',
      'food',
      'shop',
      'rest',
      'medical',
      'nursery',
      'viewpoint',
      'station',
      'pier',
    ])
      expect(keys).toContain(key)
    for (const type of BUILTIN_POI_TYPES) {
      for (const lang of ['zh', 'en', 'ja', 'ko'] as const)
        expect(type.name[lang].length).toBeGreaterThan(0)
      expect(type.iconKey).toMatch(/^ic_poi_/)
    }
  })

  it('按名称猜：厕所/卫生间/洗手间 → 卫生间', () => {
    for (const name of ['东门卫生间', '游客中心厕所', '3 号洗手间'])
      expect(guessBuiltinType(name)?.key).toBe('toilet')
  })

  it('按名称猜：停车场、门、纪念馆、馆、游客中心、售票', () => {
    expect(guessBuiltinType('北门停车场')?.key).toBe('parking')
    expect(guessBuiltinType('南大门')?.key).toBe('entrance')
    expect(guessBuiltinType('毛泽东同志纪念馆')?.key).toBe('memorial')
    expect(guessBuiltinType('非遗展厅')?.key).toBe('exhibition')
    expect(guessBuiltinType('游客服务中心')?.key).toBe('visitor_center')
    expect(guessBuiltinType('东门售票')?.key).toBe('ticket')
  })

  it('更具体的词优先：母婴室不会被卫生间抢走，纪念馆不会被展馆抢走', () => {
    expect(guessBuiltinType('母婴室')?.key).toBe('nursery')
    expect(guessBuiltinType('烈士纪念馆')?.key).toBe('memorial')
  })

  it('猜不中留空', () => {
    expect(guessBuiltinType('韶山烈士陵园')).toBeNull()
    expect(guessBuiltinType('')).toBeNull()
  })

  it('同名/同图标对齐到内置译名', () => {
    expect(builtinTypeByName('卫生间')?.iconKey).toBe('ic_poi_toilet')
    expect(builtinTypeByName('没这个类型')).toBeNull()
    expect(builtinTypeByIcon('ic_poi_parking')?.name.zh).toBe('停车场')
  })
})
