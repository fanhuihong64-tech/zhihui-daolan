/**
 * 设备协议命名空间 `device.*`（M1，docs/M1-实施计划.md §3）。
 *
 * 两部分：
 * - 匿名期 HTTP（注册、轮询、激活、换令牌）的请求与响应体：同时是 oRPC 接口 deviceAuth.* 的入参出参；
 * - 长连接（网关 WebSocket）消息：统一信封 + 每种消息的 payload。
 *
 * deviceSchemas 里的每一项都会由 tools/codegen 导出 JSON Schema，再生成 Go（网关 internal/protocol）
 * 与 Kotlin（安卓 core/generated/protocol）类型。两端不手写协议结构。
 * 生成器只支持协议用到的子集：对象、string / number / integer / boolean、枚举、数组、可空、$ref；
 * 不要在这里用联合类型（除 nullable 外）或 record 以外的映射。
 */

import { z } from 'zod'
import { idSchema, timestampSchema } from '../conventions/index.js'
import { updateContentParamsSchema } from '../package/index.js'

export const DEVICE_NAMESPACE = 'device' as const

/** 协议版本：信封 v 字段。不兼容变更时 +1，网关同时支持新旧两版一个大版本周期。 */
export const DEVICE_PROTOCOL_VERSION = 1

/** 设备码 / 激活码字母表：去掉易混的 0 O 1 I，共 32 个字符（每位 5 bit）。 */
export const DEVICE_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
/** 设备码：8 位，约 40 bit，10 分钟有效，终端到期前轮换。 */
export const DEVICE_CODE_LENGTH = 8
export const DEVICE_CODE_TTL_SECONDS = 600
/** 激活码：12 位（展示为 XXXX-XXXX-XXXX），约 60 bit，一次性，默认 90 天。 */
export const ACTIVATION_CODE_LENGTH = 12
export const ACTIVATION_CODE_DEFAULT_TTL_DAYS = 90
/** 访问令牌有效期（秒）与换令牌时间戳允许的偏差（秒）。 */
export const DEVICE_TOKEN_TTL_SECONDS = 3600
export const DEVICE_TOKEN_CLOCK_SKEW_SECONDS = 300
/** 长轮询单轮最长等待（秒）。 */
export const DEVICE_POLL_MAX_WAIT_SECONDS = 25
/** 换令牌签名原文的前缀（域分隔，防止签名被挪作他用）。 */
export const DEVICE_TOKEN_SIGNING_PREFIX = 'zhijing-device-token'

/** 凭据轮换签名原文的前缀（与换令牌分开，签名不能互相挪用）。 */
export const DEVICE_ROTATE_SIGNING_PREFIX = 'zhijing-device-rotate'

/** 终端定期轮换凭据的周期（天）；收到 rotateCredentials 指令时立即轮换。 */
export const DEVICE_CREDENTIAL_ROTATE_DAYS = 30

/** 规范化用户输入的码：去空格与连字符、转大写。 */
export function normalizeDeviceCode(input: string): string {
  return input.replace(/[\s-]/g, '').toUpperCase()
}

/** 激活码按 4 位分组展示。 */
export function formatActivationCode(code: string): string {
  return normalizeDeviceCode(code).replace(/(.{4})(?=.)/g, '$1-')
}

export function isWellFormedCode(code: string, length: number): boolean {
  if (code.length !== length) return false
  for (const ch of code) if (!DEVICE_CODE_ALPHABET.includes(ch)) return false
  return true
}

/**
 * 凭据轮换签名原文（UTF-8）：旧私钥与新私钥各签一次同一原文——旧签名证明是这台终端，新签名证明终端确实持有新私钥。
 */
export function deviceRotateSigningInput(input: {
  deviceId: string
  credentialId: string
  timestamp: string
  nonce: string
  newPublicKey: { algorithm: string; spki: string }
}): string {
  return [
    DEVICE_ROTATE_SIGNING_PREFIX,
    input.deviceId,
    input.credentialId,
    input.timestamp,
    input.nonce,
    input.newPublicKey.algorithm,
    input.newPublicKey.spki,
  ].join('\n')
}

