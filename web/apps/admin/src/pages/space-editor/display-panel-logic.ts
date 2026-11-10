/**
 * 显示页签的纯逻辑（R27）：星期芯片选中态用令牌色（accent.secondarySubtle 底 +
 * text.primary 字，对比度见 tokens CONTRAST 报告 ≥4.5:1），不用裸色值；
 * 时间输入用 24 小时制并给足宽度不被截断。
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
