import type { Space } from '@zhijing/contract'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  basemapSourceOf,
  imagePerScreen,
  lngLatToPixel,
  maxZoomOf,
  minZoomOf,
  nudgeStep,
  pixelToLngLat,
  zoomTiers,
} from '../src/pages/space-editor/map-shared.ts'

/** 一张 24000×13500 的底图：最大级 = ceil(log2(24000/512)) = 6 */
const BIG = { width: 24_000, height: 13_500, maxLevel: 6, zoomOffset: 10 }
const SMALL = { width: 1600, height: 900, maxLevel: 2 }

function spaceOf(overrides: Partial<Space>): Space {
  return {
    id: 'sp1',
    tenantId: 't1',
    projectId: 'p1',
    parentId: null,
    kind: 'area',
    name: { zh: '测试空间' },
    floor: 0,
    sort: 0,
    basemap: {
      assetId: '01asset',
      contentType: 'image/jpeg',
      byteSize: 1024,
      width: 24_000,
      height: 13_500,
    },
    tiles: null,
    compass: null,
    georef: null,
    northBearing: 0,
    entrance: null,
    poiCount: 0,
    routeCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    version: 1,
    ...overrides,
  } as Space
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('底图像素 ↔ 伪经纬度（选位地图与编辑器同一口径）', () => {
  it('四角与任意点往返误差 < 0.5 像素', () => {
    for (const frame of [BIG, SMALL]) {
      const points = [
        { x: 0, y: 0 },
        { x: frame.width, y: frame.height },
        { x: 1, y: 1 },
        { x: frame.width * 0.37, y: frame.height * 0.62 },
      ]
      for (const p of points) {
        const [lng, lat] = pixelToLngLat(frame, p)
        const back = lngLatToPixel(frame, lng, lat)
        expect(Math.abs(back.x - p.x)).toBeLessThan(0.5)
        expect(Math.abs(back.y - p.y)).toBeLessThan(0.5)
      }
    }
  })

  it('左上角钉在 (0°, 0°) 附近、右下角在右下（伪经纬度）', () => {
    const [tlLng, tlLat] = pixelToLngLat(BIG, { x: 0, y: 0 })
    const [brLng, brLat] = pixelToLngLat(BIG, { x: BIG.width, y: BIG.height })
    expect(tlLng).toBeCloseTo(0, 6)
    expect(brLng).toBeGreaterThan(tlLng)
    expect(brLat).toBeLessThan(tlLat)
  })
})

describe('缩放与微移步长', () => {
  it('最深处 1 屏幕像素 = 1 原图像素（最大级再放大一级到 0.5）', () => {
    // maxZoom 的约定是「瓦片最大级 + 1」：这一级 1 屏幕像素 ≈ 0.5 原图像素
    expect(imagePerScreen(BIG, 10 + 6 + 1)).toBeCloseTo(0.5, 6)
    expect(imagePerScreen(BIG, 10 + 6)).toBeCloseTo(1, 6)
  })

  it('一步 = 当前缩放的 1 屏幕像素，至少 1 像素；Shift ×10', () => {
    expect(nudgeStep(BIG, 16)).toBe(1)
    expect(nudgeStep(BIG, 16, true)).toBe(10)
    expect(nudgeStep(BIG, 14)).toBe(4)
    expect(nudgeStep(BIG, 14, true)).toBe(40)
    // 放到比原图还深时仍至少走 1 个原图像素（坐标存整数）
    expect(nudgeStep(BIG, 17)).toBe(1)
  })

  it('三档缩放递增且近档贴近最大级', () => {
    const t = zoomTiers(10, 17)
    expect(t.far).toBe(10)
    expect(t.mid).toBeGreaterThan(t.far)
    expect(t.near).toBeGreaterThan(t.mid)
    expect(t.near).toBeLessThanOrEqual(17)
  })

  it('最小/最大缩放：有瓦片按瓦片级，无瓦片留两级余量', () => {
    const tiled = {
      frame: BIG,
      tiles: { url: 'https://x/{z}/{x}/{y}', minZoom: 8, maxZoom: 16 },
    }
    expect(minZoomOf(tiled)).toBe(8)
    expect(maxZoomOf(tiled)).toBe(17)
    const image = { frame: SMALL, imageUrl: 'https://x/a.png' }
    expect(minZoomOf(image)).toBe(8)
    expect(maxZoomOf(image)).toBe(13)
  })
})

describe('空间底图 → 地图底图源', () => {
  it('有瓦片时用瓦片地址（与编辑器一致）', () => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost:4173' } })
    const source = basemapSourceOf(
      spaceOf({
        tiles: {
          versionId: 'v7',
          seq: 2,
          minZoom: 8,
          maxZoom: 16,
          maxLevel: 6,
          zoomOffset: 10,
          tileSize: 512,
          archive: { assetId: 'a', contentType: 'application/vnd.pmtiles', byteSize: 4096 },
        },
      }),
    )
    expect(source?.tiles?.url).toBe('http://localhost:4173/v1/basemaps/v7/tiles/{z}/{x}/{y}')
    expect(source?.tiles?.minZoom).toBe(8)
    expect(source?.frame.maxLevel).toBe(6)
    expect(source?.imageUrl).toBeUndefined()
  })

  it('没有瓦片时回退整张原图，并按长边算金字塔级', () => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost:4173' } })
    const source = basemapSourceOf(spaceOf({}))
    expect(source?.tiles).toBeUndefined()
    expect(source?.imageUrl).toBe('http://localhost:4173/v1/assets/01asset')
    expect(source?.frame.maxLevel).toBe(6)
  })

  it('没有底图返回 null', () => {
    expect(basemapSourceOf(spaceOf({ basemap: null }))).toBeNull()
    expect(basemapSourceOf(undefined)).toBeNull()
  })
})
