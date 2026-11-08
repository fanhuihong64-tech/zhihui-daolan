import { describe, expect, it } from 'vitest'
import {
  BASEMAP_ZOOM_OFFSET,
  basemapLevelSize,
  basemapMaxLevel,
  basemapPseudoBounds,
  basemapTileZxy,
  cornersToGeoref,
  fitGeoref,
  georefGeoToPixel,
  georefPixelToGeo,
  metersPerPixel,
  pixelToPseudo,
  pseudoToPixel,
} from '../src/index.js'

describe('底图金字塔', () => {
  it('韶山 3840×2160 是 0–3 共 4 级，4 万像素宽是 0–7 级', () => {
    expect(basemapMaxLevel(3840, 2160)).toBe(3)
    expect(basemapMaxLevel(40_000, 12_000)).toBe(7)
    expect(basemapMaxLevel(512, 300)).toBe(0)
  })

  it('每级尺寸逐级 ÷2，瓦片行列数向上取整', () => {
    expect(basemapLevelSize(3840, 2160, 3, 3)).toEqual({
      width: 3840,
      height: 2160,
      columns: 8,
      rows: 5,
    })
    expect(basemapLevelSize(3840, 2160, 0, 3)).toEqual({
      width: 480,
      height: 270,
      columns: 1,
      rows: 1,
    })
  })

  it('第 0 级左上瓦片落在墨卡托网格的正中（赤道、本初子午线）', () => {
    expect(basemapTileZxy(0, 0, 0)).toEqual({ z: BASEMAP_ZOOM_OFFSET, x: 512, y: 512 })
    expect(basemapTileZxy(3, 7, 4)).toEqual({ z: 13, x: 4096 + 7, y: 4096 + 4 })
  })
})

describe('像素 ↔ 伪经纬度', () => {
  const frame = { width: 3840, height: 2160, maxLevel: 3 }

  it('左上角是 (0°, 0°)，向东向南展开', () => {
    expect(pixelToPseudo(frame, 0, 0)).toEqual({ lng: 0, lat: 0 })
    const [[west, south], [east, north]] = basemapPseudoBounds(frame)
    expect(west).toBe(0)
    expect(north).toBeCloseTo(0, 12)
    expect(east).toBeGreaterThan(0)
    expect(south).toBeLessThan(0)
  })

  it('精确互逆（误差远小于 0.001 像素）', () => {
    for (const [x, y] of [
      [0, 0],
      [1234.5, 987.25],
      [3840, 2160],
    ] as const) {
      const p = pixelToPseudo(frame, x, y)
      const back = pseudoToPixel(frame, p.lng, p.lat)
      expect(back.x).toBeCloseTo(x, 6)
      expect(back.y).toBeCloseTo(y, 6)
    }
  })
})

describe('配准', () => {
  // 一张正北朝上、每像素 2 米的假想底图（数值为构造的测试数据，不代表任何真实地点）
  const truth = cornersToGeoref(
    1000,
    800,
    { lng: 112.5, lat: 27.9 },
    {
      lng: 112.5 + 2000 / (111_195 * Math.cos((27.8928 * Math.PI) / 180)),
      lat: 27.9 - 1600 / 111_195,
    },
  )
  const control = (x: number, y: number) => ({
    pixel: { x, y },
    geo: georefPixelToGeo(truth.transform, x, y),
  })

  it('两点相似变换：控制点残差为 0，其余点与真值一致到厘米级', () => {
    const fit = fitGeoref([control(100, 100), control(900, 700)])
    expect(fit.method).toBe('similarity')
    expect(fit.rmsMeters).toBeLessThan(1e-6)
    const g = georefPixelToGeo(fit.transform, 500, 300)
    const t = georefPixelToGeo(truth.transform, 500, 300)
    expect(Math.abs(g.lng - t.lng)).toBeLessThan(1e-6)
    expect(Math.abs(g.lat - t.lat)).toBeLessThan(1e-6)
    expect(metersPerPixel(fit.transform)).toBeCloseTo(2, 2)
  })

  it('多点仿射：能找出点错的那个控制点（残差最大）', () => {
    const points = [
      control(0, 0),
      control(500, 0),
      control(1000, 0),
      control(0, 800),
      control(500, 800),
      control(1000, 800),
      control(500, 400),
    ]
    const bad = points.map((p, i) =>
      i === 6 ? { ...p, geo: { lng: p.geo.lng + 0.001, lat: p.geo.lat } } : p,
    )
    const fit = fitGeoref(bad)
    expect(fit.method).toBe('affine')
    const worst = fit.residualsMeters.indexOf(Math.max(...fit.residualsMeters))
    expect(worst).toBe(6)
    expect(fitGeoref(points).rmsMeters).toBeLessThan(1e-6)
  })

  it('像素 → 经纬度 → 像素 往返', () => {
    const fit = fitGeoref([control(10, 20), control(700, 90), control(300, 650)])
    const g = georefPixelToGeo(fit.transform, 420, 310)
    const p = georefGeoToPixel(fit.transform, g.lng, g.lat)
    expect(p.x).toBeCloseTo(420, 6)
    expect(p.y).toBeCloseTo(310, 6)
  })

  it('控制点不足、重合、共线时拒绝', () => {
    expect(() => fitGeoref([control(1, 1)])).toThrow()
    expect(() => fitGeoref([control(1, 1), control(1, 1)])).toThrow()
    expect(() => fitGeoref([control(0, 0), control(10, 10), control(20, 20)])).toThrow()
  })
})
