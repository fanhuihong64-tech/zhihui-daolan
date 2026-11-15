import { describe, expect, it } from 'vitest'
import {
  customizationMark,
  devicesForScopes,
  dirtyCustomizationModules,
  emptyMarks,
  mergeMarks,
  pendingModules,
  sameMark,
  sameMarks,
  splitCustomizationFields,
} from '../src/modules/release/publish-marks.js'

const at = (iso: string) => new Date(iso)

describe('模块水位（纯函数）', () => {
  it('合并多张表：时间取最近、行数相加', () => {
    expect(
      mergeMarks([
        { at: '2026-11-12T01:00:00.000Z', rows: 3, dirty: 0 },
        { at: null, rows: 0, dirty: 0 },
        { at: '2026-11-12T02:00:00.000Z', rows: 5, dirty: 1 },
      ]),
    ).toEqual({ at: '2026-11-12T02:00:00.000Z', rows: 8, dirty: 1 })
  })

  it('比较水位：三个维度任一不同即有改动', () => {
    const base = { at: '2026-11-12T01:00:00.000Z', rows: 2, dirty: 0 }
    expect(sameMark(base, { ...base })).toBe(true)
    expect(sameMark(base, { ...base, rows: 3 })).toBe(false)
    expect(sameMark(base, { ...base, at: '2026-11-12T01:00:01.000Z' })).toBe(false)
    expect(sameMark(base, { ...base, dirty: 1 })).toBe(false)
  })

  it('没有基线时七个模块全部待发布', () => {
    expect(pendingModules(emptyMarks(), null)).toEqual([
      'content',
      'space',
      'appearance',
      'standby',
      'brand',
      'notice',
      'phrase',
    ])
  })

  it('只报水位变了的模块；发布后基线相同则清零', () => {
    const baseline = emptyMarks()
    const current = emptyMarks()
    current.content = { at: '2026-11-12T01:00:00.000Z', rows: 1, dirty: 0 }
    current.standby = { at: null, rows: 1, dirty: 1 }
    expect(pendingModules(current, baseline)).toEqual(['content', 'standby'])
    expect(sameMarks(current, current)).toBe(true)
    expect(pendingModules(current, current)).toEqual([])
  })

  it('终端定制草稿按前缀拆成外观与待机', () => {
    expect(
      splitCustomizationFields({
        'theme.mode': 'dark',
        'attract.highlights': true,
        'standby.idleSeconds': 120,
      }),
    ).toEqual({
      appearance: ['theme.mode'],
      standby: ['attract.highlights', 'standby.idleSeconds'],
    })
  })

  it('草稿 dirty：逐字段比较，删掉的字段也算改', () => {
    expect(dirtyCustomizationModules({ 'theme.mode': 'dark' }, {}, null, null)).toEqual({
      appearance: true,
      standby: false,
    })
    expect(dirtyCustomizationModules({ 'standby.idleSeconds': 120 }, {}, null, null)).toEqual({
      appearance: false,
      standby: true,
    })
    expect(
      dirtyCustomizationModules(
        { 'theme.mode': 'light' },
        { 'theme.mode': 'light' },
        'map-dark',
        'map-dark',
      ),
    ).toEqual({ appearance: false, standby: false })
    expect(dirtyCustomizationModules({}, { 'standby.idleSeconds': 90 }, null, null)).toEqual({
      appearance: false,
      standby: true,
    })
    // 草稿里删掉字段 + 换模板 → 两个模块都脏
    expect(
      dirtyCustomizationModules({}, { 'standby.idleSeconds': 90 }, 'map-dark', 'day-light'),
    ).toEqual({ appearance: true, standby: true })
  })

  it('终端定制水位：只数脏的、时间取最近', () => {
    const mark = customizationMark(
      [
        { module: 'appearance', dirty: true, updatedAt: at('2026-11-12T01:00:00.000Z') },
        { module: 'appearance', dirty: true, updatedAt: at('2026-11-12T03:00:00.000Z') },
        { module: 'appearance', dirty: false, updatedAt: at('2026-11-12T04:00:00.000Z') },
        { module: 'standby', dirty: true, updatedAt: at('2026-11-12T02:00:00.000Z') },
      ],
      'appearance',
    )
    expect(mark).toEqual({ at: '2026-11-12T03:00:00.000Z', rows: 2, dirty: 2 })
    expect(customizationMark([], 'standby')).toEqual({ at: null, rows: 0, dirty: 0 })
  })

  it('终端外观的影响面按范围算：项目 / 组 / 设备类型 / 设备位 / 单台', () => {
    const devices = [
      { id: 'd1', slotId: 's1', deviceTypeId: 't1', online: true },
      { id: 'd2', slotId: 's2', deviceTypeId: 't1', online: false },
      { id: 'd3', slotId: 's3', deviceTypeId: 't2', online: true },
    ]
    const groups = [{ id: 'g1', deviceIds: ['d1', 'd3'] }]
    const scope = (kind: 'project' | 'group' | 'device_type' | 'slot' | 'device', id: string) => ({
      kind,
      groupId: kind === 'group' ? id : null,
      deviceTypeId: kind === 'device_type' ? id : null,
      slotId: kind === 'slot' ? id : null,
      deviceId: kind === 'device' ? id : null,
    })
    expect([...devicesForScopes([scope('project', 'p')], devices, groups)].sort()).toEqual([
      'd1',
      'd2',
      'd3',
    ])
    expect([...devicesForScopes([scope('group', 'g1')], devices, groups)].sort()).toEqual([
      'd1',
      'd3',
    ])
    expect([...devicesForScopes([scope('device_type', 't1')], devices, groups)].sort()).toEqual([
      'd1',
      'd2',
    ])
    expect([...devicesForScopes([scope('slot', 's3')], devices, groups)]).toEqual(['d3'])
    expect([...devicesForScopes([scope('device', 'd2')], devices, groups)]).toEqual(['d2'])
    expect([...devicesForScopes([], devices, groups)].sort()).toEqual(['d1', 'd2', 'd3'])
  })
})
