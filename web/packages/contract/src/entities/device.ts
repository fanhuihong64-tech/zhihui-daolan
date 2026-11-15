import { z } from 'zod'
import { auditFieldsSchema, idSchema, timestampSchema } from '../conventions/index.js'
import {
  assistTierSchema,
  deviceCapabilitiesSchema,
  deviceCommandKindSchema,
  deviceErrorInfoSchema,
  deviceHeartbeatPayloadSchema,
  deviceScreenSchema,
  setPowerScheduleParamsSchema,
} from '../device/index.js'
import { geoPointSchema, pixelPointSchema } from './common.js'

/**
 * 在线状态由服务端按最后在线时间计算：DEVICE_ONLINE_WINDOW_SECONDS 内有心跳为 online，
 * 超过为 offline，从未上报为 never。终端心跳经设备网关写入（M1）。
 */
export const DEVICE_ONLINE_WINDOW_SECONDS = 300

export const deviceStatusSchema = z
  .enum(['online', 'offline', 'never'])
  .meta({ description: 'online 在线；offline 离线；never 从未上线' })

export type DeviceStatus = z.infer<typeof deviceStatusSchema>

export const deviceLifecycleSchema = z
  .enum(['active', 'retired'])
  .meta({ description: 'active 在役；retired 已退役（解绑、凭据吊销）' })

export const deviceHealthSchema = z
  .enum(['unknown', 'ok', 'warning', 'critical'])
  .meta({ description: '健康规则的综合结论；unknown 表示还没有心跳' })

export type DeviceHealth = z.infer<typeof deviceHealthSchema>

/**
 * 期望配置（0029）：后台希望终端保持的持久设置，由配置类指令（setVolume/setBrightness/setPowerSchedule）
 * 写入，存设备位（换机继承）、无设备位的设备存设备自身。只带出现过的键；空对象 = 未纳管。
 */
export const deviceDesiredConfigSchema = z
  .object({
    volume: z.int().min(0).max(100).optional().meta({ description: '期望音量 0–100' }),
    brightness: z.int().min(0).max(100).optional().meta({ description: '期望亮度 0–100' }),
    powerSchedule: setPowerScheduleParamsSchema
      .optional()
      .meta({ description: '期望的定时开关机（空 rules = 取消）' }),
  })
  .meta({ id: 'DeviceDesiredConfig', title: '期望配置' })

export type DeviceDesiredConfig = z.infer<typeof deviceDesiredConfigSchema>

/**
 * 配置同步状态（0029，服务端按期望/实际/最近配置指令派生，不落库）：
 * synced 已生效；syncing 同步中（含期望未下发完、或实际已漂移待重连对账重推）；failed 最近一次配置指令失败，可重试。
 */
export const deviceConfigStatusSchema = z
  .enum(['synced', 'syncing', 'failed', 'pending_online'])
  .meta({ id: 'DeviceConfigStatus', title: '配置同步状态' })

export type DeviceConfigStatus = z.infer<typeof deviceConfigStatusSchema>

export const deviceHealthIssueSchema = z
  .object({
    code: z
      .string()
      .meta({ description: '规则标识，如 temperature_high、storage_low、reboot_loop' }),
    level: z.enum(['warning', 'critical']),
    message: z.string(),
  })
  .meta({ id: 'DeviceHealthIssue', title: '健康问题' })

export type DeviceHealthIssue = z.infer<typeof deviceHealthIssueSchema>

