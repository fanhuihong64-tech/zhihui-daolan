import type { Poi, PoiType } from '@zhijing/contract'
import { cornersToGeoref } from '@zhijing/core'
import { describe, expect, it } from 'vitest'
import {
  createPayloadOf,
  evaluateRows,
  type ImportContext,
  type ImportRow,
  leadIssue,
  type RowInput,
  rowInputsOf,
  statusText,
  updatePayloadOf,
  writeCount,
} from '../src/pages/space-editor/import-model.ts'

const frame = { width: 2000, height: 1500, maxLevel: 12 } as const
const georef = cornersToGeoref(
  2000,
  1500,
  { lng: 112.0, lat: 27.9 },
  { lng: 112.1, lat: 27.8 },
).transform

const types = [
  { id: 't-scenic', name: { zh: '景点' } },
  { id: 't-square', name: { zh: '广场' } },
] as unknown as PoiType[]

function poi(overrides: Partial<Poi> & Pick<Poi, 'id' | 'name'>): Poi {
  return {
    tenantId: 'tenant',
    projectId: 'project',
    spaceId: 'space',
    typeId: null,
    intro: null,
    pixel: { x: 100, y: 100 },
    floor: 0,
    geo: null,
    geoSource: null,
    icon: null,
    iconKey: null,
    code: null,
    aliases: [],
    searchTerms: [],
    displayLevel: 'far',
    status: 'active',
    labelVisible: true,
    tags: [],
    typeUnconfirmed: false,
    closedReason: null,
    openHours: null,
    blocks: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    version: 3,
    ...overrides,
  } as Poi
}

function input(overrides: Partial<RowInput>): RowInput {
  return {
    id: 'row-1',
    line: 2,
    name: '故居',
    enName: '',
    typeName: '',
    floorText: '',
    aliasText: '',
    code: '',
    intro: '',
    geo: null,
    pixelInput: null,
    coordPartial: false,
    included: true,
    targetId: null,
    ...overrides,
  }
}

function ctx(overrides: Partial<ImportContext> = {}): ImportContext {
  return {
    frame,
    georef: null,
    floor: 0,
    types,
    pois: [],
    spaceId: 'space',
    ...overrides,
  }
}

describe('从表格行建立输入', () => {
  it('列号映射成字段；缺坐标列时 geo/pixel 都是空', () => {
    const inputs = rowInputsOf(
      { rows: [['故居', '景点', '10', '20']] },
      { name: 0, type: 1, x: 2, y: 3 },
      0,
    )
    expect(inputs[0]).toMatchObject({
      name: '故居',
      typeName: '景点',
      pixelInput: { x: '10', y: '20' },
      line: 2,
    })
    expect(rowInputsOf({ rows: [['只有名字']] }, { name: 0 })[0]?.geo).toBeNull()
  })

  it('只映射了经度没纬度 → 坐标缺一半', () => {
    const inputs = rowInputsOf({ rows: [['故居', '112.1']] }, { name: 0, lng: 1 })
    expect(inputs[0]?.coordPartial).toBe(true)
  })
})

describe('坐标落位', () => {
  it('像素坐标在底图内 → 新建', () => {
    const [row] = evaluateRows(
      [input({ pixelInput: { x: '800', y: '600' }, typeName: '景点' })],
      ctx(),
    )
    expect(row?.action).toBe('create')
    expect(row?.pixel).toEqual({ x: 800, y: 600 })
    expect(row?.typeId).toBe('t-scenic')
    expect(writeCount([row as ImportRow])).toBe(1)
  })

  it('坐标越界 → 阻塞；短语就地，底图尺寸放进细节', () => {
    const [row] = evaluateRows([input({ pixelInput: { x: '9999', y: '10' } })], ctx())
    expect(row?.action).toBe('blocked')
    expect(statusText(row as ImportRow)).toBe('坐标越界')
    expect(leadIssue(row as ImportRow)?.detail).toContain('2000×1500')
  })

  it('有配准时经纬度换算成像素', () => {
    const [row] = evaluateRows([input({ geo: { lng: '112.05', lat: '27.85' } })], ctx({ georef }))
    expect(row?.action).toBe('create')
    expect(row?.pixel?.x).toBeGreaterThan(900)
    expect(row?.pixel?.x).toBeLessThan(1100)
    expect(row?.pixel?.y).toBeGreaterThan(650)
    expect(row?.pixel?.y).toBeLessThan(850)
  })

  it('没配准 → 不猜，转成待放草稿', () => {
    const [row] = evaluateRows([input({ geo: { lng: '112.05', lat: '27.85' } })], ctx())
    expect(row?.action).toBe('draft')
    expect(row?.issues[0]?.code).toBe('no_georef')
    expect(row?.issues[0]?.blocking).toBe(false)
  })
})

