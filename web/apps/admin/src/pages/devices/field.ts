/**
 * 第七件（真机反馈修复）后台侧的纯逻辑（无 React、无浏览器依赖，便于单测）：
 * 未标位置判定、删除确认文案、配置期望/实际对账。
 */
import type { Device, DeviceCommand, DeviceSlot } from '@zhijing/contract'

// ── 未标位置 ──

/**
 * 设备位还没标位置。位置是设备位的配置（换机不换位）；
 * 没有设备位的旧设备看设备行自身登记的位置。
 */
export function slotUnplaced(slot: Pick<DeviceSlot, 'position'> | null | undefined): boolean {
  return Boolean(slot) && !slot?.position
}

export function rowUnplaced(row: {
  slot: Pick<DeviceSlot, 'position'> | null
  device: Pick<Device, 'position'> | null
}): boolean {
  if (row.slot) return !row.slot.position
  if (row.device) return !row.device.position
  return false
}

// ── 删除确认文案 ──

export interface DangerCopy {
  title: string
  body: string
  /** 分条正文（S6 返工二）：给了就逐条成行渲染，不再把 body 挤成一段 */
  lines?: string[]
  action: string
}

/** 删除设备：在线的先吊销再删；删除的是设备记录，设备位与它的位置、配置保留下来回到待安装。
 * 已退役的设备不再说「正在线 / 断开连接」（R2 返工：status 按 last_seen 算，退役机也可能被算成在线） */
export function deleteDeviceCopy(
  device: Pick<Device, 'name' | 'status' | 'slotId' | 'lifecycle'>,
): DangerCopy {
  const retired = device.lifecycle !== 'active'
  const online = !retired && device.status === 'online'
  return {
    title: `删除设备「${device.name}」？`,
    body: [
      retired
        ? '这台设备已退役：删除会彻底删除它的设备记录。'
        : online
          ? '这台设备正在线：删除会先吊销它的凭据、立即断开连接，再删除设备记录。'
          : '设备记录会被删除。',
      '删除后不可恢复，终端要再用必须重新激活。',
      device.slotId ? '它绑定的设备位会回到待安装，位置与配置保留。' : '',
    ]
      .filter(Boolean)
      .join(''),
    action: '删除设备',
  }
}

/** 删除设备位：连同位置、朝向删除并作废激活码（服务端软删除）；只是暂时不用应选「停用」 */
export function deleteSlotCopy(slot: Pick<DeviceSlot, 'name'>): DangerCopy {
  const lines = [
    '设备位连同它的位置、朝向一起删除，未用过的激活码一并作废，不再出现在列表里。',
    '只是暂时不用，可以选「停用设备位」。',
  ]
  return {
    title: `删除设备位「${slot.name}」？`,
    body: lines.join(''),
    lines,
    action: '删除设备位',
  }
}

/** 删除还绑着设备的设备位（B2-1）：一步完成——先退役设备，再删设备位，弹窗里写清后果 */
export function deleteSlotBoundCopy(
  slot: Pick<DeviceSlot, 'name'>,
  deviceName: string,
): DangerCopy {
  const lines = [
    `删除会先退役设备「${deviceName}」：吊销凭据、断开连接、未完成的指令作废。`,
    '设备记录保留为已退役，之后可以在设备页彻底删除。',
    '设备位连同位置、朝向和未用过的激活码一起删除，不可恢复。',
  ]
  return {
    title: `删除设备位「${slot.name}」？`,
    // R2 返工：正文拆成三条短句——退役什么、记录保留、位与码删掉
    // S6 返工二：三句以 lines 分条渲染，不再拼成一整段（390 宽下曾挤成 5 行）
    body: lines.join(''),
    lines,
    action: '退役并删除',
  }
}

// ── 配置期望 / 实际对账 ──

/** 后台设定的期望配置（目前对账音量与亮度两项） */
export interface DesiredConfig {
  volume: number | null
  brightness: number | null
}

// TODO(契约): desiredConfig / configStatus 已由第七件后端车道加到 Device 输出（0029，
// 可选字段，老终端不上报时缺省/为 null）。这里只做归一：未纳管（{}/缺失）一律 null，
// powerSchedule 不在后台对账展示范围内，不进 DesiredConfig。
export function desiredConfigOf(device: Device): DesiredConfig | null {
  const raw = device.desiredConfig
  if (!raw) return null
  const out: DesiredConfig = { volume: raw.volume ?? null, brightness: raw.brightness ?? null }
  return out.volume === null && out.brightness === null ? null : out
}