/** 换令牌签名原文（UTF-8）。终端用设备私钥（ES256）签名，api 用登记的公钥验签。 */
export function deviceTokenSigningInput(input: {
  deviceId: string
  credentialId: string
  timestamp: string
  nonce: string
}): string {
  return [
    DEVICE_TOKEN_SIGNING_PREFIX,
    input.deviceId,
    input.credentialId,
    input.timestamp,
    input.nonce,
  ].join('\n')
}

// ── 匿名期 HTTP ─────────────────────────────────────────────

export const deviceScreenSchema = z
  .object({
    widthPx: z.int().positive().max(16384),
    heightPx: z.int().positive().max(16384),
    densityDpi: z.int().positive().max(2000).nullable(),
    diagonalInches: z.number().positive().max(300).nullable(),
  })
  .meta({ id: 'DeviceScreen', title: '屏幕规格' })

export const deviceHardwareSchema = z
  .object({
    fingerprint: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .meta({
        description: '硬件指纹：序列号、ANDROID_ID、主网卡 MAC 拼接后的 SHA-256（小写十六进制）',
      }),
    model: z.string().min(1).max(100).meta({ description: '型号（Build.MODEL）' }),
    manufacturer: z.string().max(100).nullable(),
    serialNumber: z.string().max(100).nullable(),
    macAddress: z.string().max(32).nullable(),
    osVersion: z.string().max(100).meta({ description: '系统版本与主板，如 Android 11 / RK3568' }),
    appVersion: z.string().max(64),
    screen: deviceScreenSchema,
  })
  .meta({ id: 'DeviceHardware', title: '硬件信息' })

export const devicePublicKeySchema = z
  .object({
    algorithm: z.enum(['ES256']).meta({ description: 'ECDSA P-256 + SHA-256' }),
    spki: z
      .string()
      .min(80)
      .max(400)
      .meta({ description: '公钥 SubjectPublicKeyInfo（DER）的 base64' }),
  })
  .meta({ id: 'DevicePublicKey', title: '设备公钥' })

export const deviceRegisterRequestSchema = z
  .object({
    hardware: deviceHardwareSchema,
    publicKey: devicePublicKeySchema,
  })
  .meta({ id: 'DeviceRegisterRequest', title: '终端注册' })

export const deviceRegisterResponseSchema = z
  .object({
    registrationId: idSchema,
    pollToken: z
      .string()
      .meta({ description: '只给这台终端的轮询凭证（只返回这一次，终端本地保存）' }),
    deviceCode: z.string().meta({ description: '8 位设备码，显示在屏幕上' }),
    expiresAt: timestampSchema,
    claimUrl: z
      .string()
      .nullable()
      .meta({ description: '二维码内容：后台认领页，未配置后台地址时为 null' }),
    pollWaitSeconds: z.int().meta({ description: '建议的长轮询等待秒数' }),
  })
  .meta({ id: 'DeviceRegisterResponse', title: '注册结果' })

export const deviceRegistrationStateSchema = z
  .enum(['pending', 'activated', 'expired', 'superseded'])
  .meta({
    description:
      'pending 等待认领；activated 已激活；expired 设备码过期（重新注册换码）；superseded 被同一终端的新注册取代',
  })

export const deviceActivationSchema = z
  .object({
    deviceId: idSchema,
    credentialId: idSchema,
    tenantId: idSchema,
    projectId: idSchema,
    projectName: z.string(),
    slotId: idSchema,
    slotName: z.string(),
    gatewayUrl: z
      .string()
      .nullable()
      .meta({ description: '设备网关 WebSocket 地址；为 null 时用 api 同域 /v1/device/connect' }),
  })
  .meta({ id: 'DeviceActivation', title: '激活结果' })

export type DeviceActivation = z.infer<typeof deviceActivationSchema>

export const devicePollRequestSchema = z
  .object({
    registrationId: idSchema,
    pollToken: z.string().min(16).max(128),
    waitSeconds: z
      .int()
      .min(0)
      .max(DEVICE_POLL_MAX_WAIT_SECONDS)
      .default(DEVICE_POLL_MAX_WAIT_SECONDS),
  })
  .meta({ id: 'DevicePollRequest', title: '轮询激活状态' })

export const devicePollResponseSchema = z
  .object({
    state: deviceRegistrationStateSchema,
    activation: deviceActivationSchema.nullable(),
  })
  .meta({ id: 'DevicePollResponse', title: '激活状态' })

