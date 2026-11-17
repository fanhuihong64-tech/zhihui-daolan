/**
 * 把地图上的一次松手 / 点按换算成底图像素（纯函数，单测直接跑）。
 *
 * MapLibre 的墨卡托世界在 zoom 下的边长是 512 × 2^zoom（CSS 像素）；
 * 屏幕点相对容器中心偏移后就是世界坐标，再反算经纬度，最后用底图自己的
 * 像素 ↔ 伪经纬度公式落回原图像素（与 editor-map.tsx 同一套换算）。
 */
import type { BasemapFrame } from '@zhijing/core'
import { pixelToPseudo, pseudoToPixel } from '@zhijing/core'

export interface MapCamera {
  lng: number
  lat: number
  zoom: number
}

export interface ScreenBox {
  width: number
  height: number
}

const TILE = 512

export function screenToPixel(
  point: { x: number; y: number },
  box: ScreenBox,
  camera: MapCamera,
  frame: BasemapFrame,
): { x: number; y: number } | null {
  if (box.width <= 0 || box.height <= 0) return null
  const world = TILE * 2 ** camera.zoom
  const latRad = (camera.lat * Math.PI) / 180
  const centerX = ((camera.lng + 180) / 360) * world
  const centerY = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * world
  const worldX = centerX + point.x - box.width / 2
  const worldY = centerY + point.y - box.height / 2
  const lng = (worldX / world) * 360 - 180
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * worldY) / world))) * 180) / Math.PI
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null
  const pixel = pseudoToPixel(frame, lng, lat)
  if (
    pixel.x < 0 ||
    pixel.y < 0 ||
    pixel.x > frame.width ||
    pixel.y > frame.height ||
    !Number.isFinite(pixel.x) ||
    !Number.isFinite(pixel.y)
  )
    return null
  return { x: Math.round(pixel.x), y: Math.round(pixel.y) }
}

/** 测试与截图脚本用：底图像素 → 地图容器里的屏幕坐标（取当前镜头） */
export function pixelToScreen(
  pixel: { x: number; y: number },
  box: ScreenBox,
  camera: MapCamera,
  frame: BasemapFrame,
): { x: number; y: number } {
  const world = TILE * 2 ** camera.zoom
  const pseudo = pixelToPseudo(frame, pixel.x, pixel.y)
  const worldX = ((pseudo.lng + 180) / 360) * world
  const latRad = (pseudo.lat * Math.PI) / 180
  const worldY = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * world
  return {
    x: worldX - ((camera.lng + 180) / 360) * world + box.width / 2,
    y:
      worldY -
      ((1 -
        Math.log(
          Math.tan((camera.lat * Math.PI) / 180) + 1 / Math.cos((camera.lat * Math.PI) / 180),
        ) /
          Math.PI) /
        2) *
        world +
      box.height / 2,
  }
}
