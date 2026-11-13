import type { Pixel } from './map-shared.ts'

/**
 * 设备位移动的纯逻辑（B3-2）：命中判定、整体平移、绕中心旋转、左对齐 / 水平等距。
 * 不碰 MapLibre 与 React，单测直接跑 node。
 */

/** 屏幕像素：设备位命中方框半径（44×44） */
export const SLOT_HIT = 22
/** 屏幕像素：按下后移动超过这个距离才算拖动 */
export const SLOT_MOVE_MIN = 4
/** 毫秒：平板触屏长按多久进入拖动 */
export const SLOT_LONG_PRESS = 300
/** 屏幕像素：长按计时期间手指移动超过这个距离就当平移地图 */
export const SLOT_LONG_PRESS_CANCEL = 8

export interface SlotMove {
  id: string
  /** 原位置（未标位置的设备位为 null） */
  from: Pixel | null
  to: Pixel
  /** 是否同时改朝向（批量旋转时勾选） */
  heading?: { from: number | null; to: number | null }
}

/** 一台要挪的设备位（屏幕或原图坐标都行，只要同一坐标系） */
export interface SlotPoint {
  id: string
  pixel: Pixel
  heading?: number | null
}

export interface SlotCandidate {
  id: string
  /** 已投影到屏幕的坐标 */
  x: number
  y: number
  name: string
}

/**
 * 设备位命中：屏幕方框（半径 hit，默认 22 → 44×44）内取最近的一台。
 * 用「矩形粗查 + 中心方框距离」而不是按精灵外框算，30 屏幕像素外不会误抓。
 */
export function pickSlotAt(
  candidates: readonly SlotCandidate[],
  point: Pixel,
  hit = SLOT_HIT,
): { item: SlotCandidate; distance: number } | null {
  let best: { item: SlotCandidate; distance: number } | null = null
  for (const item of candidates) {
    const distance = Math.max(Math.abs(item.x - point.x), Math.abs(item.y - point.y))
    if (distance > hit) continue
    if (!best || distance < best.distance) best = { item, distance }
  }
  return best
}

/** 整体平移：保持相对位置，坐标取整一次 */
export function translateMoves(picked: readonly SlotPoint[], dx: number, dy: number): SlotMove[] {
  return picked.map((p) => ({
    id: p.id,
    from: { ...p.pixel },
    to: { x: Math.round(p.pixel.x + dx), y: Math.round(p.pixel.y + dy) },
  }))
}

/**
 * 绕选中中心旋转（度，顺时针为正）。
 * rotateHeading 为真时同时转朝向（朝向角同样按顺时针累加、归一到 0–360；未设朝向的保持 null）。
 */
export function rotateMoves(
  picked: readonly SlotPoint[],
  degrees: number,
  rotateHeading: boolean,
): SlotMove[] {
  if (!picked.length) return []
  const cx = picked.reduce((sum, p) => sum + p.pixel.x, 0) / picked.length
  const cy = picked.reduce((sum, p) => sum + p.pixel.y, 0) / picked.length
  const rad = (degrees * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return picked.map((p) => {
    const dx = p.pixel.x - cx
    const dy = p.pixel.y - cy
    const heading =
      rotateHeading && p.heading !== null && p.heading !== undefined
        ? { from: p.heading, to: (((p.heading + degrees) % 360) + 360) % 360 }
        : undefined
    return {
      id: p.id,
      from: { ...p.pixel },
      to: {
        x: Math.round(cx + dx * cos - dy * sin),
        y: Math.round(cy + dx * sin + dy * cos),
      },
      ...(heading ? { heading } : {}),
    }
  })
}

/**
 * 多台对齐：left = x 取最小；gap = 首尾不动、中间按 x 等距（少于 3 台时等于不动）。
 * y 一律不动。
 */
export function alignMoves(
  picked: readonly SlotPoint[],
  kind: 'left' | 'gap',
): SlotMove[] {
  if (picked.length < 2) return []
  const sorted = [...picked].sort((a, b) => a.pixel.x - b.pixel.x)
  if (kind === 'left') {
    const left = Math.min(...sorted.map((p) => p.pixel.x))
    return sorted.map((p) => ({
      id: p.id,
      from: { ...p.pixel },
      to: { x: Math.round(left), y: Math.round(p.pixel.y) },
    }))
  }
  const first = sorted[0]?.pixel.x ?? 0
  const last = sorted[sorted.length - 1]?.pixel.x ?? 0
  const step = (last - first) / (sorted.length - 1)
  return sorted.map((p, i) => ({
    id: p.id,
    from: { ...p.pixel },
    to: { x: Math.round(first + step * i), y: Math.round(p.pixel.y) },
  }))
}
