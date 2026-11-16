/**
 * 「终端」块该显示什么：有终端看列表；只有设备位时给装机入口；两者都没有才建第一个设备位。
 * 设备位和终端是两件事——设备位建好但没装终端时，不能还劝人「建设备位」。
 */
export type TerminalPanel =
  | { kind: 'devices' }
  | { kind: 'install'; slots: number }
  | { kind: 'create' }

export function terminalPanel(deviceCount: number, slotCount: number): TerminalPanel {
  if (deviceCount > 0) return { kind: 'devices' }
  if (slotCount > 0) return { kind: 'install', slots: slotCount }
  return { kind: 'create' }
}

/**
 * 终端块的动作按钮。一律次按钮：主按钮只留给「下一步」卡，一屏只有一个。
 * 建设备位要顺手打开新建抽屉，去装机只到设备页。
 */
export function terminalAction(state: TerminalPanel): {
  label: string
  variant: 'secondary'
  create: boolean
} {
  if (state.kind === 'install') return { label: '去装机', variant: 'secondary', create: false }
  return { label: '建设备位', variant: 'secondary', create: true }
}
