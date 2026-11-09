/* biome-ignore-all lint/style/noNonNullAssertion: 本文件的非空断言都在下标有界处（3×3 矩阵求解、按长度构造的数组），仅作类型收窄，运行时下标由循环与构造保证 */
/**
 * 底图坐标系（M2 实施计划 §3）：一张底图有三套坐标，全部在这里换算，后台（MapLibre GL JS）、
 * 服务端（切片、配准、点位经纬度推算）与终端（MapLibre Native，Kotlin 端照抄同一组公式）共用。
 *
 * 1. 底图像素：原点左上，x 向右、y 向下，单位为原图像素（库里点位、路线、设备位都存这个）。
 * 2. 伪经纬度：把底图放进 Web 墨卡托瓦片网格，左上角钉在 (0°, 0°)，向东向南展开。
 *    MapLibre 只认经纬度，用它显示瓦片与叠加层；像素 ↔ 伪经纬度是精确互逆（墨卡托公式，非近似）。
 * 3. WGS-84：真实经纬度，由「配准」从像素推算（两点相似 / 多点仿射，见 fitGeoref）。
 */

/** 瓦片边长（像素）。终端与后台都按 512 瓦片取图。 */
export const BASEMAP_TILE_SIZE = 512

/**
 * 瓦片缩放偏移：底图第 0 级（整图缩到 ≤ 512）放在墨卡托第 10 级。
 * 这样底图落在赤道、本初子午线附近一个很小的范围（第 10 级一张瓦片约 0.35°），
 * 最大级不超过 10 + 10 = 20（够 50 万像素宽的图），MapLibre 的缩放上限是 24。
 */
export const BASEMAP_ZOOM_OFFSET = 10

/** 原图需要几级金字塔：最大级 = 原图像素，逐级 ÷2 直到整图 ≤ 512（返回最大级号，0 起）。 */
export function basemapMaxLevel(width: number, height: number, tileSize = BASEMAP_TILE_SIZE) {
  const longest = Math.max(width, height)
  return longest <= tileSize ? 0 : Math.ceil(Math.log2(longest / tileSize))
}

/** 第 level 级（0 = 最小）的图像尺寸与瓦片行列数。 */
export function basemapLevelSize(width: number, height: number, level: number, maxLevel: number) {
  const scale = 2 ** (level - maxLevel)
  const w = Math.max(1, Math.ceil(width * scale))
  const h = Math.max(1, Math.ceil(height * scale))
  return {
    width: w,
    height: h,
    columns: Math.ceil(w / BASEMAP_TILE_SIZE),
    rows: Math.ceil(h / BASEMAP_TILE_SIZE),
  }
}

/** 底图第 level 级的瓦片 (tx, ty) 在墨卡托瓦片网格（PMTiles / MapLibre）里的 z/x/y。 */
export function basemapTileZxy(
  level: number,
  tx: number,
  ty: number,
  zoomOffset = BASEMAP_ZOOM_OFFSET,
) {
  const z = zoomOffset + level
  const half = 2 ** (z - 1)
  return { z, x: half + tx, y: half + ty }
}

export interface BasemapFrame {
  width: number
  height: number
  maxLevel: number
  zoomOffset?: number
}

const worldSize = (frame: BasemapFrame) =>
  BASEMAP_TILE_SIZE * 2 ** ((frame.zoomOffset ?? BASEMAP_ZOOM_OFFSET) + frame.maxLevel)

/** 底图像素 → 伪经纬度（MapLibre 显示用，不是真实位置）。 */
export function pixelToPseudo(frame: BasemapFrame, x: number, y: number) {
  const size = worldSize(frame)
  const wx = size / 2 + x
  const wy = size / 2 + y
  const lng = (wx / size) * 360 - 180
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * wy) / size))) * 180) / Math.PI
  return { lng, lat }
}

