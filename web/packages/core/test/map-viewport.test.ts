import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  cameraTargetBounds,
  DEFAULT_VIEWPORT_OPTIONS,
  defaultViewport,
  easeInOutCubic,
  edgeColor,
  interpolateViewport,
  NO_INSETS,
  nearViewport,
  recenterSecondsOf,
  scaleRange,
  settleCenter,
  type ViewportInput,
} from '../src/index.js'

/**
 * 对拍向量：test/vectors/map-viewport-v1.json，与 android/core/src/test/resources/map-viewport-v1.json 同一份字节。
 * 改算法后用 UPDATE_VECTORS=1 pnpm --filter @zhijing/core test 重新生成，再复制到安卓那边。
 */
const here = dirname(fileURLToPath(import.meta.url))
const VECTORS = join(here, 'vectors', 'map-viewport-v1.json')

// 底图尺寸取韶山底图 3840×2160；屏幕取 1080×1920 竖屏、1920×1080 横屏
const SS = { basemapWidth: 3840, basemapHeight: 2160 }
const PORTRAIT = { viewWidth: 1080, viewHeight: 1920 }
const LANDSCAPE = { viewWidth: 1920, viewHeight: 1080 }

function input(patch: Partial<ViewportInput>): ViewportInput {
  return {
    ...SS,
    ...PORTRAIT,
    here: null,
    nearby: [],
    metersPerPixel: null,
    viewShortSideMm: null,
    fit: [],
    anchorX: 0.5,
    anchorY: 0.5,
    insets: NO_INSETS,
    ...patch,
  }
}

const near = (x: number, y: number) =>
  [
    [120, 80],
    [-160, 60],
    [90, -140],
    [-60, -90],
  ].map(([dx, dy]) => ({ x: x + (dx as number), y: y + (dy as number) }))

const CASES: Record<string, ViewportInput> = {
  centerPortrait: input({ here: { x: 1920, y: 1080 }, nearby: near(1920, 1080) }),
  centerLandscape: input({ ...LANDSCAPE, here: { x: 1920, y: 1080 }, nearby: near(1920, 1080) }),
  centerMeters: input({
    here: { x: 1920, y: 1080 },
    nearby: near(1920, 1080),
    metersPerPixel: 0.35,
    viewShortSideMm: 400,
  }),
  metersBigScreen: input({
    here: { x: 1920, y: 1080 },
    metersPerPixel: 0.35,
    viewShortSideMm: 700,
  }),
  cornerTopLeft: input({ here: { x: 30, y: 40 }, nearby: near(200, 200) }),
  cornerTopRight: input({ here: { x: 3800, y: 30 }, nearby: near(3600, 200) }),
  cornerBottomLeft: input({ here: { x: 20, y: 2140 }, nearby: near(200, 1950) }),
  cornerBottomRight: input({ ...LANDSCAPE, here: { x: 3830, y: 2150 }, nearby: near(3600, 1950) }),
  nearEdgeNoConflict: input({ ...LANDSCAPE, here: { x: 400, y: 1080 }, nearby: near(400, 1080) }),
  smallBasemapPortrait: input({
    basemapWidth: 800,
    basemapHeight: 600,
    here: { x: 400, y: 300 },
    nearby: near(400, 300),
  }),
  smallBasemapLandscape: input({
    basemapWidth: 800,
    basemapHeight: 600,
    ...LANDSCAPE,
    here: { x: 100, y: 500 },
  }),
  ultraWidePortrait: input({ basemapWidth: 12000, basemapHeight: 900, here: { x: 11900, y: 450 } }),
  ultraWideLandscape: input({
    basemapWidth: 12000,
    basemapHeight: 900,
    ...LANDSCAPE,
    here: { x: 6000, y: 100 },
    nearby: near(6000, 300),
  }),
  anchorUpperThird: input({ here: { x: 1920, y: 1080 }, nearby: near(1920, 1080), anchorY: 1 / 3 }),
  insetsConflict: input({
    ...LANDSCAPE,
    here: { x: 3835, y: 1080 },
    insets: { top: 120, right: 260, bottom: 0, left: 0 },
  }),
  fitRoute: input({
    here: { x: 1920, y: 1080 },
    fit: [
      { x: 1920, y: 1080 },
      { x: 2400, y: 900 },
      { x: 2900, y: 1300 },
    ],
  }),
  fitTinyLandscape: input({
    ...LANDSCAPE,
    here: { x: 1000, y: 1000 },
    fit: [{ x: 1010, y: 1005 }],
  }),
  overviewNoHere: input({ ...LANDSCAPE }),
  hereNoNeighbours: input({ here: { x: 1500, y: 700 } }),
}