export const deviceActivateRequestSchema = z
  .object({
    registrationId: idSchema,
    pollToken: z.string().min(16).max(128),
    activationCode: z
      .string()
      .min(ACTIVATION_CODE_LENGTH)
      .max(20)
      .meta({ description: '允许带空格与连字符，大小写不敏感' }),
  })
  .meta({ id: 'DeviceActivateRequest', title: '用激活码激活' })

export const deviceTokenRequestSchema = z
  .object({
    deviceId: idSchema,
    credentialId: idSchema,
    timestamp: timestampSchema.meta({
      description: '终端当前 UTC 时间，与服务器偏差不得超过 300 秒',
    }),
    nonce: z
      .string()
      .regex(/^[A-Za-z0-9_-]{16,64}$/)
      .meta({ description: '一次性随机串，10 分钟内不得重复' }),
    signature: z
      .string()
      .min(40)
      .max(200)
      .meta({ description: '对签名原文的 ES256 签名（DER）的 base64' }),
  })
  .meta({ id: 'DeviceTokenRequest', title: '换访问令牌' })

export const deviceTokenResponseSchema = z
  .object({
    accessToken: z.string(),
    expiresAt: timestampSchema,
    gatewayUrl: z.string().nullable(),
    serverTime: timestampSchema,
  })
  .meta({ id: 'DeviceTokenResponse', title: '访问令牌' })

export const deviceRotateRequestSchema = z
  .object({
    deviceId: idSchema,
    credentialId: idSchema.meta({ description: '当前（旧）凭据 ID' }),
    timestamp: timestampSchema.meta({
      description: '终端当前 UTC 时间，与服务器偏差不得超过 300 秒',
    }),
    nonce: z
      .string()
      .regex(/^[A-Za-z0-9_-]{16,64}$/)
      .meta({ description: '一次性随机串，10 分钟内不得重复' }),
    newPublicKey: devicePublicKeySchema,
    signature: z
      .string()
      .min(40)
      .max(200)
      .meta({ description: '旧私钥对轮换签名原文的 ES256 签名（DER）的 base64' }),
    newSignature: z
      .string()
      .min(40)
      .max(200)
      .meta({ description: '新私钥对同一原文的签名（证明持有新私钥）' }),
  })
  .meta({ id: 'DeviceRotateRequest', title: '轮换设备凭据' })

export const deviceRotateResponseSchema = z
  .object({
    credentialId: idSchema.meta({ description: '新凭据 ID；旧凭据已吊销' }),
    rotatedAt: timestampSchema,
    serverTime: timestampSchema,
  })
  .meta({ id: 'DeviceRotateResponse', title: '新凭据' })

export const deviceContentStateSchema = z.enum(['none', 'current', 'update', 'waiting']).meta({
  id: 'DeviceContentState',
  title: '内容是否最新',
  description:
    'none：没有面向本机的下发；current：已是期望版本；update：应更新，commandId 是为本机（重新）下发的 updateContent 指令、params 是它的参数；waiting：有面向本机的下发但还没轮到本机（排队批次、下发已暂停，或上次失败需后台重试）',
})

export const deviceContentTriggerSchema = z.enum(['command', 'boot', 'reconnect']).meta({
  id: 'DeviceContentTrigger',
  title: '查询期望版本的起因',
  description:
    'command：收到「刷新内容」指令（会把上次失败的本机目标重新下发）；boot / reconnect：开机、重连后的例行对账（只补发进行中且指令已失效的、或本机内容与已完成版本不一致的）',
})

export const deviceContentDesiredRequestSchema = z
  .object({
    /** 设备访问令牌（与连网关用的同一个） */
    accessToken: z.string().min(16).max(4096),
    /** 终端当前内容哈希；还没有内容为 null */
    contentHash: z.string().max(128).nullable(),
    trigger: deviceContentTriggerSchema.default('reconnect'),
  })
  .meta({ id: 'DeviceContentDesiredRequest', title: '查询本机应有的内容版本' })