/** 伪经纬度 → 底图像素。 */
export function pseudoToPixel(frame: BasemapFrame, lng: number, lat: number) {
  const size = worldSize(frame)
  const wx = ((lng + 180) / 360) * size
  const rad = (lat * Math.PI) / 180
  const wy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * size
  return { x: wx - size / 2, y: wy - size / 2 }
}

/** 整张底图的伪经纬度范围 [[西, 南], [东, 北]]（MapLibre maxBounds / fitBounds）。 */
export function basemapPseudoBounds(frame: BasemapFrame): [[number, number], [number, number]] {
  const tl = pixelToPseudo(frame, 0, 0)
  const br = pixelToPseudo(frame, frame.width, frame.height)
  return [
    [tl.lng, br.lat],
    [br.lng, tl.lat],
  ]
}

// ───────────────────────── 配准：像素 ↔ WGS-84 ─────────────────────────

export interface GeorefControlPoint {
  pixel: { x: number; y: number }
  geo: { lng: number; lat: number }
}

/**
 * 配准变换：像素 → 以 origin 为原点的局部平面米（东 E、北 N），再到经纬度。
 * E = a·x + b·y + c，N = d·x + e·y + f。在几公里的景区范围内，局部等距投影的误差远小于手绘图本身的误差。
 */
export interface GeorefTransform {
  origin: { lng: number; lat: number }
  matrix: [number, number, number, number, number, number]
}

export interface GeorefFit {
  method: 'similarity' | 'affine' | 'corners'
  transform: GeorefTransform
  /** 每个控制点的残差（米），与输入顺序一致 */
  residualsMeters: number[]
  rmsMeters: number
}

const EARTH_RADIUS = 6_371_008.8
const DEG = Math.PI / 180

function toLocal(origin: { lng: number; lat: number }, p: { lng: number; lat: number }) {
  return {
    e: (p.lng - origin.lng) * DEG * EARTH_RADIUS * Math.cos(origin.lat * DEG),
    n: (p.lat - origin.lat) * DEG * EARTH_RADIUS,
  }
}

function fromLocal(origin: { lng: number; lat: number }, e: number, n: number) {
  return {
    lng: origin.lng + e / (DEG * EARTH_RADIUS * Math.cos(origin.lat * DEG)),
    lat: origin.lat + n / (DEG * EARTH_RADIUS),
  }
}

export function georefPixelToGeo(t: GeorefTransform, x: number, y: number) {
  const [a, b, c, d, e, f] = t.matrix
  return fromLocal(t.origin, a * x + b * y + c, d * x + e * y + f)
}

export function georefGeoToPixel(t: GeorefTransform, lng: number, lat: number) {
  const [a, b, c, d, e, f] = t.matrix
  const { e: east, n: north } = toLocal(t.origin, { lng, lat })
  const det = a * e - b * d
  if (Math.abs(det) < 1e-12) throw new Error('配准矩阵不可逆')
  const u = east - c
  const v = north - f
  return { x: (e * u - b * v) / det, y: (-d * u + a * v) / det }
}

/** 解 3×3 线性方程组（高斯消元，部分主元）。 */
function solve3(m: number[][], r: number[]): number[] | null {
  const a = m.map((row, i) => [...row, r[i] as number])
  for (let col = 0; col < 3; col++) {
    let pivot = col
    for (let row = col + 1; row < 3; row++)
      if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row
    if (Math.abs(a[pivot]![col]!) < 1e-12) return null
    ;[a[col], a[pivot]] = [a[pivot]!, a[col]!]
    for (let row = 0; row < 3; row++) {
      if (row === col) continue
      const k = a[row]![col]! / a[col]![col]!
      for (let j = col; j < 4; j++) a[row]![j]! -= k * a[col]![j]!
    }
  }
  return [0, 1, 2].map((i) => a[i]![3]! / a[i]![i]!)
}