/** 设备：装在现场的一台终端（导览屏、指路机、拍照机……）。 */
export const deviceSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    projectId: idSchema,
    spaceId: idSchema.nullable().meta({ description: '摆放在哪个空间' }),
    name: z.string().min(1).max(100).meta({ description: '设备名称' }),
    model: z.string().max(100).nullable().meta({ description: '型号' }),
    serialNumber: z.string().max(100).nullable().meta({ description: '硬件序列号' }),
    assetTag: z.string().max(100).nullable().meta({ description: '资产编号（贴在机身的标签）' }),
    position: z
      .object({ pixel: pixelPointSchema, floor: z.int() })
      .nullable()
      .meta({ description: '在所在空间底图上的位置' }),
    geo: geoPointSchema.nullable().meta({ description: '设备上报或登记的 WGS-84 位置' }),
    status: deviceStatusSchema,
    lastSeenAt: timestampSchema.nullable().meta({ description: '最后在线时间' }),
    softwareVersion: z.string().max(64).nullable().meta({ description: '终端软件版本' }),
    contentVersion: z.string().max(64).nullable().meta({ description: '当前运行的内容版本' }),
    ipAddress: z.string().max(64).nullable().meta({ description: '最后上报的 IP 地址' }),
    os: z.string().max(200).nullable().meta({ description: '操作系统与主板' }),
    slotId: idSchema.nullable().meta({ description: '绑定的设备位；M1 之前登记的设备为 null' }),
    lifecycle: deviceLifecycleSchema,
    activatedAt: timestampSchema.nullable(),
    macAddress: z.string().max(32).nullable(),
    lastDisconnectedAt: timestampSchema.nullable().meta({ description: '最近一次长连接断开时间' }),
    health: deviceHealthSchema,
    healthIssues: z.array(deviceHealthIssueSchema),
    telemetry: deviceHeartbeatPayloadSchema.nullable().meta({ description: '最近一次心跳' }),
    capabilities: deviceCapabilitiesSchema.nullable().meta({
      description: '设备能力（摄像头、麦克风、扬声器、板卡），心跳或注册时上报；旧终端为 null',
    }),
    assistTier: assistTierSchema
      .nullable()
      .meta({ description: '能提供的最高求助档；没上报能力为 null（设备页显示「仅求助」）' }),
    desiredConfig: deviceDesiredConfigSchema
      .optional()
      .meta({ description: '期望配置（0029）：设备位的期望（无设备位时为设备自身）；未纳管为 {}' }),
    configStatus: deviceConfigStatusSchema
      .nullable()
      .optional()
      .meta({ description: '配置同步状态（0029）；没有期望配置时为 null' }),
  })
  .extend(auditFieldsSchema.shape)
  .meta({ id: 'Device', title: '设备' })

export type Device = z.infer<typeof deviceSchema>

/**
 * 按最后在线时间计算在线状态（服务端与测试共用）。
 * 长连接断开（lastDisconnectedAt 不早于 lastSeenAt）立即算离线；网关宕机没来得及报断开时靠在线窗口兜底。
 */
export function deviceStatusAt(
  lastSeenAt: Date | null,
  now: Date = new Date(),
  lastDisconnectedAt: Date | null = null,
): DeviceStatus {
  if (!lastSeenAt) return 'never'
  if (lastDisconnectedAt && lastDisconnectedAt.getTime() >= lastSeenAt.getTime()) return 'offline'
  return now.getTime() - lastSeenAt.getTime() <= DEVICE_ONLINE_WINDOW_SECONDS * 1000
    ? 'online'
    : 'offline'
}

// ── 设备位、激活码、凭据、会话、指令、心跳（M1）──

export const deviceSlotStatusSchema = z
  .enum(['pending', 'active', 'retired'])
  .meta({ description: 'pending 待安装（未绑定设备）；active 已绑定在役设备；retired 已停用' })

export const deviceOrientationSchema = z
  .enum(['landscape', 'portrait', 'auto'])
  .meta({ description: '屏幕朝向' })

/** 设备位：项目里一个要装终端的位置。配置的主人；换机不换配置。 */
/** 激活码形态：short = 后台发给终端的 6 位短码；long = 印在设备位标签上的 12 位长码 */
export const activationCodeFormatSchema = z.enum(['long', 'short']).meta({
  id: 'ActivationCodeFormat',
  title: '激活码形态',
  description: 'long 12 位标签码；short 6 位后台短码',
})

export type ActivationCodeFormat = z.infer<typeof activationCodeFormatSchema>

