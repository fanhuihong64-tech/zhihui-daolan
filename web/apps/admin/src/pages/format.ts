import type { Device, DeviceStatus, GeoPoint } from '@zhijing/contract'
import { formatZjVersion, parseContentVersion } from '@zhijing/core'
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

/** 2026年12月1日（证书到期日这类只有日期的场合） */
export function formatDate(iso: string): string {
  const d = parts(new Date(iso))
  return `${d.y}年${d.m}月${d.d}日`
}

/** 离线时长：12 分钟 · 3 小时 · 179 天 */ export function formatDuration(ms: number): string {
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

/** 某时刻在给定时区里的墙上时间（datetime-local 输入框的值 ↔ UTC 时刻互转用） */
function zonedParts(date: Date, timeZone: string) {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => Number(p.find((x) => x.type === type)?.value ?? '0')
  return {
    y: get('year'),
    m: get('month'),
    d: get('day'),
    hh: get('hour') % 24,
    mm: get('minute'),
    ss: get('second'),
  }
}

/** datetime-local 的值（按项目时区的墙上时间填）→ UTC ISO；格式不对返回 null */
export function zonedInputToIso(local: string, timeZone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local)
  if (!m) return null
  const guess = Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6] ?? '0'),
  )
  // 两轮校正：先按猜测时刻的时区偏移换算，夏令时边界再对一次
  let utc = guess
  for (let i = 0; i < 2; i += 1) {
    const p = zonedParts(new Date(utc), timeZone)
    const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm, p.ss)
    utc = utc - (asUtc - guess)
  }
  return new Date(utc).toISOString()
}

/** UTC ISO → datetime-local 的值（项目时区的墙上时间） */
export function isoToZonedInput(iso: string, timeZone: string): string {
  const p = zonedParts(new Date(iso), timeZone)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.hh)}:${pad(p.mm)}`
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

/** 状态文字：在线 · 离线 179 天 · 从未上线；已退役只说已退役（S4 返工，不再报离线天数） */
export function statusLabel(
  device: Pick<Device, 'status' | 'lastSeenAt' | 'lifecycle'>,
  now = new Date(),
): string {
  if (device.lifecycle !== 'active') return '已退役'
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

/**
 * 终端心跳上报的内容版本拆成显示用的两段：「v3 608a2806ea2e」→ 序号 v3 + 内容哈希前缀。
 * 只报序号（v3 / 3）也能拆；认不出的（旧终端、其他写法）整串放在 label，hash 为 null。
 */
export function splitContentVersion(v: string | null | undefined): {
  label: string
  hash: string | null
} | null {
  if (!v) return null
  const parsed = parseContentVersion(v)
  return parsed ? { label: `v${parsed.seq}`, hash: parsed.hash } : { label: v, hash: null }
}

/**
 * 终端上报的 App 版本「0.8.0 (80000187)」在窄列里只留 versionName（「0.8.0」）；
 * 不是这个格式的原样返回，空值返回 null。完整串放悬停提示。
 */
export function shortAppVersion(v: string | null | undefined): string | null {
  if (!v) return null
  const m = /^(\S+)\s+\(\d+\)$/.exec(v.trim())
  return m?.[1] ?? v.trim()
}

/**
 * 服务端（后台）版本显示（R8 返工）：与终端版本分开——服务版本不带构建号括号，
 * 直接走 ZJ 口径（1.0.0 → ZJ1.0、1.0.0-dev → ZJ1.0-dev、0.8.0 原样）；
 * 解析不了的原样返回，空值返回 '—'。
 */
export function platformVersionLabel(v: string | null | undefined): string {
  if (!v) return '—'
  return formatZjVersion(v) ?? v
}

/**
 * 详情面用的 App 版本显示（B2-2）：版本名走 ZJ 口径（1.0.0 → ZJ1.0、0.8.0 原样），
 * 括号里的构建号保留为「· 构建 N」；解析不了的原样返回，空值返回 null。
 */
export function appVersionLabel(v: string | null | undefined): string | null {
  if (!v) return null
  const short = shortAppVersion(v)
  if (!short) return null
  const main = formatZjVersion(short) ?? short
  const build = /\(\d+\)$/.exec(v.trim())?.[0].slice(1, -1)
  return build && v.trim() !== short ? `${main} · 构建 ${build}` : main
}
