import type { PoiType } from '@zhijing/contract'
import { typeCategoryKey } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import {
  categoryValuesOf,
  legacyGroupOf,
  projectCategoryRows,
} from '../src/pages/customize/model.ts'

/** 终端定制·首页分类（t3g）：跟随项目全部分类，默认全开；老项目的固定 6 组映射过来 */
const t = (id: string, zh: string, sort: number, iconKey: string | null = null) =>
  ({ id, name: { zh }, iconKey, sort }) as unknown as PoiType

const types = [
  t('a', '景点', 1, 'ic_poi_scenic'),
  t('b', '卫生间', 2),
  t('c', '亲子乐园', 3),
  t('d', '停车场', 4, 'ic_poi_parking'),
]

describe('首页分类跟随项目分类', () => {
  it('没存过（平台默认 6 组全开）：全部项目分类、默认全开', () => {
    const saved = ['scenic', 'venue', 'service', 'toilet', 'food', 'transport'].map((key) => ({
      key,
      enabled: true,
      name: null,
    }))
    const rows = projectCategoryRows(saved, types)
    expect(rows.map((r) => r.name)).toEqual(['景点', '卫生间', '停车场', '亲子乐园'])
    expect(rows.every((r) => r.enabled)).toBe(true)
  })

  it('老项目：分类归到它那一组，继承那一组的开关与先后', () => {
    expect(legacyGroupOf(types[1] as PoiType)).toBe('toilet')
    expect(legacyGroupOf(types[3] as PoiType)).toBe('transport')
    const saved = [
      { key: 'transport', enabled: true, name: null },
      { key: 'toilet', enabled: false, name: null },
      { key: 'scenic', enabled: true, name: null },
    ]
    const rows = projectCategoryRows(saved, types)
    expect(rows.map((r) => [r.name, r.enabled])).toEqual([
      ['停车场', true],
      ['卫生间', false],
      ['景点', true],
      ['亲子乐园', true],
    ])
  })

  it('存过新口径：按存的顺序与开关，新建的打开接在后面，删掉的不显示；存回去带 typeId', () => {
    const saved = [
      {
        key: typeCategoryKey('00000000-0000-7000-8000-00000000000d'),
        typeId: 'd',
        enabled: false,
        name: null,
      },
      { key: 'x', typeId: 'gone', enabled: true, name: null },
      { key: 'y', typeId: 'a', enabled: true, name: null },
    ]
    const rows = projectCategoryRows(saved, types)
    expect(rows.map((r) => [r.typeId, r.enabled])).toEqual([
      ['d', false],
      ['a', true],
      ['b', true],
      ['c', true],
    ])
    const values = categoryValuesOf(rows)
    expect(values[0]).toMatchObject({ typeId: 'd', enabled: false, name: null })
  })
})
