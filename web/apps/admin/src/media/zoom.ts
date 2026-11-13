/**
 * 全屏查看器（MediaViewer）的缩放、夹取与手势状态机。
 *
 * 坐标口径：scale 是「1 图像素 = 多少 CSS 像素」；x / y 是图片左上角相对查看区左上角的偏移（CSS 像素）。
 * 全部是纯函数，方便单测（缩放中心不变、边界不露白、手势切换）。
 */

export type Size = { width: number; height: number }
export type Point = { x: number; y: number }
export type View = { scale: number; x: number; y: number }

/** 最大放大：原图 4 倍（1 图像素 = 4 CSS 像素） */
export const MAX_SCALE = 4
/** 滚轮每 100 像素的缩放倍率；以指针为中心 */
export const WHEEL_RATE = 1.2
/** 单指滑动的判定距离（CSS 像素） */
export const SWIPE_DISTANCE = 60
/** 滑动方向判定：主轴至少是另一轴的 1.2 倍 */
export const SWIPE_BIAS = 1.2

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/**
 * 适合屏幕：图片完整放进框里；小图不放大（最大 1，即原始像素）。
 * 框或图片尺寸缺失时按 1 处理，避免除零把 scale 变成 Infinity。
 */
export function fitScale(image: Size, box: Size): number {
  if (image.width <= 0 || image.height <= 0 || box.width <= 0 || box.height <= 0) return 1
  return Math.min(box.width / image.width, box.height / image.height, 1)
}

/** 把缩放夹在 [适合屏幕, 原图 4×] 之间 */
export function clampScale(scale: number, fit: number): number {
  return clamp(scale, fit, Math.max(fit, MAX_SCALE))
}

/**
 * 偏移夹取：内容比框大时不露白（x ∈ [框宽 − 内容宽, 0]）；比框小时居中。
 * 这是「边缘回弹」的终点：拖动过程中可以短暂越界，松手时落到这里。
 */
export function clampOffset(view: View, image: Size, box: Size): View {
  const width = image.width * view.scale
  const height = image.height * view.scale
  const x =
    width <= box.width
      ? (box.width - width) / 2
      : clamp(view.x, box.width - width, Math.max(0, box.width - width))
  const y =
    height <= box.height
      ? (box.height - height) / 2
      : clamp(view.y, box.height - height, Math.max(0, box.height - height))
  return { scale: view.scale, x, y }
}

/** 以指针为中心缩放到 nextScale：指针下的那个图像点在屏幕上不动（夹取前） */
export function zoomAt(
  view: View,
  pointer: Point,
  nextScale: number,
  image: Size,
  box: Size,
): View {
  const scale = clampScale(nextScale, fitScale(image, box))
  const ratio = scale / view.scale
  if (!Number.isFinite(ratio) || ratio <= 0) return clampOffset({ ...view, scale }, image, box)
  const x = pointer.x - (pointer.x - view.x) * ratio
  const y = pointer.y - (pointer.y - view.y) * ratio
  return clampOffset({ scale, x, y }, image, box)
}

/** 滚轮一格（deltaY 正 = 向下 = 缩小）；每 100 像素一个倍率，夹在上下限内 */
export function wheelScale(scale: number, deltaY: number, fit: number): number {
  const steps = deltaY / 100
  return clampScale(scale * WHEEL_RATE ** -steps, fit)
}

/** 双指捏合：两指距离的变化倍数乘到起始缩放上 */
export function pinchScale(
  startScale: number,
  startDistance: number,
  distance: number,
  fit: number,
): number {
  if (startDistance <= 0 || !Number.isFinite(distance)) return startScale
  return clampScale(startScale * (distance / startDistance), fit)
}

/** 「＋ / −」按钮：按倍率放大缩小一级 */
export function stepScale(scale: number, direction: 1 | -1, fit: number): number {
  return clampScale(scale * (direction > 0 ? WHEEL_RATE : 1 / WHEEL_RATE), fit)
}

/** 双击：适合屏幕 ↔ 2×（2 倍不超过 4× 上限；小图从 1 开始） */
export function doubleTapScale(scale: number, fit: number): number {
  return Math.abs(scale - fit) < 0.01 ? clampScale(2, fit) : clampScale(fit, fit)
}

/** 滑动手势的意图：右滑上一张、左滑下一张、下拉关闭；不到阈值返回 null */
export function swipeIntent(
  dx: number,
  dy: number,
  threshold = SWIPE_DISTANCE,
): 'prev' | 'next' | 'close' | null {
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (ay >= threshold && ay >= ax * SWIPE_BIAS) return dy > 0 ? 'close' : null
  if (ax >= threshold && ax >= ay * SWIPE_BIAS) return dx > 0 ? 'prev' : 'next'
  return null
}