/** 合成的边缘色测试图（RGBA 字节）：外圈两种颜色，内部第三种 */
function testImage(w: number, h: number) {
  const px = new Array<number>(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const edge = x < 4 || y < 4 || x >= w - 4 || y >= h - 4
      const c = !edge ? [10, 10, 10, 255] : x < w / 4 ? [200, 190, 160, 255] : [236, 228, 210, 255]
      px[i] = (c[0] as number) + ((x + y) % 3)
      px[i + 1] = c[1] as number
      px[i + 2] = c[2] as number
      px[i + 3] = y === 0 ? 0 : (c[3] as number)
    }
  }
  return px
}

const EDGE_CASES = {
  mixed: { width: 24, height: 16, rgba: testImage(24, 16) },
  transparent: { width: 4, height: 4, rgba: new Array<number>(64).fill(0) },
}

const RECENTER_RAW: (number | null)[] = [null, 0, 3, 5, 15, 30, 600, 601, -1, 12.5]

function compute() {
  const viewports = Object.fromEntries(
    Object.entries(CASES).map(([k, v]) => [k, { input: v, output: defaultViewport(v) }]),
  )
  const edges = Object.fromEntries(
    Object.entries(EDGE_CASES).map(([k, v]) => [
      k,
      { ...v, output: edgeColor(v.rgba, v.width, v.height) },
    ]),
  )
  const settle = {
    input: { bw: 3840, bh: 2160, vw: 1080, vh: 1920, scale: 0.6, cx: -200, cy: 5000 },
    output: settleCenter(3840, 2160, 1080, 1920, 0.6, -200, 5000),
  }
  const bounds = {
    input: { bw: 800, bh: 2160, vw: 1920, vh: 1080, scale: 1.2 },
    output: cameraTargetBounds(800, 2160, 1920, 1080, 1.2),
  }
  const recenter = RECENTER_RAW.map((raw) => ({ raw, seconds: recenterSecondsOf(raw) }))
  return { format: 'zhijing.map-viewport', version: 1, viewports, edges, settle, bounds, recenter }
}