describe('校验', () => {
  it('缺名称、楼层对不上都阻塞', () => {
    const rows = evaluateRows(
      [input({ name: '' }), input({ id: 'row-3', name: '广场', floorText: '2' })],
      ctx(),
    )
    expect(rows[0]?.issues.map((i) => i.code)).toContain('missing_name')
    expect(rows[1]?.issues.map((i) => i.code)).toContain('floor_mismatch')
    expect(rows.every((row) => row.action === 'blocked')).toBe(true)
  })

  it('表里同名：后一行阻塞，前一行照常', () => {
    const rows = evaluateRows(
      [
        input({ name: '故居', pixelInput: { x: '10', y: '10' } }),
        input({ id: 'row-2', name: '故居 ', pixelInput: { x: '20', y: '20' } }),
      ],
      ctx(),
    )
    expect(rows[0]?.action).toBe('create')
    expect(rows[1]?.issues.map((i) => i.code)).toContain('duplicate_in_file')
  })

  it('勾掉的错误行：不入、不再报错', () => {
    const [row] = evaluateRows([input({ name: '', included: false })], ctx())
    expect(row?.action).toBe('blocked')
    expect(statusText(row as ImportRow)).toBe('不入')
    expect(leadIssue(row as ImportRow)).toBeNull()
  })
})

describe('分类自动建', () => {
  it('类型在项目里没有 → 按表里名字新建分类，不拦，照样新建点位', () => {
    const [row] = evaluateRows(
      [input({ name: '研学点', typeName: ' 研学基地 ', pixelInput: { x: '10', y: '10' } })],
      ctx(),
    )
    expect(row?.action).toBe('create')
    expect(row?.newType).toBe('研学基地')
    expect(row?.typeId).toBeNull()
    expect(row?.issues.every((i) => !i.blocking)).toBe(true)
    expect(statusText(row as ImportRow)).toBe('新建 · 新分类')
    expect(writeCount([row as ImportRow])).toBe(1)
  })

  it('已有点位换成新分类 → 算更新', () => {
    const existing = poi({ id: 'p1', name: { zh: '故居' }, typeId: 't-scenic' })
    const [row] = evaluateRows(
      [input({ name: '故居', typeName: '研学基地' })],
      ctx({ pois: [existing] }),
    )
    expect(row?.action).toBe('update')
    expect(statusText(row as ImportRow)).toBe('更新已有 · 新分类')
  })

  it('改选已有分类后不再新建', () => {
    const [row] = evaluateRows(
      [input({ name: '研学点', typeName: '景点', pixelInput: { x: '10', y: '10' } })],
      ctx(),
    )
    expect(row?.newType).toBeNull()
    expect(row?.typeId).toBe('t-scenic')
  })
})

describe('已匹配的已有点位', () => {
  const existing = poi({ id: 'p1', name: { zh: '韶山北站' }, typeId: 't-square' })

  it('有经纬度但没配准：沿用原位，状态是没有变化，不叫人拖', () => {
    const [row] = evaluateRows(
      [input({ name: '韶山北站', geo: { lng: '112.05', lat: '27.85' } })],
      ctx({ pois: [existing] }),
    )
    expect(row?.action).toBe('unchanged')
    expect(row?.issues.map((i) => i.code)).not.toContain('no_georef')
    expect(statusText(row as ImportRow)).toBe('没有变化')
    expect(row?.targetPixel).toEqual({ x: 100, y: 100 })
  })

  it('表里类型留空：类型显示原分类，不算改动', () => {
    const [row] = evaluateRows([input({ name: '韶山北站' })], ctx({ pois: [existing] }))
    expect(row?.typeId).toBe('t-square')
    expect(row?.action).toBe('unchanged')
    expect(updatePayloadOf(row as ImportRow, existing)).toBeNull()
  })
})

