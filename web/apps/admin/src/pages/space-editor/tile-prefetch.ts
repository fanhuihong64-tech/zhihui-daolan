/**
 * 底图瓦片预取（第七件 13 前端侧）：视口在当前瓦片级外扩一圈、下一级只覆盖视口，
 * 把这些瓦片地址先用普通请求热好浏览器缓存——之后 MapLibre 取同一地址直接命中缓存，
 * 缩放时不出现空白瓦片。坐标换算与 @zhijing/core 的底图坐标系一致（伪经纬度 XYZ 网格）。
 */
import {
  BASEMAP_TILE_SIZE,
  BASEMAP_ZOOM_OFFSET,
  type BasemapFrame,
  basemapLevelSize,
  basemapTileZxy,
} from '@zhijing/core'

export interface PixelRect {
  x0: number
  y0: number
  x1: number
  y1: number
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** 某一级别里覆盖 rect（原图坐标）的瓦片地址；ring = 向外多取几圈（按该级瓦片计） */
function levelUrls(
  template: string,
  frame: BasemapFrame,
  level: number,
  rect: PixelRect,
  ring: number,
  out: string[],
  max: number,
): void {
  const offset = frame.zoomOffset ?? BASEMAP_ZOOM_OFFSET
  const { columns, rows } = basemapLevelSize(frame.width, frame.height, level, frame.maxLevel)
  const scale = 2 ** (level - frame.maxLevel)
  const tx0 = clamp(Math.floor((rect.x0 * scale) / BASEMAP_TILE_SIZE) - ring, 0, columns - 1)
  const tx1 = clamp(Math.floor((rect.x1 * scale) / BASEMAP_TILE_SIZE) + ring, 0, columns - 1)
  const ty0 = clamp(Math.floor((rect.y0 * scale) / BASEMAP_TILE_SIZE) - ring, 0, rows - 1)
  const ty1 = clamp(Math.floor((rect.y1 * scale) / BASEMAP_TILE_SIZE) + ring, 0, rows - 1)
  for (let ty = ty0; ty <= ty1 && out.length < max; ty += 1) {
    for (let tx = tx0; tx <= tx1 && out.length < max; tx += 1) {
      const { z, x, y } = basemapTileZxy(level, tx, ty, offset)
      out.push(
        template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)),
      )
    }
  }
}

/**
 * 要预取的瓦片：当前显示级（地图缩放取整对应的底图级别）外扩一圈 + 下一级覆盖视口，
 * 总数封顶 max（先当前级、后下一级，截断时优先保当前级）。
 */
export function tileUrlsAround(
  template: string,
  frame: BasemapFrame,
  view: PixelRect,
  mapZoom: number,
  max = 48,
): string[] {
  const offset = frame.zoomOffset ?? BASEMAP_ZOOM_OFFSET
  const level = clamp(Math.round(mapZoom) - offset, 0, frame.maxLevel)
  const out: string[] = []
  levelUrls(template, frame, level, view, 1, out, max)
  if (level < frame.maxLevel) levelUrls(template, frame, level + 1, view, 0, out, max)
  return out
}