export const deviceSlotSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    projectId: idSchema,
    spaceId: idSchema.nullable(),
    name: z.string().min(1).max(100),
    position: z.object({ pixel: pixelPointSchema, floor: z.int() }).nullable(),
    heading: z
      .number()
      .min(0)
      .max(360)
      .nullable()
      .meta({ description: '屏幕朝向角（度，正北为 0，顺时针）' }),
    orientation: deviceOrientationSchema,
    screen: deviceScreenSchema
      .nullable()
      .meta({ description: '计划安装的屏幕规格（字号系数按对角线英寸取）' }),
    tags: z.array(z.string().min(1).max(32)).max(20),
    status: deviceSlotStatusSchema,
    deviceType: z
      .object({ id: idSchema, key: z.string(), name: z.string() })
      .meta({ description: '设备类型（平台目录）' }),
    currentDeviceId: idSchema.nullable(),
    activationCode: z
      .object({
        hint: z.string().meta({ description: '激活码末 4 位' }),
        format: activationCodeFormatSchema,
        expiresAt: timestampSchema,
        usedAt: timestampSchema.nullable(),
      })
      .nullable()
      .meta({ description: '当前有效激活码的提示（明文只在生成时返回一次）' }),
    desiredConfig: deviceDesiredConfigSchema
      .optional()
      .meta({ description: '期望配置（0029）：配置的主人，换机不换配置；未纳管为 {}' }),
    configStatus: deviceConfigStatusSchema
      .nullable()
      .optional()
      .meta({ description: '在役设备对期望配置的同步状态（0029）；没有在役设备或未纳管为 null' }),
  })
  .extend(auditFieldsSchema.shape)
  .meta({ id: 'DeviceSlot', title: '设备位' })

export type DeviceSlot = z.infer<typeof deviceSlotSchema>

/** 刚生成的激活码（含明文）：只出现在创建设备位、批量创建、重发激活码的响应里。 */
export const issuedActivationCodeSchema = z
  .object({
    slotId: idSchema,
    slotName: z.string(),
    code: z
      .string()
      .meta({ description: '激活码明文：short 展示为 XXX-XXX，long 展示为 XXXX-XXXX-XXXX' }),
    format: activationCodeFormatSchema,
    expiresAt: timestampSchema,
  })
  .meta({ id: 'IssuedActivationCode', title: '激活码（明文，仅此一次）' })

export type IssuedActivationCode = z.infer<typeof issuedActivationCodeSchema>

export const deviceCredentialSchema = z
  .object({
    id: idSchema,
    deviceId: idSchema,
    algorithm: z.enum(['ES256']),
    status: z.enum(['active', 'rotated', 'revoked']),
    issuedAt: timestampSchema,
    revokedAt: timestampSchema.nullable(),
  })
  .meta({ id: 'DeviceCredential', title: '设备凭据' })

export type DeviceCredential = z.infer<typeof deviceCredentialSchema>

/** 设备会话：此刻的长连接（来自网关路由表，不落库）。 */
export const deviceSessionSchema = z
  .object({
    deviceId: idSchema,
    online: z.boolean(),
    gatewayNode: z.string().nullable(),
  })
  .meta({ id: 'DeviceSession', title: '设备会话' })

export type DeviceSession = z.infer<typeof deviceSessionSchema>

export const deviceCommandStatusSchema = z
  .enum([
    'queued',
    'delivered',
    'acknowledged',
    'succeeded',
    'failed',
    'rejected',
    'expired',
    'cancelled',
  ])
  .meta({
    description:
      '状态只向前推进：queued → delivered → acknowledged → succeeded / failed / rejected；未完结前可 expired，queued 可 cancelled',
  })

export type DeviceCommandStatus = z.infer<typeof deviceCommandStatusSchema>

/** 已完结的指令状态 */
export const COMMAND_FINAL_STATUSES: readonly DeviceCommandStatus[] = [
  'succeeded',
  'failed',
  'rejected',
  'expired',
  'cancelled',
]

export const deviceCommandSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    deviceId: idSchema,
    kind: deviceCommandKindSchema,
    params: z.record(z.string(), z.unknown()),
    status: deviceCommandStatusSchema,
    createdAt: timestampSchema,
    createdBy: idSchema.nullable(),
    expiresAt: timestampSchema,
    deliveredAt: timestampSchema.nullable(),
    acknowledgedAt: timestampSchema.nullable(),
    completedAt: timestampSchema.nullable(),
    result: z.record(z.string(), z.unknown()).nullable(),
    error: deviceErrorInfoSchema.nullable(),
  })
  .meta({ id: 'DeviceCommand', title: '设备指令' })

export type DeviceCommand = z.infer<typeof deviceCommandSchema>

export const deviceHeartbeatSchema = z
  .object({
    deviceId: idSchema,
    receivedAt: timestampSchema,
    payload: deviceHeartbeatPayloadSchema,
    backfilled: z.boolean().meta({
      description: '终端重连后补报的离线期样本（receivedAt 为终端记录时间，已按时钟偏差校正）',
    }),
  })
  .meta({ id: 'DeviceHeartbeat', title: '心跳快照' })

export type DeviceHeartbeat = z.infer<typeof deviceHeartbeatSchema>
