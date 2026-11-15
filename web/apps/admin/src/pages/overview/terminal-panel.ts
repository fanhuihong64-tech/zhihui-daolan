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
