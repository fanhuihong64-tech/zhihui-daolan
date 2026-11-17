import { describe, expect, it } from 'vitest'
import {
  layoutPoiMarkers,
  MARKER_SIZE,
  overviewPoints,
} from '../../src/pages/overview/map-markers.tsx'

/**
 * 概览底图只画真正的点位：坐标按显示尺寸缩放、尺寸固定；
 * 挨太近的点位合并，避免叠成一团。
 */
const base = { width: 640, height: 360, spaceWidth: 1600, spaceHeight: 900 }
const poi = (id: string, x: number, y: number) => ({
  id,
  x,
  y,
  iconKey: 'ic_poi_scenic' as const,
  name: id,
})

describe('概览点位布局', () => {
  it('坐标按显示尺寸缩放，记号固定 18px', () => {
    const [m] = layoutPoiMarkers({ ...base, pois: [poi('p', 800, 450)] })
    expect(m).toMatchObject({ id: 'p', left: 320, top: 180 })
    expect(MARKER_SIZE).toBe(18)
  })

  it('挨太近的点位合并成一个', () => {
    const markers = layoutPoiMarkers({
      ...base,
      pois: [poi('a', 400, 300), poi('b', 402, 301), poi('c', 900, 700)],
    })
    expect(markers.map((m) => m.id)).toEqual(['a', 'c'])
  })

  it('超长宽比或空点位时不画', () => {
    expect(layoutPoiMarkers({ ...base, width: 0, pois: [poi('a', 1, 1)] })).toEqual([])
    expect(layoutPoiMarkers({ ...base, pois: [] })).toEqual([])
  })
})

describe('概览只画真正的点位（t3h 白方块）', () => {
  const p = (
    id: string,
    extra: Partial<{
      spaceId: string
      status: string
      iconKey: string | null
      typeId: string | null
    }> = {},
  ) =>
    ({
      id,
      spaceId: 's1',
      status: 'published',
      iconKey: 'ic_poi_toilet',
      typeId: null,
      pixel: { x: 10, y: 20 },
      name: { zh: id },
      ...extra,
    }) as unknown as Parameters<typeof overviewPoints>[0][number]

  it('只要当前空间、未隐藏的点位；不含设备（旧版把终端画成白色小屏）', () => {
    const out = overviewPoints(
      [p('a'), p('b', { spaceId: 's2' }), p('c', { status: 'hidden' })],
      's1',
    )
    expect(out.map((x) => x.id)).toEqual(['a'])
    expect(out[0]).toMatchObject({ x: 10, y: 20, iconKey: 'ic_poi_toilet', name: 'a' })
  })

  it('点位没选图标时用分类图标，都没有再用景点图标——不会出现没图标的白块', () => {
    const icons = new Map([['t1', 'ic_poi_food' as const]])
    const out = overviewPoints(
      [p('a', { iconKey: null, typeId: 't1' }), p('b', { iconKey: null })],
      's1',
      icons,
    )
    expect(out.map((x) => x.iconKey)).toEqual(['ic_poi_food', 'ic_poi_scenic'])
  })
})