export type ConfigSyncState = 'synced' | 'syncing' | 'failed' | 'pending_online'

export const CONFIG_SYNC_LABEL: Record<ConfigSyncState, string> = {
  synced: '已生效',
  syncing: '同步中',
  failed: '失败',
  pending_online: '待上线同步',
}

/** 服务端直接给的对账结论（0029 服务端派生，有就优先用；pending_online 为 R7 新增枚举，老契约下不会出现） */
export function reportedConfigStatus(device: Device): ConfigSyncState | null {
  return (device.configStatus as ConfigSyncState | null | undefined) ?? null
}

const CONFIG_KINDS: readonly string[] = ['setVolume', 'setBrightness']
const INFLIGHT: readonly string[] = ['queued', 'delivered', 'acknowledged']
const FAILED: readonly string[] = ['failed', 'rejected', 'expired']

/** 指令记录（新在前）里与配置有关的事实：有没有在路上的、最近一条是不是失败收尾 */
export function configCommandFacts(commands: readonly Pick<DeviceCommand, 'kind' | 'status'>[]): {
  inflight: boolean
  failed: boolean
} {
  const rel = commands.filter((c) => CONFIG_KINDS.includes(c.kind))
  const inflight = rel.some((c) => INFLIGHT.includes(c.status))
  const latest = rel[0]
  return { inflight, failed: latest ? FAILED.includes(latest.status) : false }
}

export interface ConfigFacts {
  desired: DesiredConfig | null
  actualVolume: number | null
  actualBrightness: number | null
  inflight: boolean
  failed: boolean
  reported: ConfigSyncState | null
}

/**
 * 对账结论：服务端给了结论用服务端的；否则期望与实际比对——
 * 一致为已生效；不一致且最近一条配置指令失败收尾为失败；其余不一致算同步中
 * （指令在路上，或终端本地改过、等重连对账自动重下）。没有期望可比时返回 null（不显示）。
 */
export function configSyncState(f: ConfigFacts): ConfigSyncState | null {
  if (f.reported) return f.reported
  if (!f.desired) return null
  const mismatch =
    (f.desired.volume !== null && f.actualVolume !== f.desired.volume) ||
    (f.desired.brightness !== null && f.actualBrightness !== f.desired.brightness)
  if (!mismatch) return 'synced'
  if (f.failed && !f.inflight) return 'failed'
  return 'syncing'
}

/** 设备当前事实拼对账结论（指令事实由调用方按需补；列表只用服务端结论与期望/实际比对） */
export function deviceConfigState(
  device: Device,
  facts: { inflight: boolean; failed: boolean } = { inflight: false, failed: false },
): ConfigSyncState | null {
  return configSyncState({
    desired: desiredConfigOf(device),
    actualVolume: device.telemetry?.volume ?? null,
    actualBrightness: device.telemetry?.brightness ?? null,
    reported: reportedConfigStatus(device),
    ...facts,
  })
}

/**
 * 「去标注」点击去向（R14；F5 口径修正）：有所属空间 → 空间页并选中该设备位；
 * 没有所属空间时看项目里有没有空间：一个都没有才「先建空间」；
 * 项目已有空间 → 仍叫「去标注」，带设备位跳空间页选空间落位
 * （空间页收 ?slot= 会预选该设备位、未归属的位在任一空间的列表里都能选，
 * 用户切到目标空间后把位拖到底图上即归属该空间）。
 */
export function locateAction(
  slot: Pick<DeviceSlot, 'id' | 'projectId' | 'spaceId'>,
  projectSpaceCount: number,
):
  | { kind: 'locate'; search: { p: string; space: string; slot: string } }
  | { kind: 'pick-space'; search: { p: string; slot: string } }
  | { kind: 'create-space'; search: { p: string } } {
  if (slot.spaceId)
    return { kind: 'locate', search: { p: slot.projectId, space: slot.spaceId, slot: slot.id } }
  if (projectSpaceCount > 0)
    return { kind: 'pick-space', search: { p: slot.projectId, slot: slot.id } }
  return { kind: 'create-space', search: { p: slot.projectId } }
}

/** 列表关键列只露异常：配置同步失败 */
export function configAnomaly(device: Device): boolean {
  if (reportedConfigStatus(device) === 'failed') return true
  // 没有服务端结论时，只有「期望与实际不一致」且设备离线才提示——在线设备可能正在同步中
  const desired = desiredConfigOf(device)
  if (!desired) return false
  return deviceConfigState(device) === 'syncing' && device.status !== 'online'
}
