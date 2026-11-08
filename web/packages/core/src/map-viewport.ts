/**
 * 地图默认视角与自动回中（终端体验设计 §5.3「地图默认视角与自动回中」）。
 *
 * 纯函数，安卓终端（android/core …/map/MapViewport.kt，逐行照抄）与网页预览共用同一算法，
 * 用测试向量 test/vectors/map-viewport-v1.json 对拍（两边结果差 ≤ 1e-6）。
 *
 * 坐标约定：底图像素（原点左上，x 右 y 下）；屏幕像素（视口左上为 0）。
 * 相机 = 中心 (cx, cy)（底图像素）+ scale（每底图像素占多少屏幕像素）：
 *   屏幕 x = (底图 x − cx)·scale + 视口宽 / 2
 */

export interface ViewPoint {
  x: number
  y: number
}

/** 屏幕上被界面挡住的四边（屏幕像素）：顶栏、底部按钮等 */
export interface ViewInsets {
  top: number
  right: number
  bottom: number
  left: number
}

export const NO_INSETS: ViewInsets = { top: 0, right: 0, bottom: 0, left: 0 }

export interface ViewportOptions {
  /** 最大清晰缩放：每底图像素最多占几个屏幕像素（再大就糊），默认 2 */
  maxScale: number
  /** 「您在这里」周边想看清的半径（米），有比例尺时用，默认 150 */
  surroundMeters: number
  /** 至少看得到最近几个点位，默认 4 */
  nearestCount: number
  /** 「您在这里」离屏幕边的安全边距 = 屏幕短边 × 它，默认 0.12 */
  safeMarginRatio: number
  /** 手动拖动最多能拖出底图边多远 = 视口 × 它（松手回弹），默认 0.15 */
  overscrollRatio: number
}

export const DEFAULT_VIEWPORT_OPTIONS: ViewportOptions = {
  maxScale: 2,
  surroundMeters: 150,
  nearestCount: 4,
  safeMarginRatio: 0.12,
  overscrollRatio: 0.15,
}

/** 自动回中的默认等待秒数与动画时长 */
export const DEFAULT_RECENTER_SECONDS = 15
export const RECENTER_ANIMATION_MS = 600

export interface ViewportInput {
  basemapWidth: number
  basemapHeight: number
  viewWidth: number
  viewHeight: number
  /** 「您在这里」（底图像素）；未设定为 null */
  here: ViewPoint | null
  /** 离「您在这里」由近到远的点位（只取前 nearestCount 个） */
  nearby: ViewPoint[]
  /** 底图比例尺（米 / 底图像素）；没配准为 null */
  metersPerPixel: number | null
  /** 屏幕短边的物理长度（毫米）；不知道为 null */
  viewShortSideMm: number | null
  /** 要整段放进视野的点（看点位详情、走「到这去」时的路线）；为空走「您在这里」视角 */
  fit: ViewPoint[]
  /** 「您在这里」放在屏幕的哪儿（视口比例），默认正中 (0.5, 0.5) */
  anchorX: number
  anchorY: number
  insets: ViewInsets
}

export type ViewportReason = 'here' | 'fit' | 'overview'

export interface ViewportResult {
  cx: number
  cy: number
  scale: number
  /** 这台屏、这张底图允许的缩放范围（相机 minZoom / maxZoom） */
  minScale: number
  maxScale: number
  /** 露出底图外的宽度（屏幕像素），用底图边缘色填 */
  bleed: ViewInsets
  /** 「您在这里」在屏幕上的位置；没有为 null */
  hereOnScreen: ViewPoint | null
  /** 安全边距与不露边冲突时为 true（优先保证「您在这里」可见，露出了一点边） */
  conflict: boolean
  reason: ViewportReason
}

const MIN_FIT_SPAN = 40
/** 物理尺寸参考：约 32 寸竖屏的短边 400 mm；屏越大看得越远（×0.6 … ×1.6） */
const REFERENCE_SHORT_MM = 400

