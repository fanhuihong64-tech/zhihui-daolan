import type { Device } from '@zhijing/contract'

/**
 * 概览的设备数字与列表顺序（t3h）：
 * - 已退役的不算在役设备，不计入「在线 / 总数 / 离线」；
 * - 列表里退役的排在最后，其余离线的在前、在线的在后，同组按名称排。
 */
export function fleetStats(devices: readonly Pick<Device, 'status' | 'lifecycle'>[]) {
  const active = devices.filter((d) => d.lifecycle === 'active')
  const online = active.filter((d) => d.status === 'online').length
  return { total: active.length, online, offline: active.length - online }
}

export function sortForOverview<T extends Pick<Device, 'status' | 'lifecycle' | 'name'>>(
  devices: readonly T[],
): T[] {
  return [...devices].sort(
    (a, b) =>
      Number(a.lifecycle !== 'active') - Number(b.lifecycle !== 'active') ||
      Number(a.status === 'online') - Number(b.status === 'online') ||
      a.name.localeCompare(b.name, 'zh-CN'),
  )
}
