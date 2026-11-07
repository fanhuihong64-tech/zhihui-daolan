import { describe, expect, it } from 'vitest'
import { findPoiConflicts, nearThresholdPx, normalizePoiName } from '../src/index.js'

// 点位名取自韶山底图上印着的地名
const existing = [
  { id: 'a', name: '韶山红色记忆城', x: 2487, y: 1443 },
  { id: 'b', name: '韶山军博园', aliases: ['军博园'], x: 2543, y: 1640 },
  { id: 'c', name: '银田银河景区', x: 3540, y: 1515, displayLevel: 'mid' as const },
]

describe('点位名称规范化', () => {
  it('全半角、空白、标点、「景区」后缀不影响判断', () => {
    expect(normalizePoiName('银田银河景区')).toBe(normalizePoiName(' 银田银河 '))
    expect(normalizePoiName('ＡＢＣ·馆')).toBe('abc馆')
    expect(normalizePoiName('景区')).toBe('景区') // 只剩后缀时不去
  })
})

describe('重复与过近检测', () => {
  const nearPx = nearThresholdPx(3840, 2160)

  it('阈值按底图长边折算', () => {
    expect(nearPx).toBe(46)
    expect(nearThresholdPx(800, 600)).toBe(24)
  })

  it('同名（规范化后）与别名命中算重复', () => {
    const same = findPoiConflicts({ name: '韶山红色记忆城 ', x: 100, y: 100 }, existing, { nearPx })
    expect(same.duplicates).toEqual([{ poiId: 'a', name: '韶山红色记忆城', reason: 'same_name' }])
    const alias = findPoiConflicts({ name: '军博园', x: 100, y: 100 }, existing, { nearPx })
    expect(alias.duplicates[0]).toMatchObject({ poiId: 'b', reason: 'alias' })
  })

  it('过近只在同一可见档时提示，按距离排序', () => {
    const r = findPoiConflicts({ name: '新点', x: 2500, y: 1450 }, existing, { nearPx })
    expect(r.tooClose).toEqual([{ poiId: 'a', name: '韶山红色记忆城', distancePx: 15 }])
    const otherLevel = findPoiConflicts({ name: '新点', x: 3545, y: 1515 }, existing, { nearPx })
    expect(otherLevel.tooClose).toEqual([])
  })

  it('编辑自己时不和自己比', () => {
    const r = findPoiConflicts({ id: 'a', name: '韶山红色记忆城', x: 2487, y: 1443 }, existing, {
      nearPx,
    })
    expect(r).toEqual({ duplicates: [], tooClose: [] })
  })
})