export const deviceContentDesiredResponseSchema = z
  .object({
    state: deviceContentStateSchema,
    releaseId: idSchema.nullable(),
    releaseSeq: z.int().positive().nullable(),
    contentHash: z.string().nullable(),
    rolloutId: idSchema.nullable(),
    commandId: idSchema.nullable().meta({
      description:
        'state = update 时为承载这次更新的 updateContent 指令 ID：网关也会推同一条指令，终端按指令 ID 去重，回执都记在这条指令上',
    }),
    params: z
      .record(z.string(), z.unknown())
      .nullable()
      .meta({ description: 'state = update 时为 updateContent 参数（签名下载地址按本机生成）' }),
  })
  .meta({ id: 'DeviceContentDesiredResponse', title: '本机应有的内容版本' })

// ── 长连接消息 ─────────────────────────────────────────────

export const deviceMessageTypeSchema = z
  .enum(['hello', 'heartbeat', 'command', 'command.ack', 'auth.refresh', 'event', 'error'])
  .meta({ id: 'DeviceMessageType', title: '消息类型' })

export type DeviceMessageType = z.infer<typeof deviceMessageTypeSchema>

/** 信封：payload 按 type 解码为对应结构。 */
export const deviceEnvelopeSchema = z
  .object({
    v: z.int().meta({ description: '协议版本，当前为 1' }),
    id: idSchema.meta({ description: '消息 ID（UUIDv7），接收方据此去重' }),
    type: deviceMessageTypeSchema,
    ts: timestampSchema,
    payload: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'DeviceEnvelope', title: '长连接消息信封' })

export const deviceHelloSchema = z
  .object({
    sessionId: z.string(),
    serverTime: timestampSchema,
    heartbeatSeconds: z.int().positive(),
    tokenExpiresAt: timestampSchema,
  })
  .meta({ id: 'DeviceHello', title: '连接建立' })

export const deviceNetworkTypeSchema = z
  .enum(['ethernet', 'wifi', 'cellular', 'unknown'])
  .meta({ id: 'DeviceNetworkType', title: '联网方式' })

export const deviceHeartbeatPayloadSchema = z
  .object({
    seq: z.int().nonnegative(),
    uptimeSeconds: z.int().nonnegative(),
    network: z
      .object({
        type: deviceNetworkTypeSchema,
        signal: z.int().min(0).max(100).nullable().meta({ description: '信号强度 0–100' }),
        ip: z.string().max(64).nullable(),
      })
      .meta({ id: 'DeviceNetwork', title: '网络' }),
    storageTotalMb: z.int().nonnegative().nullable(),
    storageFreeMb: z.int().nonnegative().nullable(),
    memoryTotalMb: z.int().nonnegative().nullable(),
    memoryFreeMb: z.int().nonnegative().nullable(),
    cpuPercent: z.number().min(0).max(100).nullable(),
    temperatureC: z.number().min(-40).max(150).nullable(),
    volume: z.int().min(0).max(100).nullable(),
    brightness: z.int().min(0).max(100).nullable(),
    screenOn: z.boolean().nullable(),
    appVersion: z.string().max(64),
    contentVersion: z.string().max(64).nullable(),
    clockSkewMs: z
      .int()
      .nullable()
      .meta({ description: '终端时间减服务器时间（毫秒），按 hello.serverTime 估算' }),
  })
  .meta({ id: 'DeviceHeartbeatPayload', title: '心跳' })

export type DeviceHeartbeatPayload = z.infer<typeof deviceHeartbeatPayloadSchema>

export const deviceCommandKindSchema = z
  .enum([
    'reboot',
    'screenshot',
    'setVolume',
    'setBrightness',
    'setPowerSchedule',
    'refreshContent',
    'updateContent',
    'screenOff',
    'screenOn',
    'rotateCredentials',
  ])
  .meta({ id: 'DeviceCommandKind', title: '指令种类' })

export type DeviceCommandKind = z.infer<typeof deviceCommandKindSchema>

export const setVolumeParamsSchema = z
  .object({ level: z.int().min(0).max(100) })
  .meta({ id: 'SetVolumeParams', title: '调音量' })
export const setBrightnessParamsSchema = z
  .object({ level: z.int().min(0).max(100) })
  .meta({ id: 'SetBrightnessParams', title: '调亮度' })
export const screenshotParamsSchema = z
  .object({
    maxWidth: z.int().min(160).max(3840).default(1280),
    uploadUrl: z
      .string()
      .nullable()
      .default(null)
      .meta({ description: '截图上传地址（PUT，签名限时）；为 null 时随回执 result 内联小图' }),
  })
  .meta({ id: 'ScreenshotParams', title: '截屏' })