/**
 * 是否需要换成原图：屏幕上 1 个物理像素已经不到 1 个图像像素时（放大到 1:1 附近），
 * 960 档缩略图会糊；缩略图本身已经不小于原图就不换。
 */
export function needOriginal(input: {
  scale: number
  pixelRatio: number
  thumbWidth: number
  imageWidth: number
}): boolean {
  const { scale, pixelRatio, thumbWidth, imageWidth } = input
  if (imageWidth <= 0 || thumbWidth <= 0) return false
  return thumbWidth < imageWidth && scale * pixelRatio >= 1
}

/** 解码窗口：当前与前后各 1 张（最多 3 张），防止快速翻页时整组原图都留在内存里 */
export function preloadWindow(index: number, count: number, radius = 1): number[] {
  if (count <= 0) return []
  const start = Math.max(0, index - radius)
  const end = Math.min(count - 1, index + radius)
  const out: number[] = []
  for (let i = start; i <= end; i += 1) out.push(i)
  return out
}

// ───────────────────────── 手势状态机 ─────────────────────────

export type PointerSample = Point & { id: number }

export type GestureState =
  | { mode: 'idle' }
  | {
      mode: 'pan'
      pointer: PointerSample
      /** 手指落下的位置（判断滑动方向用） */
      start: Point
      origin: Point
      view: View
      moved: boolean
    }
  | {
      mode: 'pinch'
      a: PointerSample
      b: PointerSample
      startDistance: number
      startScale: number
      startView: View
      startMid: Point
      moved: boolean
    }

export type GestureResult = { state: GestureState; view?: View }

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

/** 手指落下：第一根进入拖动，第二根进入捏合 */
export function gestureDown(
  state: GestureState,
  pointer: PointerSample,
  view: View,
  fit: number,
): GestureResult {
  if (state.mode === 'pan') {
    if (state.pointer.id === pointer.id) return { state }
    const mid = midpoint(state.pointer, pointer)
    return {
      state: {
        mode: 'pinch',
        a: state.pointer,
        b: pointer,
        startDistance: distance(state.pointer, pointer),
        startScale: view.scale,
        startView: view,
        startMid: mid,
        moved: view.scale > fit + 0.0001,
      },
    }
  }
  if (state.mode === 'pinch') return { state }
  return {
    state: {
      mode: 'pan',
      pointer,
      start: { x: pointer.x, y: pointer.y },
      origin: { x: view.x, y: view.y },
      view,
      moved: false,
    },
  }
}

/** 手指移动：拖动跟手并夹取；捏合按两指距离缩放并围绕两指中点 */
export function gestureMove(
  state: GestureState,
  pointer: PointerSample,
  image: Size,
  box: Size,
): GestureResult {
  if (state.mode === 'pan' && state.pointer.id === pointer.id) {
    const dx = pointer.x - state.pointer.x
    const dy = pointer.y - state.pointer.y
    return {
      state: { ...state, pointer, moved: state.moved || Math.hypot(dx, dy) > 2 },
      view: clampOffset(
        { scale: state.view.scale, x: state.origin.x + dx, y: state.origin.y + dy },
        image,
        box,
      ),
    }
  }
  if (state.mode === 'pinch') {
    const a = state.a.id === pointer.id ? pointer : state.a
    const b = state.b.id === pointer.id ? pointer : state.b
    const scale = pinchScale(
      state.startScale,
      state.startDistance,
      distance(a, b),
      fitScale(image, box),
    )
    const moved = state.moved || Math.hypot(a.x - state.startMid.x, b.y - state.startMid.y) > 2
    return {
      state: { ...state, a, b, moved },
      view: zoomAt(state.startView, state.startMid, scale, image, box),
    }
  }
  return { state }
}

/**
 * 手指抬起：捏合剩一根时以剩下那根重新起一次拖动（避免跳一下）；
 * 单指在适合屏幕时收尾，交给调用方判断是切换还是关闭。
 */
export function gestureUp(
  state: GestureState,
  pointerId: number,
  view: View,
): GestureResult & { swipe: { dx: number; dy: number; atFit: boolean } | null } {
  if (state.mode === 'pan' && state.pointer.id === pointerId) {
    return {
      state: { mode: 'idle' },
      swipe: {
        dx: state.pointer.x - state.start.x,
        dy: state.pointer.y - state.start.y,
        atFit: false,
      },
    }
  }
  if (state.mode === 'pinch') {
    if (state.a.id !== pointerId && state.b.id !== pointerId) return { state, swipe: null }
    const rest = state.a.id === pointerId ? state.b : state.a
    return {
      state: {
        mode: 'pan',
        pointer: rest,
        start: { x: rest.x, y: rest.y },
        origin: { x: view.x, y: view.y },
        view,
        moved: true,
      },
      swipe: null,
    }
  }
  return { state, swipe: null }
}