describe('幂等：按名称 + 坐标匹配已有点位', () => {
  const existing = poi({
    id: 'p1',
    name: { zh: '故居' },
    pixel: { x: 100, y: 100 },
    typeId: 't-scenic',
    code: 'GJ',
    aliases: ['老屋'],
  })

  it('同名同坐标 → 更新或没变化，不新建', () => {
    const [same] = evaluateRows(
      [input({ name: '故居', pixelInput: { x: '100', y: '100' } })],
      ctx({ pois: [existing] }),
    )
    expect(same?.action).toBe('unchanged')
    expect(same?.targetId).toBe('p1')

    const [changed] = evaluateRows(
      [input({ name: '故居', pixelInput: { x: '100', y: '100' }, typeName: '广场' })],
      ctx({ pois: [existing] }),
    )
    expect(changed?.action).toBe('update')
    expect(updatePayloadOf(changed as ImportRow, existing)).toMatchObject({ typeId: 't-square' })
  })

  it('同名但坐标不同 → 另建一个，并提示同名在别处', () => {
    const [row] = evaluateRows(
      [input({ name: '故居', pixelInput: { x: '300', y: '300' } })],
      ctx({ pois: [existing] }),
    )
    expect(row?.action).toBe('create')
    expect(row?.issues.map((i) => i.code)).toContain('same_name_elsewhere')
    expect(row?.issues[0]?.blocking).toBe(false)
  })

  it('只有名称、同名唯一 → 更新已有，不排草稿', () => {
    const [row] = evaluateRows(
      [input({ name: '故居', typeName: '广场' })],
      ctx({ pois: [existing] }),
    )
    expect(row?.action).toBe('update')
    expect(row?.targetId).toBe('p1')
  })

  it('只有名称、没有同名 → 待放草稿', () => {
    const [row] = evaluateRows([input({ name: '新地方' })], ctx())
    expect(row?.action).toBe('draft')
  })

  it('只有名称、同名多个 → 让人选，不瞎猜', () => {
    const [row] = evaluateRows(
      [input({ name: '故居' })],
      ctx({
        pois: [existing, poi({ id: 'p2', name: { zh: '故居' }, pixel: { x: 500, y: 500 } })],
      }),
    )
    expect(row?.action).toBe('blocked')
    expect(row?.issues.map((i) => i.code)).toContain('ambiguous_name')
    expect(row?.matches).toHaveLength(2)
  })

  it('选定目标后按选定行更新', () => {
    const [row] = evaluateRows(
      [input({ name: '故居', targetId: 'p2', typeName: '景点' })],
      ctx({
        pois: [
          existing,
          poi({ id: 'p2', name: { zh: '故居' }, pixel: { x: 500, y: 500 }, version: 9 }),
        ],
      }),
    )
    expect(row?.action).toBe('update')
    expect(row?.targetId).toBe('p2')
  })
})

describe('写入参数', () => {
  it('新建只带表里给了的字段；英文名并进 name', () => {
    const [row] = evaluateRows(
      [
        input({
          name: '故居',
          enName: 'Former Residence',
          typeName: '景点',
          pixelInput: { x: '5', y: '6' },
        }),
      ],
      ctx(),
    )
    expect(createPayloadOf(row as ImportRow, ctx())).toEqual({
      spaceId: 'space',
      name: { zh: '故居', en: 'Former Residence' },
      pixel: { x: 5, y: 6 },
      typeId: 't-scenic',
    })
  })

  it('更新不改的字段不传；表里没给英文名时保留原有英文名', () => {
    const existing = poi({
      id: 'p1',
      name: { zh: '故居', en: 'Former Residence' },
      pixel: { x: 100, y: 100 },
      typeId: 't-scenic',
    })
    const [row] = evaluateRows(
      [input({ name: '故居', typeName: '广场', pixelInput: { x: '100', y: '100' } })],
      ctx({ pois: [existing] }),
    )
    expect(updatePayloadOf(row as ImportRow, existing)).toEqual({
      id: 'p1',
      expectedVersion: 3,
      typeId: 't-square',
    })
  })

  it('拖动落位后再算：草稿变成新建', () => {
    const [draft] = evaluateRows([input({ name: '新地方' })], ctx())
    expect(draft?.action).toBe('draft')
    const [placed] = evaluateRows(
      [{ ...(draft as ImportRow), pixelInput: { x: '700', y: '800' } }],
      ctx(),
    )
    expect(placed?.action).toBe('create')
    expect(placed?.pixel).toEqual({ x: 700, y: 800 })
  })
})
