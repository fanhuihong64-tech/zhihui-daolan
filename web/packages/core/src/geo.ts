/**
 * 坐标：库内与接口一律存 WGS-84（GPS 原始坐标系，EPSG:4326）。
 * 国内地图与旧数据常见 GCJ-02（国测局加偏）与 BD-09（在 GCJ-02 上再加偏），导入时在这里统一转换。
 *
 * - GCJ-02 → WGS-84 没有解析逆，用迭代逼近：每轮把当前估计正向加偏后与目标比差，修正估计，
 *   5 轮内误差小于 1e-9 度（约 0.1 毫米）。
 * - 中国境外不加偏，GCJ-02 与 WGS-84 相同（按常用的粗矩形判断境内外）。
 */

export interface LngLat {
  /** 经度（度） */
  lng: number
  /** 纬度（度） */
  lat: number
}

export type GeoCrs = 'wgs84' | 'gcj02' | 'bd09'

/** 克拉索夫斯基椭球长半轴与偏心率平方（GCJ-02 算法采用的常数） */
const A = 6_378_245.0
const EE = 0.006_693_421_622_965_943
const X_PI = (Math.PI * 3000.0) / 180.0

/** 粗略判断是否在中国境内（境外不加偏） */
export function isInChina({ lng, lat }: LngLat): boolean {
  return lng >= 72.004 && lng <= 137.8347 && lat >= 0.8293 && lat <= 55.8271
}

function transformLat(x: number, y: number): number {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin((y / 3.0) * Math.PI)) * 2.0) / 3.0
  ret +=
    ((160.0 * Math.sin((y / 12.0) * Math.PI) + 320 * Math.sin((y * Math.PI) / 30.0)) * 2.0) / 3.0
  return ret
}

function transformLng(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin((x / 3.0) * Math.PI)) * 2.0) / 3.0
  ret +=
    ((150.0 * Math.sin((x / 12.0) * Math.PI) + 300.0 * Math.sin((x / 30.0) * Math.PI)) * 2.0) / 3.0
  return ret
}

/** WGS-84 → GCJ-02（正向加偏） */
export function wgs84ToGcj02(point: LngLat): LngLat {
  if (!isInChina(point)) return { ...point }
  const { lng, lat } = point
  let dLat = transformLat(lng - 105.0, lat - 35.0)
  let dLng = transformLng(lng - 105.0, lat - 35.0)
  const radLat = (lat / 180.0) * Math.PI
  let magic = Math.sin(radLat)
  magic = 1 - EE * magic * magic
  const sqrtMagic = Math.sqrt(magic)
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * Math.PI)
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * Math.PI)
  return { lng: lng + dLng, lat: lat + dLat }
}

/** GCJ-02 → WGS-84（迭代求逆，误差 < 1e-9 度） */
export function gcj02ToWgs84(point: LngLat): LngLat {
  if (!isInChina(point)) return { ...point }
  let guess: LngLat = { ...point }
  for (let i = 0; i < 10; i += 1) {
    const forward = wgs84ToGcj02(guess)
    const dLng = forward.lng - point.lng
    const dLat = forward.lat - point.lat
    guess = { lng: guess.lng - dLng, lat: guess.lat - dLat }
    if (Math.abs(dLng) < 1e-10 && Math.abs(dLat) < 1e-10) break
  }
  return guess
}

/** BD-09 → GCJ-02 */
export function bd09ToGcj02({ lng, lat }: LngLat): LngLat {
  const x = lng - 0.0065
  const y = lat - 0.006
  const z = Math.sqrt(x * x + y * y) - 0.000_02 * Math.sin(y * X_PI)
  const theta = Math.atan2(y, x) - 0.000_003 * Math.cos(x * X_PI)
  return { lng: z * Math.cos(theta), lat: z * Math.sin(theta) }
}

/** GCJ-02 → BD-09 */
export function gcj02ToBd09({ lng, lat }: LngLat): LngLat {
  const z = Math.sqrt(lng * lng + lat * lat) + 0.000_02 * Math.sin(lat * X_PI)
  const theta = Math.atan2(lat, lng) + 0.000_003 * Math.cos(lng * X_PI)
  return { lng: z * Math.cos(theta) + 0.0065, lat: z * Math.sin(theta) + 0.006 }
}

/** BD-09 → WGS-84（经 GCJ-02） */
export function bd09ToWgs84(point: LngLat): LngLat {
  return gcj02ToWgs84(bd09ToGcj02(point))
}

/** 任意支持的坐标系 → WGS-84 */
export function toWgs84(point: LngLat, crs: GeoCrs): LngLat {
  switch (crs) {
    case 'wgs84':
      return { ...point }
    case 'gcj02':
      return gcj02ToWgs84(point)
    case 'bd09':
      return bd09ToWgs84(point)
  }
}

export interface PixelPoint {
  x: number
  y: number
}

/**
 * 底图的两角地理配准：左上角、右下角各一个 WGS-84 点，底图为正北朝上、无旋转。
 * 适用于景区导览图这类"示意但大体按比例"的底图；带旋转或非线性的底图需要三点以上配准（M2）。
 */
export interface CornerGeoref {
  width: number
  height: number
  topLeft: LngLat
  bottomRight: LngLat
}

/** 底图像素 → WGS-84（按两角线性插值） */
export function pixelToGeo(ref: CornerGeoref, { x, y }: PixelPoint): LngLat {
  return {
    lng: ref.topLeft.lng + (x / ref.width) * (ref.bottomRight.lng - ref.topLeft.lng),
    lat: ref.topLeft.lat + (y / ref.height) * (ref.bottomRight.lat - ref.topLeft.lat),
  }
}

/** WGS-84 → 底图像素（pixelToGeo 的逆） */
export function geoToPixel(ref: CornerGeoref, { lng, lat }: LngLat): PixelPoint {
  return {
    x: ((lng - ref.topLeft.lng) / (ref.bottomRight.lng - ref.topLeft.lng)) * ref.width,
    y: ((lat - ref.topLeft.lat) / (ref.bottomRight.lat - ref.topLeft.lat)) * ref.height,
  }
}

/** 点是否落在配准范围内（含边界） */
export function isWithinGeoref(ref: CornerGeoref, point: LngLat): boolean {
  const { x, y } = geoToPixel(ref, point)
  return x >= 0 && x <= ref.width && y >= 0 && y <= ref.height
}

/** 两点间大圆距离（米，球面近似，半径 6371008.8 m） */
export function haversineMeters(a: LngLat, b: LngLat): number {
  const R = 6_371_008.8
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