function clamp(v: number, lo: number, hi: number) {
  return Math.min(Math.max(v, lo), hi)
}

/** 整张底图恰好填满屏幕的缩放（铺满，两向都不露边） */
export function coverScale(bw: number, bh: number, vw: number, vh: number) {
  return Math.max(vw / bw, vh / bh)
}

/**
 * 缩放范围：下限 = 铺满屏幕（不露边）；底图太小、铺满要放大超过 maxScale（会糊）时，下限停在 maxScale，
 * 那个方向留白（居中 + 边缘色）。上限 = max(maxScale, 下限)。
 */
export function scaleRange(
  bw: number,
  bh: number,
  vw: number,
  vh: number,
  maxScale = DEFAULT_VIEWPORT_OPTIONS.maxScale,
) {
  const min = Math.min(coverScale(bw, bh, vw, vh), maxScale)
  return { min, max: Math.max(maxScale, min) }
}

export interface AxisResult {
  center: number
  bleedStart: number
  bleedEnd: number
  conflict: boolean
}

/**
 * 一个方向上的中心夹取。
 * - 底图在这个方向不比屏幕大：居中整张底图，两侧等宽留白（「不露边」范围缩成一点 L/2）。
 * - 否则把中心夹在「不露边」范围 [V/2s, L − V/2s]。
 * 两种情况下
 *   有「您在这里」时再与「它离屏幕边 ≥ 安全边距（含界面遮挡）」的范围取交集；
 *   交集为空（它太靠底图边）就优先保证它可见：取安全范围里离不露边范围最近的那一端，露出一点边。
 */
export function clampAxis(
  length: number,
  view: number,
  scale: number,
  desired: number,
  here: number | null,
  margin: number,
  insetStart: number,
  insetEnd: number,
): AxisResult {
  const span = length * scale
  const fits = span <= view + 1e-9
  const lo = fits ? length / 2 : view / 2 / scale
  const hi = fits ? length / 2 : length - view / 2 / scale
  let center = clamp(desired, lo, hi)
  let conflict = false
  if (here !== null) {
    const a = insetStart + margin
    const b = view - insetEnd - margin
    if (a < b) {
      const safeLo = here - (b - view / 2) / scale
      const safeHi = here - (a - view / 2) / scale
      const iLo = Math.max(lo, safeLo)
      const iHi = Math.min(hi, safeHi)
      if (iLo <= iHi) {
        center = clamp(desired, iLo, iHi)
      } else {
        // 留白方向的居中挡住了它也算冲突：挪到刚好进安全区
        conflict = true
        center = safeHi < lo ? safeHi : safeLo
      }
    }
  }
  const bleedStart = Math.max(0, view / 2 - center * scale)
  const bleedEnd = Math.max(0, view / 2 - (length - center) * scale)
  return { center, bleedStart, bleedEnd, conflict }
}

/** 想看清的半径（米）按屏幕物理短边放缩 */
export function surroundRadiusMeters(shortSideMm: number | null, surroundMeters: number) {
  if (shortSideMm === null || !(shortSideMm > 0)) return surroundMeters
  return surroundMeters * clamp(shortSideMm / REFERENCE_SHORT_MM, 0.6, 1.6)
}

/** 放在 anchor 处的 here 周围这些点都落进安全区的最大缩放 */
function scaleToShow(
  here: ViewPoint,
  points: ViewPoint[],
  ax: number,
  ay: number,
  vw: number,
  vh: number,
  margin: number,
  insets: ViewInsets,
) {
  let s = Number.POSITIVE_INFINITY
  const left = ax - insets.left - margin
  const right = vw - insets.right - margin - ax
  const top = ay - insets.top - margin
  const bottom = vh - insets.bottom - margin - ay
  for (const p of points) {
    const dx = p.x - here.x
    const dy = p.y - here.y
    if (dx > 0 && right > 0) s = Math.min(s, right / dx)
    if (dx < 0 && left > 0) s = Math.min(s, left / -dx)
    if (dy > 0 && bottom > 0) s = Math.min(s, bottom / dy)
    if (dy < 0 && top > 0) s = Math.min(s, top / -dy)
  }
  return s
}

