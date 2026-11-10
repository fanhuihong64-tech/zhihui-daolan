import { describe, expect, it } from 'vitest'
import {
  buildTodoItems,
  deviceStateMatchesTodo,
  matrixRowMatchesTodo,
  parseTodo,
  poiMatchesTodo,
} from '../src/pages/todo-filter.ts'

const progress = {
  pois: 20,
  poisWithAudio: 15,
  poisMissingPhoto: 3,
  poisMissingEn: 2,
  poisTypeUnconfirmed: 4,
}

describe('待办条（R02/R30）', () => {
  it('五项齐全时每项带目标页与 todo 参数', () => {
    const items = buildTodoItems(progress, 2)
    expect(items.map((i) => i.key)).toEqual(['photo', 'audio', 'en', 'type', 'offline'])
    expect(items.find((i) => i.key === 'photo')).toMatchObject({
      to: '/space',
      search: { todo: 'photo' },
      count: 3,
    })
    expect(items.find((i) => i.key === 'audio')).toMatchObject({
      to: '/content',
      search: { todo: 'audio' },
      count: 5, // 20 - 15
    })
    expect(items.find((i) => i.key === 'en')).toMatchObject({
      to: '/content',
      search: { todo: 'en' },
      count: 2,
    })
    expect(items.find((i) => i.key === 'type')).toMatchObject({
      to: '/space',
      search: { todo: 'type' },
      count: 4,
    })
    expect(items.find((i) => i.key === 'offline')).toMatchObject({
      to: '/devices',
      search: { todo: 'offline', status: 'offline' },
      count: 2,
    })
  })

  it('计数为 0 的项不出现；没有离线数就不出离线项', () => {
    const items = buildTodoItems({ ...progress, poisMissingPhoto: 0, poisTypeUnconfirmed: 0 })
    expect(items.map((i) => i.key)).toEqual(['audio', 'en'])
    expect(buildTodoItems(undefined, undefined)).toEqual([])
  })

  it('parseTodo 只认五个键', () => {
    expect(parseTodo('photo')).toBe('photo')
    expect(parseTodo('bogus')).toBeNull()
    expect(parseTodo(undefined)).toBeNull()
  })
})

describe('按行过滤（R02/R03）', () => {
  it('空间页：类型待确认只留待确认；缺照片只留无图点位（未查清时不误杀）', () => {
    expect(poiMatchesTodo({ typeUnconfirmed: true }, 'type')).toBe(true)
    expect(poiMatchesTodo({ typeUnconfirmed: false }, 'type')).toBe(false)
    expect(poiMatchesTodo({}, 'photo', false)).toBe(true)
    expect(poiMatchesTodo({}, 'photo', true)).toBe(false)
    expect(poiMatchesTodo({}, 'photo', undefined)).toBe(true)
    expect(poiMatchesTodo({}, null, false)).toBe(true)
  })

  it('内容页：讲解未生成只看默认语种缺音频；没英文只看英文格没文本', () => {
    const langs = [
      { lang: 'zh-Hans', isDefault: true },
      { lang: 'en', isDefault: false },
    ]
    const missingAudio = {
      cells: {
        'zh-Hans': { text: { title: '甲' }, audio: { status: 'missing' } },
        en: { text: { title: 'A' }, audio: { status: 'ready' } },
      },
    }
    const full = {
      cells: {
        'zh-Hans': { text: { title: '甲' }, audio: { status: 'ready' } },
        en: { text: { title: 'A' }, audio: { status: 'ready' } },
      },
    }
    const noEn = {
      cells: {
        'zh-Hans': { text: { title: '甲' }, audio: { status: 'ready' } },
        en: { audio: { status: 'missing' } },
      },
    }
    expect(matrixRowMatchesTodo(missingAudio, 'audio', langs)).toBe(true)
    expect(matrixRowMatchesTodo(full, 'audio', langs)).toBe(false)
    expect(matrixRowMatchesTodo(noEn, 'en', langs)).toBe(true)
    expect(matrixRowMatchesTodo(full, 'en', langs)).toBe(false)
    expect(matrixRowMatchesTodo(full, null, langs)).toBe(true)
  })

  it('设备页：离线只留 offline/never', () => {
    expect(deviceStateMatchesTodo('offline', 'offline')).toBe(true)
    expect(deviceStateMatchesTodo('never', 'offline')).toBe(true)
    expect(deviceStateMatchesTodo('online', 'offline')).toBe(false)
    expect(deviceStateMatchesTodo('online', null)).toBe(true)
  })
})
