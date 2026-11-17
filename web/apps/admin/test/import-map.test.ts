import { pixelToPseudo } from '@zhijing/core'
import { describe, expect, it } from 'vitest'
import { pixelToScreen, screenToPixel } from '../src/pages/space-editor/import-map.ts'

const frame = { width: 2048, height: 1536, maxLevel: 12 }
const camera = { lng: 0.01, lat: -0.002, zoom: 16 }

describe('屏幕点 → 底图像素', () => {
  it('容器正中落在当前镜头中心对应的像素上', () => {
    const center = pixelToPseudo(frame, 1000, 700)
    const pixel = screenToPixel(
      { x: 400, y: 300 },
      { width: 800, height: 600 },
      { lng: center.lng, lat: center.lat, zoom: 16 },
      frame,
    )
    expect(pixel?.x).toBeCloseTo(1000, 0)
    expect(pixel?.y).toBeCloseTo(700, 0)
  })

  it('向右下偏移 → 像素变大', () => {
    const center = pixelToPseudo(frame, 1000, 700)
    const pixel = screenToPixel(
      { x: 500, y: 400 },
      { width: 800, height: 600 },
      { lng: center.lng, lat: center.lat, zoom: 22 },
      frame,
    )
    expect(pixel?.x).toBeGreaterThan(1000)
    expect(pixel?.y).toBeGreaterThan(700)
  })

  it('底图外返回 null', () => {
    const center = pixelToPseudo(frame, 10, 10)
    const pixel = screenToPixel(
      { x: 799, y: 599 },
      { width: 800, height: 600 },
      { lng: center.lng, lat: center.lat, zoom: 10 },
      frame,
    )
    expect(pixel).toBeNull()
  })

  it('像素 → 屏幕 → 像素能回到原处（与地图投影同一口径）', () => {
    for (const point of [
      { x: 300, y: 200 },
      { x: 1000, y: 700 },
      { x: 1800, y: 1400 },
    ]) {
      const screen = pixelToScreen(point, { width: 900, height: 700 }, camera, frame)
      const back = screenToPixel(screen, { width: 900, height: 700 }, camera, frame)
      expect(back?.x).toBeCloseTo(point.x, 0)
      expect(back?.y).toBeCloseTo(point.y, 0)
    }
  })
})