/** 默认视角：缩放 + 中心夹取 + 留白，见文件头与 docs/终端体验设计.md */
export function defaultViewport(
  input: ViewportInput,
  options: ViewportOptions = DEFAULT_VIEWPORT_OPTIONS,
): ViewportResult {
  const { basemapWidth: bw, basemapHeight: bh, viewWidth: vw, viewHeight: vh, insets } = input
  const range = scaleRange(bw, bh, vw, vh, options.maxScale)
  const margin = Math.min(vw, vh) * options.safeMarginRatio
  const here = input.here
  let scale = range.min
  let desiredX = bw / 2
  let desiredY = bh / 2
  let reason: ViewportReason = 'overview'

  if (input.fit.length > 0) {
    reason = 'fit'
    const pts = here ? [...input.fit, here] : input.fit
    let minX = Number.POSITIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY
    for (const p of pts) {
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
    }
    const w = Math.max(maxX - minX, MIN_FIT_SPAN)
    const h = Math.max(maxY - minY, MIN_FIT_SPAN)
    const availW = Math.max(1, vw - insets.left - insets.right - 2 * margin)
    const availH = Math.max(1, vh - insets.top - insets.bottom - 2 * margin)
    scale = clamp(Math.min(availW / w, availH / h), range.min, range.max)
    // 外接框中心放在安全区中心
    const sx = (insets.left + vw - insets.right) / 2
    const sy = (insets.top + vh - insets.bottom) / 2
    desiredX = (minX + maxX) / 2 - (sx - vw / 2) / scale
    desiredY = (minY + maxY) / 2 - (sy - vh / 2) / scale
  } else if (here) {
    reason = 'here'
    const ax = vw * input.anchorX
    const ay = vh * input.anchorY
    let s = Number.POSITIVE_INFINITY
    if (input.metersPerPixel !== null && input.metersPerPixel > 0) {
      const radiusPx =
        surroundRadiusMeters(input.viewShortSideMm, options.surroundMeters) / input.metersPerPixel
      s = Math.min(vw, vh) / (2 * radiusPx)
    }
    const near = input.nearby.slice(0, options.nearestCount)
    if (near.length > 0) s = Math.min(s, scaleToShow(here, near, ax, ay, vw, vh, margin, insets))
    scale = Number.isFinite(s) ? clamp(s, range.min, range.max) : range.min
    desiredX = here.x - (ax - vw / 2) / scale
    desiredY = here.y - (ay - vh / 2) / scale
  }

  const hx = reason === 'here' && here ? here.x : null
  const hy = reason === 'here' && here ? here.y : null
  const ax = clampAxis(bw, vw, scale, desiredX, hx, margin, insets.left, insets.right)
  const ay = clampAxis(bh, vh, scale, desiredY, hy, margin, insets.top, insets.bottom)
  return {
    cx: ax.center,
    cy: ay.center,
    scale,
    minScale: range.min,
    maxScale: range.max,
    bleed: { top: ay.bleedStart, right: ax.bleedEnd, bottom: ay.bleedEnd, left: ax.bleedStart },
    hereOnScreen: here
      ? { x: (here.x - ax.center) * scale + vw / 2, y: (here.y - ay.center) * scale + vh / 2 }
      : null,
    conflict: ax.conflict || ay.conflict,
    reason,
  }
}

/** 手动拖完松手的回弹目标：中心夹回不露边范围（底图比屏幕小的方向居中） */
export function settleCenter(
  bw: number,
  bh: number,
  vw: number,
  vh: number,
  scale: number,
  cx: number,
  cy: number,
) {
  return {
    cx: clampAxis(bw, vw, scale, cx, null, 0, 0, 0).center,
    cy: clampAxis(bh, vh, scale, cy, null, 0, 0, 0).center,
  }
}

