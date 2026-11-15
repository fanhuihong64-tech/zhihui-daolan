import type { Device, Poi } from '@zhijing/contract'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'

/**
 * 概览底图上的两类记号：点位是 Logo 的「终点圆点 + 细环」，终端是一块带站脚的小屏幕。
 * 尺寸按屏幕像素固定（12px / 14×11px），不跟着底图原图缩放，三档都看得见；
 * 位置按底图像素换算成百分比，数量多时按最小间距把挨太近的点位合并、把终端往上抬开。
 */

export const POI_SIZE = 12
export const TERMINAL_WIDTH = 14
export const TERMINAL_HEIGHT = 11
export const TERMINAL_STAND = 4
/** 终端记号整体离开坐标点的距离：站脚落在字上方，不压底图印刷地名 */
export const TERMINAL_LIFT = 10
const GAP = 2

export interface MapPoint {
  id: string
  x: number
  y: number
}

export interface MapMarker extends MapPoint {
  kind: 'poi' | 'terminal'
  /** 终端站脚离坐标点的距离；碰撞时逐级抬高 */
  lift: number
}

interface Box {
  l: number
  r: number
  t: number
  b: number
}

const hit = (a: Box, b: Box) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t
const expand = (a: Box, by: number): Box => ({
  l: a.l - by,
  r: a.r + by,
  t: a.t - by,
  b: a.b + by,
})

/** 纯布局：输入显示尺寸与底图坐标，输出每个记号的 CSS 像素位置。 */
export function layoutMapMarkers({
  width,
  height,
  spaceWidth,
  spaceHeight,
  pois,
  terminals,
}: {
  /** 底图显示尺寸（CSS px） */
  width: number
  height: number
  /** 底图原始尺寸（像素坐标的坐标系） */
  spaceWidth: number
  spaceHeight: number
  pois: readonly MapPoint[]
  terminals: readonly MapPoint[]
}): MapMarker[] {
  if (width <= 0 || height <= 0 || spaceWidth <= 0 || spaceHeight <= 0) return []
  const sx = width / spaceWidth
  const sy = height / spaceHeight
  const out: MapMarker[] = []
  const poiBoxes: Box[] = []

  for (const p of pois) {
    const x = p.x * sx
    const y = p.y * sy
    const b: Box = {
      l: x - POI_SIZE / 2,
      r: x + POI_SIZE / 2,
      t: y - POI_SIZE / 2,
      b: y + POI_SIZE / 2,
    }
    // 两个点位挨得太近就合并成一个，不再叠成一团
    if (poiBoxes.some((placed) => hit(expand(placed, GAP), b))) continue
    poiBoxes.push(b)
    out.push({ kind: 'poi', id: p.id, x, y, lift: 0 })
  }

  const screenBoxes: Box[] = []
  for (const t of terminals) {
    const x = t.x * sx
    const y = t.y * sy
    let lift = TERMINAL_LIFT
    const screen = (): Box => ({
      l: x - TERMINAL_WIDTH / 2,
      r: x + TERMINAL_WIDTH / 2,
      t: y - lift - TERMINAL_STAND - TERMINAL_HEIGHT,
      b: y - lift - TERMINAL_STAND,
    })
    // 和已放好的终端屏幕、点位留出 2px；挤在一起就把这块屏幕再抬高一点
    for (let guard = 0; guard < 4; guard++) {
      const b = expand(screen(), GAP)
      if (!screenBoxes.some((placed) => hit(placed, b)) && !poiBoxes.some((p) => hit(p, b))) break
      lift += TERMINAL_STAND + GAP
    }
    screenBoxes.push(screen())
    out.push({ kind: 'terminal', id: t.id, x, y, lift })
  }
  return out
}

export function MapMarkers({
  spaceWidth,
  spaceHeight,
  pois,
  devices,
}: {
  spaceWidth: number
  spaceHeight: number
  pois: readonly Poi[]
  devices: readonly Device[]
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

  const markers = useMemo(() => {
    const points = pois.map((p) => ({ id: p.id, x: p.pixel.x, y: p.pixel.y }))
    const terminals = devices.flatMap((d) =>
      d.position ? [{ id: d.id, x: d.position.pixel.x, y: d.position.pixel.y }] : [],
    )
    return layoutMapMarkers({
      width: box.width,
      height: box.height,
      spaceWidth,
      spaceHeight,
      pois: points,
      terminals,
    })
  }, [box, spaceWidth, spaceHeight, pois, devices])

  return (
    <div ref={ref} className="zj-map-markers" aria-hidden>
      {markers.map((m) =>
        m.kind === 'poi' ? (
          <span key={`poi-${m.id}`} className="zj-map-marker-poi" style={{ left: m.x, top: m.y }} />
        ) : (
          <span
            key={`terminal-${m.id}`}
            className="zj-map-marker-terminal"
            style={{ left: m.x, top: m.y - m.lift }}
          >
            <span className="zj-map-marker-terminal__screen" />
          </span>
        ),
      )}
    </div>
  )
}
