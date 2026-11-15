/**
 * 数据页的纯函数：日期范围（按项目时区算「今天」）、时长与比例格式化。
 * 单独成文件便于单测（页面本身牵路由与查询，不直接测）。
 */

export type RangePreset = 'today' | '7d' | '30d'

/** 某时刻在指定时区的日期（yyyy-mm-dd） */
export function dayInZone(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** yyyy-mm-dd 加减天数（按 UTC 日历算，与时区无关） */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** 预设范围：含起止两天。30d = 含今天共 30 天 */
export function presetRange(
  preset: RangePreset,
  timeZone: string,
  now = new Date(),
): { from: string; to: string } {
  const today = dayInZone(now, timeZone)
  if (preset === 'today') return { from: today, to: today }
  if (preset === '7d') return { from: addDays(today, -6), to: today }
  return { from: addDays(today, -29), to: today }
}

/** 自定义范围是否合法（起 ≤ 止） */
export function validRange(from: string, to: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to
}

/** 平均停留格式化：<60 秒显示秒；<60 分显示「x 分 y 秒」；再上显示「x 小时 y 分」 */
export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return '—'
  const sec = Math.round(ms / 1000)
  if (sec < 60) return `${sec} 秒`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min} 分 ${sec % 60} 秒`
  return `${Math.floor(min / 60)} 小时 ${min % 60} 分`
}

/** 0–1 比例 → 百分比（一位小数） */
export function formatRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return '—'
  return `${(rate * 100).toFixed(1)}%`
}

/** 柱高比例（0–1），最大值映射 1，全零时全 0 */
export function barRatio(value: number, max: number): number {
  if (max <= 0 || value <= 0) return 0
  return value / max
}
