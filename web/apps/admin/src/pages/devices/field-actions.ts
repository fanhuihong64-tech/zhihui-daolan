/**
 * 第七件新增接口的收口层：设备删除、设备位删除、认领新建位带位置。
 * 契约（0029）已落地，这里只做强类型转发 + 统一幂等键，权限口径与契约一致：
 * 删设备 = device.unit.delete（返工 R5 起独立权限点，另需二次验证）；删设备位 = device.slot.manage。
 */
import type { Device } from '@zhijing/contract'
import { api } from '../../api/client.ts'

export const PERM_DEVICE_DELETE = 'device.unit.delete'
export const PERM_SLOT_DELETE = 'device.slot.manage'

const idem = () => ({ context: { idempotencyKey: crypto.randomUUID() } })

/** 删除设备：在线/在役的由服务端先吊销再物理删除，写审计（契约 deviceOps.delete） */
export function deleteDevice(id: string): Promise<{ id: string }> {
  return api.device.delete({ id }, idem())
}

/** 删除设备位：软删除；有在役设备绑定时服务端以 DEVICE_SLOT_OCCUPIED 拒绝。
 * retireBoundDevice=true 时同事务先退役绑定设备再删位，一步完成（B2-1） */
export function deleteSlot(
  id: string,
  opts?: { retireBoundDevice?: boolean },
): Promise<{ id: string }> {
  return api.deviceSlot.delete(
    { id, ...(opts?.retireBoundDevice ? { retireBoundDevice: true } : {}) },
    idem(),
  )
}

export interface ClaimNewSlotInput {
  projectId: string
  name: string
  spaceId: string | null
  /** 在所选空间底图上的位置（像素 + 楼层）；跳过点选时为 null，行为同现状 */
  position: { pixel: { x: number; y: number }; floor: number } | null
  /** 屏幕朝向角（度，正北为 0）；不设定为 null */
  heading: number | null
}

/** 认领到当场新建的设备位（0029 起 newSlot 可带 position/heading，命名同 deviceSlot.create） */
export function claimToNewSlot(deviceCode: string, newSlot: ClaimNewSlotInput): Promise<Device> {
  return api.deviceSlot.claim({ deviceCode, newSlot, replace: false }, idem())
}
