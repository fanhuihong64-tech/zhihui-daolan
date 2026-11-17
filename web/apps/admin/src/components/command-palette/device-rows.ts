/**
 * 设备与设备位合成「设备」一组搜索结果。
 * 设备页的一行就是设备位（行 id = 设备位 id，见 mergeFleet），
 * 所以设备位按行 id 直达详情；已经绑了终端的设备位只出一行，不和设备重复。
 */
import type { Device, DeviceSlot } from '@zhijing/contract'
import { deviceNumberAliases } from '@zhijing/intent/aliases'
import { Cpu } from 'lucide-react'
import type { PaletteEntity } from './entities.ts'

export function deviceEntities(
  slots: readonly DeviceSlot[],
  devices: readonly Device[],
  fallbackMeta?: string,
): PaletteEntity[] {
  const out: PaletteEntity[] = []
  const listed = new Set<string>()
  const bound = new Set<string>()

  for (const slot of slots) {
    if (slot.status === 'retired') continue
    listed.add(slot.id)
    if (slot.currentDeviceId) bound.add(slot.currentDeviceId)
    out.push({
      key: `entity:deviceSlot:${slot.id}`,
      type: 'deviceSlot',
      typeLabel: '设备',
      title: slot.name,
      meta: slot.status === 'pending' ? `${slot.deviceType.name} · 待安装` : slot.deviceType.name,
      aliases: slot.tags,
      icon: Cpu,
      run: ({ go, projectId }) => go('/devices', { device: slot.id }, projectId ?? slot.projectId),
    })
  }

  for (const device of devices) {
    if (bound.has(device.id) || (device.slotId && listed.has(device.slotId))) continue
    out.push({
      key: `entity:device:${device.id}`,
      type: 'device',
      typeLabel: '设备',
      title: device.name,
      meta: device.assetTag ?? fallbackMeta,
      aliases: [
        ...[device.assetTag, device.serialNumber].filter((x): x is string => Boolean(x)),
        ...deviceNumberAliases(device.name),
      ],
      icon: Cpu,
      run: ({ go, projectId }) =>
        go('/devices', { device: device.id }, projectId ?? device.projectId),
    })
  }

  return out
}
