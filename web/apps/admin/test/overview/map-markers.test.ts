import { describe, expect, it } from 'vitest'
import { layoutPoiMarkers, MARKER_SIZE } from '../../src/pages/overview/map-markers.tsx'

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
