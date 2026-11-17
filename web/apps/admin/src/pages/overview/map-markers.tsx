import type { Poi, PoiIconKey } from '@zhijing/contract'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { IconGlyph } from '../space-editor/icon-glyph.tsx'

/**
 * 概览底图上的点位：只画真正的点位（当前空间、未隐藏），用项目统一的图标
 * （内置墨白线性图标 / 项目自定义图标），与空间编辑器同一套图标来源与坐标换算。
 * 设备位、路网节点等编辑用元素不在这里出现——它们不是给游客看的内容。
 *
 * 尺寸按屏幕像素固定（18px 墨色圆角底板 + 12px 图标），不跟着底图原图缩放；
 * 位置按底图像素换算成百分比（与底图显示区域同一比例）。点位挨太近时合并，避免叠成一团。
 */

export const MARKER_SIZE = 18
const GAP = 2

export interface MapPoint {
  id: string
  x: number
  y: number
  iconKey: PoiIconKey
  name: string
}

/**
 * 概览底图该画哪些点：只要这个空间里、没隐藏的点位；图标为空时用第一个分类的图标，都没有再用景点图标。
 * 设备位、路网节点不是点位，不传进来也就不会被画成白块（t3h 根因：旧版把每台有坐标的终端画成一块白色小屏）。
 */
export function overviewPoints(
  pois: readonly Pick<Poi, 'id' | 'spaceId' | 'status' | 'iconKey' | 'pixel' | 'name' | 'typeId'>[],
  spaceId: string,
  typeIcon: ReadonlyMap<string, PoiIconKey | null | undefined> = new Map(),
): MapPoint[] {
  return pois
    .filter((p) => p.spaceId === spaceId && p.status !== 'hidden')
    .map((p) => ({
      id: p.id,
      x: p.pixel.x,
      y: p.pixel.y,
      iconKey: p.iconKey ?? typeIcon.get(p.typeId ?? '') ?? 'ic_poi_scenic',
      name: p.name.zh,
    }))
}

export interface PlacedPoint extends MapPoint {
  left: number
  top: number
}

interface Box {
  l: number
  r: number
  t: number
  b: number
}

const hit = (a: Box, b: Box) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t

/** 纯布局：底图显示尺寸 + 底图坐标 → 每个点位的 CSS 像素位置；挨太近的合并 */
export function layoutPoiMarkers({
  width,
  height,
  spaceWidth,
  spaceHeight,
  pois,
}: {
  width: number
  height: number
  spaceWidth: number
  spaceHeight: number
  pois: readonly MapPoint[]
}): PlacedPoint[] {
  if (width <= 0 || height <= 0 || spaceWidth <= 0 || spaceHeight <= 0) return []
  const sx = width / spaceWidth
  const sy = height / spaceHeight
  const placed: Box[] = []
  const out: PlacedPoint[] = []
  for (const p of pois) {
    const x = p.x * sx
    const y = p.y * sy
    const box: Box = {
      l: x - MARKER_SIZE / 2,
      r: x + MARKER_SIZE / 2,
      t: y - MARKER_SIZE / 2,
      b: y + MARKER_SIZE / 2,
    }
    if (placed.some((b) => hit({ l: b.l - GAP, r: b.r + GAP, t: b.t - GAP, b: b.b + GAP }, box)))
      continue
    placed.push(box)
    out.push({ ...p, left: x, top: y })
  }
  return out
}

export function MapMarkers({
  spaceWidth,
  spaceHeight,
  points,
}: {
  spaceWidth: number
  spaceHeight: number
  points: readonly MapPoint[]
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setBox({ width: el.clientWidth, height: el.clientHeight })
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const markers = useMemo(
    () =>
      layoutPoiMarkers({
        width: box.width,
        height: box.height,
        spaceWidth,
        spaceHeight,
        pois: points,
      }),
    [box, spaceWidth, spaceHeight, points],
  )

  return (
    <div ref={ref} className="zj-map-markers" aria-hidden>
      {markers.map((m) => (
        <span
          key={m.id}
          className="zj-thumb-poi"
          style={{ left: m.left, top: m.top }}
          title={m.name}
        >
          <IconGlyph name={m.iconKey} />
        </span>
      ))}
    </div>
  )
}