describe('map viewport', () => {
  it('matches the shared vectors (Kotlin MapViewportTest reads the same file)', () => {
    const data = compute()
    const text = `${JSON.stringify(data, null, 2)}\n`
    if (process.env.UPDATE_VECTORS) writeFileSync(VECTORS, text)
    expect(JSON.parse(readFileSync(VECTORS, 'utf8'))).toEqual(JSON.parse(text))
  })

  it('never zooms out past filling the screen, nor past max sharpness', () => {
    for (const v of Object.values(CASES)) {
      const r = defaultViewport(v)
      expect(r.scale).toBeGreaterThanOrEqual(r.minScale - 1e-9)
      expect(r.scale).toBeLessThanOrEqual(r.maxScale + 1e-9)
    }
  })

  it('centres you-are-here when there is room', () => {
    const r = defaultViewport(CASES.centerPortrait as ViewportInput)
    expect(r.reason).toBe('here')
    expect(r.hereOnScreen?.x).toBeCloseTo(540, 6)
    expect(r.hereOnScreen?.y).toBeCloseTo(960, 6)
    expect(r.bleed).toEqual(NO_INSETS)
  })

  it('pushes the camera inward near an edge and keeps you-are-here inside the safe margin', () => {
    const r = defaultViewport(CASES.nearEdgeNoConflict as ViewportInput)
    const margin = 1080 * DEFAULT_VIEWPORT_OPTIONS.safeMarginRatio
    expect(r.bleed).toEqual(NO_INSETS)
    expect(r.conflict).toBe(false)
    expect(r.hereOnScreen?.x).toBeGreaterThanOrEqual(margin - 1e-6)
    expect(r.hereOnScreen?.x).toBeLessThan(960)
  })

  it('in the corners prefers visibility: small bleed, you-are-here exactly at the safe margin', () => {
    for (const k of ['cornerTopLeft', 'cornerTopRight', 'cornerBottomLeft', 'cornerBottomRight']) {
      const v = CASES[k] as ViewportInput
      const r = defaultViewport(v)
      const margin = Math.min(v.viewWidth, v.viewHeight) * DEFAULT_VIEWPORT_OPTIONS.safeMarginRatio
      const p = r.hereOnScreen as { x: number; y: number }
      expect(r.conflict).toBe(true)
      expect(p.x).toBeGreaterThanOrEqual(margin - 1e-6)
      expect(p.x).toBeLessThanOrEqual(v.viewWidth - margin + 1e-6)
      expect(p.y).toBeGreaterThanOrEqual(margin - 1e-6)
      expect(p.y).toBeLessThanOrEqual(v.viewHeight - margin + 1e-6)
      const totalBleed = r.bleed.top + r.bleed.right + r.bleed.bottom + r.bleed.left
      expect(totalBleed).toBeGreaterThan(0)
      expect(totalBleed).toBeLessThanOrEqual(2 * margin)
    }
  })

  it('UI insets count: you-are-here is pulled out from under the buttons even at the widest zoom', () => {
    const r = defaultViewport(CASES.insetsConflict as ViewportInput)
    expect(r.conflict).toBe(true)
    expect(r.hereOnScreen?.x).toBeCloseTo(1920 - 260 - 1080 * 0.12, 6)
    expect(r.bleed.right).toBeGreaterThan(0)
  })

  it('a basemap smaller than the screen is centred with even letterbox, capped at max sharpness', () => {
    const r = defaultViewport(CASES.smallBasemapPortrait as ViewportInput)
    expect(r.scale).toBe(2)
    expect(r.cx).toBe(400)
    expect(r.cy).toBe(300)
    expect(r.bleed.left).toBeCloseTo(r.bleed.right, 9)
    expect(r.bleed.top).toBeCloseTo(r.bleed.bottom, 9)
    expect(r.bleed.top).toBeCloseTo((1920 - 1200) / 2, 9)
  })

  it('an ultra-wide basemap fills the short direction and clamps along the long one', () => {
    const r = defaultViewport(CASES.ultraWidePortrait as ViewportInput)
    const { min } = scaleRange(12000, 900, 1080, 1920)
    expect(min).toBe(2)
    expect(r.bleed.top + r.bleed.bottom).toBeCloseTo(1920 - 1800, 6)
    expect(r.hereOnScreen?.x).toBeLessThanOrEqual(1080 - 1080 * 0.12 + 1e-6)
  })

  it('landscape and portrait use the same rules', () => {
    const p = defaultViewport(CASES.centerPortrait as ViewportInput)
    const l = defaultViewport(CASES.centerLandscape as ViewportInput)
    expect(l.hereOnScreen?.x).toBeCloseTo(960, 6)
    expect(l.hereOnScreen?.y).toBeCloseTo(540, 6)
    expect(p.minScale).toBeCloseTo(1920 / 2160, 9)
    expect(l.minScale).toBeCloseTo(0.5, 9)
  })

  it('fit mode keeps the whole route on screen', () => {
    const v = CASES.fitRoute as ViewportInput
    const r = defaultViewport(v)
    expect(r.reason).toBe('fit')
    for (const p of v.fit) {
      const sx = (p.x - r.cx) * r.scale + v.viewWidth / 2
      const sy = (p.y - r.cy) * r.scale + v.viewHeight / 2
      expect(sx).toBeGreaterThan(0)
      expect(sx).toBeLessThan(v.viewWidth)
      expect(sy).toBeGreaterThan(0)
      expect(sy).toBeLessThan(v.viewHeight)
    }
  })

  it('settle, bounds, easing and helpers', () => {
    expect(settleCenter(3840, 2160, 1080, 1920, 0.6, -200, 5000)).toEqual({ cx: 900, cy: 1080 })
    const b = cameraTargetBounds(800, 2160, 1920, 1080, 1.2)
    expect(b.minX).toBeLessThan(400)
    expect(b.maxX).toBeGreaterThan(400)
    expect(easeInOutCubic(0)).toBe(0)
    expect(easeInOutCubic(1)).toBe(1)
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 9)
    const mid = interpolateViewport({ cx: 0, cy: 0, scale: 1 }, { cx: 10, cy: 20, scale: 4 }, 0.5)
    expect(mid).toEqual({ cx: 5, cy: 10, scale: 2 })
    expect(nearViewport({ cx: 100.5, cy: 100, scale: 1 }, { cx: 100, cy: 100, scale: 1.005 })).toBe(
      true,
    )
    expect(recenterSecondsOf(undefined)).toBe(15)
    expect(recenterSecondsOf(0)).toBe(0)
    expect(recenterSecondsOf(3)).toBe(15)
  })
})