export const powerScheduleRuleSchema = z
  .object({
    days: z
      .array(z.int().min(1).max(7))
      .min(1)
      .max(7)
      .meta({ description: 'ISO 星期：1 周一 … 7 周日' }),
    on: z
      .string()
      .regex(/^\d{2}:\d{2}$/)
      .meta({ description: '开机时间 HH:mm（项目时区）' }),
    off: z
      .string()
      .regex(/^\d{2}:\d{2}$/)
      .meta({ description: '关机时间 HH:mm（项目时区）' }),
  })
  .meta({ id: 'PowerScheduleRule', title: '开关机规则' })
export const setPowerScheduleParamsSchema = z
  .object({
    timezone: z.string().min(1).max(64),
    rules: z
      .array(powerScheduleRuleSchema)
      .max(14)
      .meta({ description: '空数组表示取消定时开关机' }),
  })
  .meta({ id: 'SetPowerScheduleParams', title: '定时开关机' })
const emptyParams = (id: string, title: string) => z.object({}).meta({ id, title })

/** 每种指令的参数结构；api 创建指令时按种类校验，终端按种类解码。 */
export const commandParamsSchemas = {
  reboot: emptyParams('RebootParams', '重启'),
  screenshot: screenshotParamsSchema,
  setVolume: setVolumeParamsSchema,
  setBrightness: setBrightnessParamsSchema,
  setPowerSchedule: setPowerScheduleParamsSchema,
  refreshContent: emptyParams('RefreshContentParams', '刷新内容'),
  updateContent: updateContentParamsSchema,
  screenOff: emptyParams('ScreenOffParams', '关屏'),
  screenOn: emptyParams('ScreenOnParams', '开屏'),
  rotateCredentials: emptyParams('RotateCredentialsParams', '轮换凭据'),
} as const satisfies Record<DeviceCommandKind, z.ZodType>

/** 指令默认有效期（秒）：超时未完结即 expired。 */
export const COMMAND_DEFAULT_TTL_SECONDS: Record<DeviceCommandKind, number> = {
  reboot: 600,
  screenshot: 120,
  setVolume: 600,
  setBrightness: 600,
  setPowerSchedule: 86_400,
  refreshContent: 3600,
  // 发布下发：离线终端 7 天内上线都会补发
  updateContent: 7 * 86_400,
  screenOff: 600,
  screenOn: 600,
  rotateCredentials: 86_400,
}

export const deviceCommandPayloadSchema = z
  .object({
    commandId: idSchema,
    kind: deviceCommandKindSchema,
    params: z.record(z.string(), z.unknown()),
    issuedAt: timestampSchema,
    expiresAt: timestampSchema,
  })
  .meta({ id: 'DeviceCommandPayload', title: '指令' })

export const deviceCommandPhaseSchema = z
  .enum(['received', 'progress', 'succeeded', 'failed', 'rejected'])
  .meta({
    id: 'DeviceCommandPhase',
    title: '回执阶段',
    description:
      'progress：长任务（更新内容）的中间进度，result 带进度，可多次；不改变指令的完结状态',
  })

export const deviceErrorInfoSchema = z
  .object({ code: z.string().max(64), message: z.string().max(500) })
  .meta({ id: 'DeviceErrorInfo', title: '错误' })

export const deviceCommandAckSchema = z
  .object({
    commandId: idSchema,
    phase: deviceCommandPhaseSchema,
    error: deviceErrorInfoSchema.nullable(),
    result: z.record(z.string(), z.unknown()).nullable(),
  })
  .meta({ id: 'DeviceCommandAck', title: '指令回执' })

export const deviceAuthRefreshSchema = z
  .object({ token: z.string() })
  .meta({ id: 'DeviceAuthRefresh', title: '在线续期令牌' })

export const deviceEventKindSchema = z
  .enum(['log', 'crash', 'peripheral', 'offlineSummary', 'usageBatch'])
  .meta({ id: 'DeviceEventKind', title: '终端事件种类' })

