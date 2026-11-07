import { describe, expect, it } from 'vitest'
import {
  bd09ToGcj02,
  bd09ToWgs84,
  type CornerGeoref,
  gcj02ToBd09,
  gcj02ToWgs84,
  geoToPixel,
  haversineMeters,
  isWithinGeoref,
  pixelToGeo,
  toWgs84,
  wgs84ToGcj02,
} from '../src/index.js'

/** 公开实现（coordtransform 等）广泛引用的天安门附近参考值 */
const P = { lng: 116.404, lat: 39.915 }

describe('坐标系转换', () => {
  it('WGS-84 → GCJ-02 与公开参考值一致', () => {
    const r = wgs84ToGcj02(P)
    expect(r.lng).toBeCloseTo(116.410_244_499_169_38, 9)
    expect(r.lat).toBeCloseTo(39.916_404_281_501_64, 9)
  })

  it('BD-09 ⇄ GCJ-02 与公开参考值一致', () => {
    const g = bd09ToGcj02(P)
    expect(g.lng).toBeCloseTo(116.397_627_291_193_15, 9)
    expect(g.lat).toBeCloseTo(39.908_656_739_576_31, 9)
    const b = gcj02ToBd09(P)
    expect(b.lng).toBeCloseTo(116.410_369_493_710_29, 9)
    expect(b.lat).toBeCloseTo(39.921_336_993_510_21, 9)
  })

  it('GCJ-02 → WGS-84 迭代求逆：再正向加偏回到原点，误差 < 1e-9 度', () => {
    for (const p of [P, { lng: 112.529_769, lat: 27.901_499 }, { lng: 121.47, lat: 31.23 }]) {
      const back = wgs84ToGcj02(gcj02ToWgs84(p))
      expect(Math.abs(back.lng - p.lng)).toBeLessThan(1e-9)
      expect(Math.abs(back.lat - p.lat)).toBeLessThan(1e-9)
    }
  })

  // BD-09 公开公式的正反两式本身不是严格互逆（约 5 厘米），对导览场景可忽略
  it('BD-09 → WGS-84 往返误差小于 10 厘米', () => {
    const wgs = { lng: 112.52, lat: 27.9 }
    const bd = gcj02ToBd09(wgs84ToGcj02(wgs))
    expect(haversineMeters(bd09ToWgs84(bd), wgs)).toBeLessThan(0.1)
  })

  it('韶山的偏移量级：BD-09 与 WGS-84 相距约 1 公里（不转换就会画错位置）', () => {
    const bd = { lng: 112.529_769, lat: 27.901_499 }
    const d = haversineMeters(bd, bd09ToWgs84(bd))
    expect(d).toBeGreaterThan(500)
    expect(d).toBeLessThan(1500)
  })

  it('中国境外不加偏', () => {
    const tokyo = { lng: 139.69, lat: 35.69 }
    expect(wgs84ToGcj02(tokyo)).toEqual(tokyo)
    expect(gcj02ToWgs84(tokyo)).toEqual(tokyo)
  })

  it('toWgs84 按声明的坐标系分派', () => {
    expect(toWgs84(P, 'wgs84')).toEqual(P)
    expect(toWgs84(P, 'gcj02')).toEqual(gcj02ToWgs84(P))
    expect(toWgs84(P, 'bd09')).toEqual(bd09ToWgs84(P))
  })
})

describe('底图两角配准', () => {
  const ref: CornerGeoref = {
    width: 3840,
    height: 2160,
    topLeft: { lng: 112.47, lat: 27.93 },
    bottomRight: { lng: 112.52, lat: 27.87 },
  }

  it('四角与中心落在预期位置', () => {
    expect(pixelToGeo(ref, { x: 0, y: 0 })).toEqual(ref.topLeft)
    const br = pixelToGeo(ref, { x: 3840, y: 2160 })
    expect(br.lng).toBeCloseTo(ref.bottomRight.lng, 12)
    expect(br.lat).toBeCloseTo(ref.bottomRight.lat, 12)
    const c = pixelToGeo(ref, { x: 1920, y: 1080 })
    expect(c.lng).toBeCloseTo(112.495, 12)
    expect(c.lat).toBeCloseTo(27.9, 12)
  })

  it('像素 ⇄ 经纬度互逆', () => {
    const px = { x: 1234.5, y: 987.25 }
    const back = geoToPixel(ref, pixelToGeo(ref, px))
    expect(back.x).toBeCloseTo(px.x, 6)
    expect(back.y).toBeCloseTo(px.y, 6)
  })

  it('判断是否落在底图范围内', () => {
    expect(isWithinGeoref(ref, { lng: 112.5, lat: 27.9 })).toBe(true)
    expect(isWithinGeoref(ref, { lng: 113.07, lat: 28.21 })).toBe(false)
  })
})
