/**
 * 相对时间解析：今天、昨天、前天、本周、上周、本月、上个月、今年、近 N 天（N 可写汉字）。
 * 按用户所在时区算自然日边界，周一为一周第一天；返回 [from, to) 的 UTC ISO 时间。
 */
import type { TimeRange } from '@zhijing/contract'
import lexicon from './data/lexicon.json' with { type: 'json' }

interface Ymd {
  y: number
  m: number
  d: number
}

function partsIn(date: Date, timeZone: string): Ymd & { weekday: number } {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
  })
  const parts = Object.fromEntries(f.formatToParts(date).map((p) => [p.type, p.value]))
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return {
    y: Number(parts.year),
    m: Number(parts.month),
    d: Number(parts.day),
    weekday: weekdays.indexOf(parts.weekday ?? 'Mon'),
  }
}

/** 某时区在某时刻相对 UTC 的偏移（分钟） */
function offsetMinutes(at: Date, timeZone: string): number {
  const f = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
  const name = f.formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name)
  if (!m) return 0
  const sign = m[1] === '-' ? -1 : 1
  return sign * (Number(m[2]) * 60 + Number(m[3] ?? 0))
}

/** 某时区里某天的 0 点对应的 UTC 时刻 */
function startOfDay({ y, m, d }: Ymd, timeZone: string): Date {
  const guess = new Date(Date.UTC(y, m - 1, d))
  const offset = offsetMinutes(guess, timeZone)
  const result = new Date(guess.getTime() - offset * 60_000)
  // 夏令时切换日：用结果时刻的偏移再校正一次
  const offset2 = offsetMinutes(result, timeZone)
  return offset2 === offset ? result : new Date(guess.getTime() - offset2 * 60_000)
}

function addDays({ y, m, d }: Ymd, days: number): Ymd {
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
}

const md = ({ m, d }: Ymd) => `${m}月${d}日`

const DIGITS: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}

/** 1–99 的汉字或阿拉伯数字 */
export function parseChineseNumber(s: string): number | undefined {
  if (/^\d+$/.test(s)) return Number(s)
  if (s === '十') return 10
  const tens = /^([一二两三四五六七八九])?十([一二三四五六七八九])?$/.exec(s)
  if (tens)
    return (tens[1] ? (DIGITS[tens[1]] ?? 1) : 1) * 10 + (tens[2] ? (DIGITS[tens[2]] ?? 0) : 0)
  if (s.length === 1 && s in DIGITS) return DIGITS[s]
  return undefined
}

export interface TimeHit {
  start: number
  end: number
  range: TimeRange
}

type Kind = keyof typeof lexicon.time

function range(from: Date, to: Date, label: string): TimeRange {
  return { from: from.toISOString(), to: to.toISOString(), label }
}

/** 在已归一化的文本里找第一个时间表达 */
export function parseTime(text: string, now: Date, timeZone: string): TimeHit | undefined {
  const today = partsIn(now, timeZone)
  const day = (ymd: Ymd) => startOfDay(ymd, timeZone)
  const tomorrow = addDays(today, 1)

  // 近 N 天 / 最近 N 天 / 过去 N 天 / 前 N 天（含今天）
  const prefixes = lexicon.time.recentDays.join('|')
  const recent = new RegExp(
    `(?:${prefixes})\\s*(\\d{1,3}|[一二两三四五六七八九十]{1,3})\\s*(?:天|日)`,
  ).exec(text)
  if (recent) {
    const n = parseChineseNumber(recent[1] as string)
    if (n && n > 0 && n <= 366) {
      const start = [...text.slice(0, recent.index)].length
      const fromDay = addDays(today, -(n - 1))
      return {
        start,
        end: start + [...recent[0]].length,
        range: range(day(fromDay), day(tomorrow), `近 ${n} 天（${md(fromDay)}–${md(today)}）`),
      }
    }
  }

  const order: Kind[] = [
    'lastMonth',
    'thisMonth',
    'lastWeek',
    'thisWeek',
    'thisYear',
    'dayBefore',
    'yesterday',
    'today',
  ]
  for (const kind of order) {
    for (const word of lexicon.time[kind]) {
      const at = text.indexOf(word)
      if (at === -1) continue
      const start = [...text.slice(0, at)].length
      const hit = (r: TimeRange): TimeHit => ({ start, end: start + [...word].length, range: r })
      const monday = addDays(today, -((today.weekday + 6) % 7))
      switch (kind) {
        case 'today':
          return hit(range(day(today), day(tomorrow), `今天（${md(today)}）`))
        case 'yesterday': {
          const y = addDays(today, -1)
          return hit(range(day(y), day(today), `昨天（${md(y)}）`))
        }
        case 'dayBefore': {
          const y = addDays(today, -2)
          return hit(range(day(y), day(addDays(today, -1)), `前天（${md(y)}）`))
        }
        case 'thisWeek':
          return hit(range(day(monday), day(tomorrow), `本周（${md(monday)}–${md(today)}）`))
        case 'lastWeek': {
          const lastMonday = addDays(monday, -7)
          const lastSunday = addDays(monday, -1)
          return hit(
            range(day(lastMonday), day(monday), `上周（${md(lastMonday)}–${md(lastSunday)}）`),
          )
        }
        case 'thisMonth': {
          const first = { y: today.y, m: today.m, d: 1 }
          return hit(range(day(first), day(tomorrow), `本月（${today.m}月）`))
        }
        case 'lastMonth': {
          const first = { y: today.y, m: today.m, d: 1 }
          const prev =
            today.m === 1 ? { y: today.y - 1, m: 12, d: 1 } : { y: today.y, m: today.m - 1, d: 1 }
          return hit(range(day(prev), day(first), `上个月（${prev.m}月）`))
        }
        case 'thisYear': {
          const first = { y: today.y, m: 1, d: 1 }
          return hit(range(day(first), day(tomorrow), `今年（${today.y}年）`))
        }
        default:
          break
      }
    }
  }
  return undefined
}
