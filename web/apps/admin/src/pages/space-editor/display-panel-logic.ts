/**
 * 显示页签的纯逻辑（R27/B09）：星期芯片选中态用令牌色（accent.secondarySubtle 底 +
 * text.primary 字，对比度见 tokens CONTRAST 报告 ≥4.5:1），不用裸色值；
 * 开放时间用自有 24 小时制文本输入（不用原生 type=time：它按浏览器区域
 * 显示 12 小时制、窄屏还会把 17:00 截成 05:00），输入文本经 parseTimeInput 归一。
 */

/** 选中星期的芯片样式类（令牌色） */
export const DAY_CHIP_ON =
  'bg-(--zj-accent-secondary-subtle) text-text-primary border border-accent-secondary'
export const DAY_CHIP_OFF =
  'bg-surface-hover text-text-secondary hover:text-text-primary border border-transparent'

export function dayChipClass(selected: boolean): string {
  return selected ? DAY_CHIP_ON : DAY_CHIP_OFF
}

/** 24 小时制校验（HH:MM，00–23） */
export function isValidTime24(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

/**
 * 把用户输入的时间文本归一成 HH:MM（24 小时制）：认「17:00」「9:5」「1700」
 * 「17」（整点）与全角冒号；超界（时 >23、分 >59）或形状不对返回 null。
 * 组件只在归一成功时才把值写回状态，非法值永不落库。
 */
export function parseTimeInput(raw: string): string | null {
  const t = raw.trim().replace(/：/g, ':')
  if (!t) return null
  let hours: number
  let minutes: number
  const colon = /^(\d{1,2}):(\d{1,2})$/.exec(t)
  if (colon) {
    hours = Number(colon[1])
    minutes = Number(colon[2])
  } else if (/^\d{3,4}$/.test(t)) {
    hours = Number(t.slice(0, -2))
    minutes = Number(t.slice(-2))
  } else if (/^\d{1,2}$/.test(t)) {
    hours = Number(t)
    minutes = 0
  } else {
    return null
  }
  if (hours > 23 || minutes > 59) return null
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}
