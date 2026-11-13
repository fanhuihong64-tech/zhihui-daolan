/**
 * 后台两张 MapLibre 地图共用的一点点东西（B3-1）：
 * - 空间对象 → 底图源（有切片走栅格瓦片，没切片回退整张原图）；
 * - 底图像素 ↔ 伪经纬度（@zhijing/core 的实现，原样转发，避免两个地图各写一份）；
 * - 三档缩放与「1 屏幕像素等于多少原图像素」。
 *
 * 只放纯函数，不碰 MapLibre 实例，单测直接跑 node。
 */
import type { Space } from '@zhijing/contract'
import {
  BASEMAP_ZOOM_OFFSET,
  type BasemapFrame,
  basemapMaxLevel,
  pixelToPseudo,
  pseudoToPixel,
} from '@zhijing/core'

export type Pixel = { x: number; y: number }

export interface BasemapSource {
  frame: BasemapFrame
  /** 瓦片模板（{z}/{x}/{y}）；没有切片时为空，用整张图片 */
  tiles?: { url: string; minZoom: number; maxZoom: number } | undefined
  imageUrl?: string | undefined
}

/** 空间当前底图 → 地图底图源；没有底图返回 null。与空间页编辑器用法一致。 */
export function basemapSourceOf(space: Space | null | undefined): BasemapSource | null {
  const basemap = space?.basemap
  if (!space || !basemap) return null
  const { width, height } = basemap
  if (space.tiles)
    return {
      frame: {
        width,
        height,
        maxLevel: space.tiles.maxLevel,
        zoomOffset: space.tiles.zoomOffset,
      },
      tiles: {
        url: `${window.location.origin}/v1/basemaps/${space.tiles.versionId}/tiles/{z}/{x}/{y}`,
        minZoom: space.tiles.minZoom,
        maxZoom: space.tiles.maxZoom,
      },
    }
  return {
    frame: { width, height, maxLevel: basemapMaxLevel(width, height) },
    imageUrl: new URL(`/v1/assets/${basemap.assetId}`, window.location.origin).toString(),
  }
}

/** 底图像素 → 伪经纬度 */
export function pixelToLngLat(frame: BasemapFrame, p: Pixel): [number, number] {
  const g = pixelToPseudo(frame, p.x, p.y)
  return [g.lng, g.lat]
}

/** 伪经纬度 → 底图像素 */
export function lngLatToPixel(frame: BasemapFrame, lng: number, lat: number): Pixel {
  return pseudoToPixel(frame, lng, lat)
}

/** 三档缩放（终端体验设计 §5.1）：远 = 整图附近；中 = 金字塔中段；近 = 原图像素附近 */
export function zoomTiers(minZoom: number, maxZoom: number) {
  const mid = minZoom + Math.max(0.75, (maxZoom - minZoom) * 0.5)
  const near = Math.max(mid + 0.5, maxZoom - 0.25)
  return { far: minZoom, mid, near }
}

/** 当前缩放下一个屏幕像素是多少原图像素（编辑器与选位地图同一口径） */
export function imagePerScreen(frame: BasemapFrame, zoom: number) {
  return 2 ** ((frame.zoomOffset ?? BASEMAP_ZOOM_OFFSET) + frame.maxLevel - zoom)
}

/**
 * 方向键 / 微调按钮一步走多少原图像素：按当前缩放的 1 屏幕像素算，至少 1 像素（坐标存整数）；
 * Shift 只是放大 10 倍，不另立口径。
 */
export function nudgeStep(frame: BasemapFrame, zoom: number, shift = false) {
  const one = imagePerScreen(frame, zoom) * (shift ? 10 : 1)
  return Math.max(1, Math.round(one))
}

/** 地图允许的最小缩放：有瓦片时不能低于瓦片最小级（否则一块瓦片都不请求、整屏空白）；无瓦片留两级余量 */
export function minZoomOf(basemap: BasemapSource) {
  const base = basemap.tiles?.minZoom ?? 10
  return basemap.tiles ? base : base - 2
}

/** 地图允许的最大缩放：瓦片最大级 + 1，即最深处 1 屏幕像素 ≤ 1 原图像素 */
export function maxZoomOf(basemap: BasemapSource) {
  const base = basemap.tiles?.maxZoom ?? 10 + basemap.frame.maxLevel
  return base + 1
}
