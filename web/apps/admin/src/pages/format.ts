import type { Device, DeviceStatus, GeoPoint } from '@zhijing/contract'
import type { StatusKind } from '@zhijing/ui'

/** 后台展示统一按项目时区；目前只有一个时区，取 Asia/Shanghai */
export const DISPLAY_TIME_ZONE = 'Asia/Shanghai'

const num = new Intl.NumberFormat('zh-CN')
export const formatNumber = (n: number) => num.format(n)

const parts = (date: Date) => {
  const p = new Intl.DateTimeFormat('zh-CN', {
    timeZone: DISPLAY_TIME_ZONE,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => p.find((x) => x.type === type)?.value ?? ''
  return { y: get('year'), m: get('month'), d: get('day'), hh: get('hour'), mm: get('minute') }
}

/** 今天 21:38 · 昨天 08:10 · 5月12日 16:51 · 2025年3月1日 */
export function formatMoment(iso: string, now = new Date()): string {
  const t = parts(new Date(iso))
  const today = parts(now)
  const yesterday = parts(new Date(now.getTime() - 86_400_000))
  const time = `${t.hh}:${t.mm}`
  if (t.y === today.y && t.m === today.m && t.d === today.d) return `今天 ${time}`
  if (t.y === yesterday.y && t.m === yesterday.m && t.d === yesterday.d) return `昨天 ${time}`
  if (t.y === today.y) return `${t.m}月${t.d}日 ${time}`
  return `${t.y}年${t.m}月${t.d}日`
}

/** 离线时长：12 分钟 · 3 小时 · 179 天 */
export function formatDuration(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000))
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} 小时`
  return `${Math.floor(hours / 24)} 天`
}

/** 现在几点（页头的"更新于"） */
export function formatClock(ms: number): string {
  const t = parts(new Date(ms))
  return `${t.hh}:${t.mm}`
}

export function formatToday(now = new Date()): string {
  const t = parts(now)
  const weekday = new Intl.DateTimeFormat('zh-CN', {
    timeZone: DISPLAY_TIME_ZONE,
    weekday: 'short',
  }).format(now)
  return `${t.m}月${t.d}日 ${weekday}`
}

export const statusKind: Record<DeviceStatus, StatusKind> = {
  online: 'online',
  offline: 'offline',
  never: 'offline',
}

/** 状态文字：在线 · 离线 179 天 · 从未上线 */
export function statusLabel(
  device: Pick<Device, 'status' | 'lastSeenAt'>,
  now = new Date(),
): string {
  if (device.status === 'online') return '在线'
  if (device.status === 'never' || !device.lastSeenAt) return '从未上线'
  return `离线 ${formatDuration(now.getTime() - new Date(device.lastSeenAt).getTime())}`
}

export const formatLngLat = (p: GeoPoint) => `${p.lng.toFixed(6)}, ${p.lat.toFixed(6)}`

/** 14 位时间戳形式的内容版本（20260429110431）显示为 2026-04-29 11:04；其他原样 */
export function formatContentVersion(v: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(v)
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : v
}