function residuals(t: GeorefTransform, points: readonly GeorefControlPoint[]) {
  const list = points.map((p) => {
    const g = georefPixelToGeo(t, p.pixel.x, p.pixel.y)
    const d = toLocal(p.geo, g)
    return Math.hypot(d.e, d.n)
  })
  const rms = list.length ? Math.sqrt(list.reduce((s, r) => s + r * r, 0) / list.length) : 0
  return { residualsMeters: list, rmsMeters: rms }
}

/**
 * 由控制点求配准：
 * - 2 点：相似变换（等比缩放 + 旋转 + 平移，不允许错切与镜像），残差为 0；
 * - ≥3 点：最小二乘仿射（允许底图横纵比例不同、轻微错切），给出每点残差与 RMS，便于找出点错的那一个。
 */
export function fitGeoref(points: readonly GeorefControlPoint[]): GeorefFit {
  if (points.length < 2) throw new Error('配准至少需要两个控制点')
  const origin = {
    lng: points.reduce((s, p) => s + p.geo.lng, 0) / points.length,
    lat: points.reduce((s, p) => s + p.geo.lat, 0) / points.length,
  }
  const local = points.map((p) => ({ ...p.pixel, ...toLocal(origin, p.geo) }))

  if (points.length === 2) {
    const [p, q] = local as [(typeof local)[0], (typeof local)[0]]
    // 像素 y 向下、北向上：先把像素翻成 (x, -y) 再做复数相似 z' = s·z + t
    const dx = q.x - p.x
    const dy = -(q.y - p.y)
    const de = q.e - p.e
    const dn = q.n - p.n
    const len = dx * dx + dy * dy
    if (len < 1e-9) throw new Error('两个控制点的像素位置重合')
    const sr = (de * dx + dn * dy) / len
    const si = (dn * dx - de * dy) / len
    // E = sr·x − si·(−y) + c；N = si·x + sr·(−y) + f
    const a = sr
    const b = si
    const d = si
    const e = -sr
    const c = p.e - (a * p.x + b * p.y)
    const f = p.n - (d * p.x + e * p.y)
    const transform: GeorefTransform = { origin, matrix: [a, b, c, d, e, f] }
    return { method: 'similarity', transform, ...residuals(transform, points) }
  }

  const ata = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ]
  const ate = [0, 0, 0]
  const atn = [0, 0, 0]
  for (const p of local) {
    const row = [p.x, p.y, 1]
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) ata[i]![j]! += row[i]! * row[j]!
      ate[i]! += row[i]! * p.e
      atn[i]! += row[i]! * p.n
    }
  }
  const ex = solve3(ata, ate)
  const nx = solve3(ata, atn)
  if (!ex || !nx) throw new Error('控制点共线，无法求仿射配准')
  const transform: GeorefTransform = {
    origin,
    matrix: [ex[0]!, ex[1]!, ex[2]!, nx[0]!, nx[1]!, nx[2]!],
  }
  return { method: 'affine', transform, ...residuals(transform, points) }
}

/** M0 的两角配准（左上、右下，正北朝上）→ 同一种变换表示。 */
export function cornersToGeoref(
  width: number,
  height: number,
  topLeft: { lng: number; lat: number },
  bottomRight: { lng: number; lat: number },
): GeorefFit {
  const origin = {
    lng: (topLeft.lng + bottomRight.lng) / 2,
    lat: (topLeft.lat + bottomRight.lat) / 2,
  }
  const tl = toLocal(origin, topLeft)
  const br = toLocal(origin, bottomRight)
  const a = (br.e - tl.e) / width
  const e = (br.n - tl.n) / height
  const transform: GeorefTransform = { origin, matrix: [a, 0, tl.e, 0, e, tl.n] }
  return { method: 'corners', transform, residualsMeters: [], rmsMeters: 0 }
}

/** 一个像素在地面上大约多少米（取 x 方向的比例尺），用于把「米」阈值换成像素。 */
export function metersPerPixel(t: GeorefTransform) {
  const [a, , , d] = t.matrix
  return Math.hypot(a, d)
}