/** 拖动时相机中心允许的范围（底图像素）：不露边范围再放宽 overscroll·视口（松手回弹） */
export function cameraTargetBounds(
  bw: number,
  bh: number,
  vw: number,
  vh: number,
  scale: number,
  overscrollRatio = DEFAULT_VIEWPORT_OPTIONS.overscrollRatio,
) {
  const axis = (length: number, view: number) => {
    const o = (view * overscrollRatio) / scale
    if (length * scale <= view) return [length / 2 - o, length / 2 + o] as const
    return [view / 2 / scale - o, length - view / 2 / scale + o] as const
  }
  const [minX, maxX] = axis(bw, vw)
  const [minY, maxY] = axis(bh, vh)
  return { minX, minY, maxX, maxY }
}

/** 相机已经在目标附近（中心差 < 2 屏幕像素、缩放差 < 1%）就不用再动 */
export function nearViewport(
  a: { cx: number; cy: number; scale: number },
  b: { cx: number; cy: number; scale: number },
) {
  return (
    Math.abs(a.cx - b.cx) * b.scale < 2 &&
    Math.abs(a.cy - b.cy) * b.scale < 2 &&
    Math.abs(a.scale / b.scale - 1) < 0.01
  )
}

/** 回中等待秒数：缺省 15；0 = 关闭；合法 5…600，其余回落 15 */
export function recenterSecondsOf(raw: number | null | undefined) {
  if (raw === null || raw === undefined || !Number.isInteger(raw)) return DEFAULT_RECENTER_SECONDS
  if (raw === 0) return 0
  return raw >= 5 && raw <= 600 ? raw : DEFAULT_RECENTER_SECONDS
}

/** 缓动（先加速后减速），t ∈ [0, 1] */
export function easeInOutCubic(t: number) {
  const u = clamp(t, 0, 1)
  return u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2
}

/** 动画第 t（0…1，已缓动）帧的相机：中心线性、缩放按对数插值（看起来匀速） */
export function interpolateViewport(
  from: { cx: number; cy: number; scale: number },
  to: { cx: number; cy: number; scale: number },
  t: number,
) {
  return {
    cx: from.cx + (to.cx - from.cx) * t,
    cy: from.cy + (to.cy - from.cy) * t,
    scale: from.scale * (to.scale / from.scale) ** t,
  }
}

/**
 * 底图边缘主色（填留白用）：取图像四周一圈像素（border 宽，RGBA 字节），每通道量化到 32 级，
 * 出现最多的那一格取平均，返回大写 #RRGGBB；全透明返回 null。
 */
export function edgeColor(rgba: ArrayLike<number>, width: number, height: number, border = 4) {
  const buckets = new Map<number, [number, number, number, number]>()
  const b = Math.max(1, Math.min(border, Math.floor(width / 2), Math.floor(height / 2)))
  const take = (x: number, y: number) => {
    const i = (y * width + x) * 4
    const a = rgba[i + 3] as number
    if (a < 128) return
    const r = rgba[i] as number
    const g = rgba[i + 1] as number
    const bl = rgba[i + 2] as number
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (bl >> 3)
    const cur = buckets.get(key) ?? [0, 0, 0, 0]
    cur[0] += r
    cur[1] += g
    cur[2] += bl
    cur[3] += 1
    buckets.set(key, cur)
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < b || y < b || x >= width - b || y >= height - b) take(x, y)
    }
  }
  let best: [number, number, number, number] | null = null
  let bestKey = -1
  for (const [key, v] of buckets) {
    if (best === null || v[3] > best[3] || (v[3] === best[3] && key < bestKey)) {
      best = v
      bestKey = key
    }
  }
  if (best === null) return null
  const count = best[3]
  const hex = (n: number) =>
    Math.round(n / count)
      .toString(16)
      .padStart(2, '0')
  return `#${hex(best[0])}${hex(best[1])}${hex(best[2])}`.toUpperCase()
}