export const deviceEventPayloadSchema = z
  .object({
    kind: deviceEventKindSchema,
    level: z.enum(['info', 'warn', 'error']),
    message: z.string().max(2000),
    data: z.record(z.string(), z.unknown()).nullable(),
  })
  .meta({ id: 'DeviceEventPayload', title: '终端事件' })

/** 离线心跳补报单次最多带的样本数（按 5 分钟一条约 24 小时；更早的终端自行丢弃并计入 dropped）。 */
export const DEVICE_OFFLINE_SAMPLES_MAX = 288

export const deviceOfflineSampleSchema = z
  .object({
    at: timestampSchema.meta({ description: '终端记录这条样本的时间（终端时钟）' }),
    heartbeat: deviceHeartbeatPayloadSchema,
  })
  .meta({ id: 'DeviceOfflineSample', title: '离线期心跳样本' })

export const deviceOfflineSummarySchema = z
  .object({
    offlineFrom: timestampSchema.meta({ description: '与服务器失联的开始时间（终端时钟）' }),
    offlineTo: timestampSchema.meta({ description: '重连成功的时间（终端时钟）' }),
    samples: z.array(deviceOfflineSampleSchema).max(DEVICE_OFFLINE_SAMPLES_MAX),
    dropped: z
      .int()
      .nonnegative()
      .meta({ description: '超出上限被终端丢弃的样本数（从最旧的丢）' }),
    reboots: z
      .int()
      .nonnegative()
      .nullable()
      .meta({ description: '离线期间重启次数；不知道为 null' }),
  })
  .meta({
    id: 'DeviceOfflineSummary',
    title: '离线心跳补报',
    description:
      '终端重连后以事件（kind = offlineSummary，data 为本结构）补交离线期的心跳摘要；只入历史，不触发健康规则、不改在线状态',
  })

export type DeviceOfflineSummary = z.infer<typeof deviceOfflineSummarySchema>

/** 互动事件单批最多条数；另有字节上限（终端按序列化大小切批，见 USAGE_BATCH_BYTES_MAX）。 */
export const USAGE_BATCH_MAX = 500
/** 互动事件单批序列化字节上限：网关单帧上限 256 KB，留足信封余量后定为 128 KB。 */
export const USAGE_BATCH_BYTES_MAX = 131072

export const deviceUsageEventTypeSchema = z
  .enum([
    'session.started',
    'session.ended',
    'poi.opened',
    'narration.played',
    'route.generated',
    'language.changed',
    'qr.handoff',
    'notice.opened',
    'assist.requested',
  ])
  .meta({ id: 'DeviceUsageEventType', title: '互动事件种类（数据统计）' })

export const deviceUsageEventSchema = z
  .object({
    id: idSchema.meta({ description: '事件 ID（UUIDv7），服务端据此去重，重发不重复计数' }),
    type: deviceUsageEventTypeSchema,
    sessionId: idSchema.meta({ description: '会话 ID（UUIDv7，终端在会话开始时生成）' }),
    lang: z.string().min(1).max(16).meta({ description: '事件发生时终端的界面语言' }),
    releaseSeq: z
      .int()
      .nonnegative()
      .nullable()
      .meta({ description: '终端当前内容包的发布序号；尚无内容包时为 null' }),
    occurredAt: timestampSchema.meta({ description: '事件发生时间（UTC，终端时钟）' }),
    objectId: z
      .string()
      .min(1)
      .max(64)
      .nullable()
      .meta({
        description:
          '对象 ID：poi.opened / narration.played / route.generated 为点位 ID，notice.opened 为公告 ID，其余为 null',
      }),
    durationMs: z
      .int()
      .nonnegative()
      .nullable()
      .meta({ description: '仅 session.ended：本次会话时长（毫秒）' }),
    completed: z
      .boolean()
      .nullable()
      .meta({ description: '仅 narration.played：是否听完（播到结尾为 true，中途停为 false）' }),
    toLang: z
      .string()
      .min(1)
      .max(16)
      .nullable()
      .meta({ description: '仅 language.changed：切换到的新语言（切换前语言记在本条 lang）' }),
  })
  .meta({
    id: 'DeviceUsageEvent',
    title: '终端互动事件',
    description:
      '匿名统计事件：不含任何个人信息（不拍照、不录音、不记录扫码人身份）。设备与设备位由服务端按网关连接身份补，不信终端自报。',
  })
