import { describe, expect, it } from 'vitest'
import {
  layoutMapMarkers,
  POI_SIZE,
  TERMINAL_HEIGHT,
  TERMINAL_LIFT,
  TERMINAL_STAND,
  TERMINAL_WIDTH,
} from '../../src/pages/overview/map-markers.tsx'

/**
 * 底图记号布局：尺寸固定、位置随显示尺寸缩放；
 * 挨太近的点位合并，终端屏幕不叠在一起（抬高站脚），也不压到点位圆点。
 */
const base = { width: 640, height: 360, spaceWidth: 1600, spaceHeight: 900 }

describe('底图记号布局', () => {
  it('坐标按显示尺寸缩放，点位固定 12px', () => {
    const [m] = layoutMapMarkers({
      ...base,
      pois: [{ id: 'p', x: 800, y: 450 }],
      terminals: [],
    })
    expect(m).toMatchObject({ kind: 'poi', x: 320, y: 180 })
    expect(POI_SIZE).toBe(12)
  })

  it('挨太近的点位合并成一个', () => {
    const markers = layoutMapMarkers({
      ...base,
      pois: [
        { id: 'a', x: 400, y: 300 },
        { id: 'b', x: 402, y: 301 },
        { id: 'c', x: 900, y: 700 },
      ],
      terminals: [],
    })
    expect(markers.map((m) => m.id)).toEqual(['a', 'c'])
  })

  it('终端屏幕抬到坐标上方，且两个终端不会叠在一起', () => {
    const markers = layoutMapMarkers({
      ...base,
      pois: [],
      terminals: [
        { id: 'a', x: 400, y: 300 },
        { id: 'b', x: 401, y: 300 },
      ],
    })
    expect(markers[0]).toMatchObject({ kind: 'terminal', lift: TERMINAL_LIFT })
    expect(markers[1]?.lift).toBeGreaterThan(TERMINAL_LIFT)
    // 屏幕底边 = 坐标 - lift - 站脚；第一块屏幕完全在点位圆点上方
    const screenBottom = 120 - TERMINAL_LIFT - TERMINAL_STAND
    expect(screenBottom).toBeLessThan(120 - POI_SIZE / 2)
    expect(TERMINAL_WIDTH).toBeGreaterThanOrEqual(10)
    expect(TERMINAL_HEIGHT).toBeGreaterThanOrEqual(10)
  })
})