export type DeviceUsageEvent = z.infer<typeof deviceUsageEventSchema>

export const deviceUsageBatchSchema = z
  .object({
    events: z.array(deviceUsageEventSchema).min(1).max(USAGE_BATCH_MAX),
  })
  .meta({
    id: 'DeviceUsageBatch',
    title: '终端互动事件批量上报',
    description:
      '终端离线攒批、联网后以事件（kind = usageBatch，data 为本结构）上报；终端切批同时受条数（500）与序列化字节（128 KB）双上限约束。服务端按事件 ID 幂等入库，终端发送成功即可出队。',
  })
export type DeviceUsageBatch = z.infer<typeof deviceUsageBatchSchema>

export const deviceErrorPayloadSchema = deviceErrorInfoSchema
  .extend({ closeCode: z.int().nullable() })
  .meta({ id: 'DeviceErrorPayload', title: '网关错误' })

/** 网关关闭码（docs/M1-实施计划.md §3.4）。 */
export const DEVICE_CLOSE_CODES = {
  protocolError: 4400,
  tokenInvalid: 4401,
  revoked: 4403,
  heartbeatTimeout: 4408,
  replaced: 4409,
  backpressure: 4429,
  serviceRestart: 1012,
} as const

/** 设备协议 JSON Schema 清单（codegen 读取，生成 Go 与 Kotlin 类型）。 */
export const deviceSchemas = {
  Envelope: deviceEnvelopeSchema,
  MessageType: deviceMessageTypeSchema,
  Hello: deviceHelloSchema,
  HeartbeatPayload: deviceHeartbeatPayloadSchema,
  CommandKind: deviceCommandKindSchema,
  CommandPayload: deviceCommandPayloadSchema,
  CommandPhase: deviceCommandPhaseSchema,
  CommandAck: deviceCommandAckSchema,
  AuthRefresh: deviceAuthRefreshSchema,
  EventPayload: deviceEventPayloadSchema,
  ErrorPayload: deviceErrorPayloadSchema,
  RebootParams: commandParamsSchemas.reboot,
  ScreenshotParams: screenshotParamsSchema,
  SetVolumeParams: setVolumeParamsSchema,
  SetBrightnessParams: setBrightnessParamsSchema,
  SetPowerScheduleParams: setPowerScheduleParamsSchema,
  RegisterRequest: deviceRegisterRequestSchema,
  RegisterResponse: deviceRegisterResponseSchema,
  PollRequest: devicePollRequestSchema,
  PollResponse: devicePollResponseSchema,
  ActivateRequest: deviceActivateRequestSchema,
  TokenRequest: deviceTokenRequestSchema,
  TokenResponse: deviceTokenResponseSchema,
  RotateRequest: deviceRotateRequestSchema,
  RotateResponse: deviceRotateResponseSchema,
  ContentState: deviceContentStateSchema,
  ContentDesiredRequest: deviceContentDesiredRequestSchema,
  ContentDesiredResponse: deviceContentDesiredResponseSchema,
  ContentTrigger: deviceContentTriggerSchema,
  OfflineSample: deviceOfflineSampleSchema,
  OfflineSummary: deviceOfflineSummarySchema,
  UsageEventType: deviceUsageEventTypeSchema,
  UsageEvent: deviceUsageEventSchema,
  UsageBatch: deviceUsageBatchSchema,
} as const

// ── 网关 ⇄ api 内部消息（Redis），不进生成物，但两端按同一结构读写 ──

/** 网关写入上行流 zj:dev:up 的条目种类。 */
export const UPLINK_KINDS = ['online', 'offline', 'heartbeat', 'ack', 'event'] as const
export type UplinkKind = (typeof UPLINK_KINDS)[number]

/** Redis 键与频道（网关与 api 共用）。 */
export const DEVICE_REDIS_KEYS = {
  uplinkStream: 'zj:dev:up',
  uplinkGroup: 'api',
  route: (deviceId: string) => `zj:dev:route:${deviceId}`,
  revoked: (credentialId: string) => `zj:dev:revoked:${credentialId}`,
  nodeChannel: (nodeId: string) => `zj:gw:${nodeId}`,
} as const

/** 路由 TTL（秒）：心跳续期，网关宕机后自动过期。 */
export const DEVICE_ROUTE_TTL_SECONDS = 90
