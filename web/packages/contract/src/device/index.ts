/**
 * 设备协议命名空间 `device.*`（M1，docs/历史/M1-实施计划.md §3）。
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
import { updateContentNoticeKindSchema, updateContentParamsSchema } from '../package/index.js'

export const DEVICE_NAMESPACE = 'device' as const

/** 协议版本：信封 v 字段。不兼容变更时 +1，网关同时支持新旧两版一个大版本周期。 */
export const DEVICE_PROTOCOL_VERSION = 1

/** 设备码 / 激活码字母表：去掉易混的 0 O 1 I，共 32 个字符（每位 5 bit）。 */
export const DEVICE_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
/** 设备码：6 位（展示为 XXX XXX），约 30 bit，10 分钟有效，终端到期前轮换、撞码重试。 */
export const DEVICE_CODE_LENGTH = 6
export const DEVICE_CODE_TTL_SECONDS = 600
/** 短激活码：6 位（展示为 XXX-XXX），后台发给终端当场输入；与设备码一样一位一位念得清。 */
export const SHORT_ACTIVATION_CODE_LENGTH = 6
/** 短激活码默认有效分钟数（只在前台口头念，过期重发即可）。 */
export const SHORT_ACTIVATION_CODE_DEFAULT_TTL_MINUTES = 30
/** 长激活码：12 位（展示为 XXXX-XXXX-XXXX），一次性，默认 90 天；印在旧标签上的码继续有效。 */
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

/** 激活码按 4 位分组展示（12 位长码）；6 位短码按 3 位分组。 */
export function formatActivationCode(code: string): string {
  const normalized = normalizeDeviceCode(code)
  const group = normalized.length === SHORT_ACTIVATION_CODE_LENGTH ? 3 : 4
  return normalized.replace(new RegExp(`(.{${group}})(?=.)`, 'g'), '$1-')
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

// ── 设备能力（现场求助与远程通话，docs/现场求助与通话.md）──

/** 摄像头来源：none 没有；builtin 内置（Camera2 前 / 后置）；external 系统认的外接（Camera2 EXTERNAL）；uvc 系统不认、走 UVC 兼容库 */
export const deviceCameraKindSchema = z
  .enum(['none', 'builtin', 'external', 'uvc'])
  .meta({ id: 'DeviceCameraKind', title: '摄像头来源' })

/** 麦克风来源：none 没有；builtin 内置或板载；usb USB 声卡 / USB 麦克风 */
export const deviceMicrophoneKindSchema = z
  .enum(['none', 'builtin', 'usb'])
  .meta({ id: 'DeviceMicrophoneKind', title: '麦克风来源' })

/** 求助能力档：视频 → 语音 → 文字（管理员回文字）→ 仅报警，按设备能力与当时网络逐级降 */
export const assistTierSchema = z
  .enum(['video', 'voice', 'text', 'alarm'])
  .meta({ id: 'AssistTier', title: '求助能力档' })

export type AssistTier = z.infer<typeof assistTierSchema>

export const deviceBoardSchema = z
  .object({
    soc: z.string().max(64).nullable().meta({
      description: 'SoC 型号（Build.SOC_MODEL / ro.board.platform），如 rk3568；读不到为 null',
    }),
    key: z
      .string()
      .max(64)
      .nullable()
      .meta({ description: '板卡兼容表命中的键（如 rk3568、allwinner-h616）；没命中为 null' }),
    name: z.string().max(100).nullable().meta({ description: '兼容表里的显示名' }),
    notes: z
      .array(z.string().max(200))
      .max(10)
      .meta({ description: '兼容表记录的注意事项（硬解、摄像头等），给后台排查用' }),
  })
  .meta({ id: 'DeviceBoard', title: '板卡识别结果' })

export const deviceCapabilitiesSchema = z
  .object({
    camera: deviceCameraKindSchema,
    cameraCount: z
      .int()
      .min(0)
      .max(16)
      .meta({ description: '可用摄像头个数（内置 + 外接 + UVC）' }),
    microphone: deviceMicrophoneKindSchema,
    speaker: z.boolean().meta({ description: '有可用的扬声器 / 音频输出' }),
    board: deviceBoardSchema,
    tier: assistTierSchema.meta({
      description: '按上面几项算出的最高求助档（assistTierFor）；终端发求助时可按当时网络再降',
    }),
    detectedAt: timestampSchema.meta({ description: '最近一次检测时间（开机、插拔 USB 时重测）' }),
  })
  .meta({ id: 'DeviceCapabilities', title: '设备能力（摄像头、麦克风、扬声器、板卡）' })

export type DeviceCapabilities = z.infer<typeof deviceCapabilitiesSchema>

/** 能力 → 最高求助档：摄像头 + 麦克风 + 扬声器 → 视频；麦克风 + 扬声器 → 语音；有屏能显示回复 → 文字。 */
export function assistTierFor(
  c: Pick<DeviceCapabilities, 'camera' | 'microphone' | 'speaker'>,
): AssistTier {
  const audio = c.microphone !== 'none' && c.speaker
  if (audio && c.camera !== 'none') return 'video'
  if (audio) return 'voice'
  return 'text'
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
    capabilities: deviceCapabilitiesSchema
      .nullable()
      .optional()
      .meta({ description: '设备能力（注册时的首次检测）；旧终端不带' }),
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
    deviceCode: z.string().meta({ description: '6 位设备码，显示在屏幕上' }),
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
      .min(SHORT_ACTIVATION_CODE_LENGTH)
      .max(20)
      .meta({ description: '6 位短码或 12 位长码；允许带空格与连字符，大小写不敏感' }),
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
  .enum([
    'hello',
    'heartbeat',
    'command',
    'command.ack',
    'auth.refresh',
    'event',
    'error',
    'assist.raise',
    'assist.ack',
    'assist.reply',
    'assist.signal',
    'rollout.notice',
  ])
  .meta({
    id: 'DeviceMessageType',
    title: '消息类型',
    description:
      'assist.raise 终端 → 网关：游客求助（含离线补发）；assist.ack 网关 → 终端：已受理与状态变化；assist.reply 网关 → 终端：管理员文字回复；assist.signal 双向：通话信令（WebRTC：响铃、SDP、ICE 候选、降级、挂断；后台浏览器 ↔ api ↔ 网关 ↔ 终端）；rollout.notice 网关 → 终端：有新内容正在更新（B3-5，旧 App 按未知类型忽略，不回执）',
  })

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
    capabilities: deviceCapabilitiesSchema.nullable().optional().meta({
      description: '设备能力；旧终端不带。api 收到后写进设备硬件信息（devices.capabilities）',
    }),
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
  .enum(['log', 'crash', 'peripheral', 'offlineSummary', 'usageBatch', 'rollout_notice_shown'])
  .meta({
    id: 'DeviceEventKind',
    title: '终端事件种类',
    description:
      'rollout_notice_shown：新 App 收到 rollout.notice 后回的「提示已显示」（data.rolloutId）；旧 App 不回，后台据此区分已送达与已显示',
  })

/** rollout_notice_shown 事件的 data：哪次下发的提示已在终端显示出来 */
export const deviceRolloutNoticeShownSchema = z
  .object({ rolloutId: idSchema })
  .meta({ id: 'DeviceRolloutNoticeShown', title: '更新提示已显示' })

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
    objectId: z.string().min(1).max(64).nullable().meta({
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

/** 网关关闭码（docs/历史/M1-实施计划.md §3.4）。 */
export const DEVICE_CLOSE_CODES = {
  protocolError: 4400,
  tokenInvalid: 4401,
  revoked: 4403,
  heartbeatTimeout: 4408,
  replaced: 4409,
  backpressure: 4429,
  serviceRestart: 1012,
} as const

// ── 现场求助（assist.*）──

/** 求助原因：身体不适、问路、走失、其他 */
export const assistReasonSchema = z
  .enum(['unwell', 'directions', 'lost', 'other'])
  .meta({ id: 'AssistReason', title: '求助原因' })

export type AssistReason = z.infer<typeof assistReasonSchema>

/** 求助单状态：pending 待接；handling 处理中；resolved 已解决；false_alarm 误报 */
export const assistStatusSchema = z
  .enum(['pending', 'handling', 'resolved', 'false_alarm'])
  .meta({ id: 'AssistStatus', title: '求助单状态' })

export type AssistStatus = z.infer<typeof assistStatusSchema>

/** 本地去重键：终端每次确认发出生成一个，断网排队、联网补发都带同一个；同设备同键只算一次 */
export const assistLocalIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,64}$/)
  .meta({ description: '终端本地去重键（8–64 位字母数字 _ -），补发时不变' })

export const assistRaisePayloadSchema = z
  .object({
    localId: assistLocalIdSchema,
    reason: assistReasonSchema,
    tier: assistTierSchema.meta({
      description: '这次求助能提供的档位（设备能力按当时网络降级后的结果）',
    }),
    raisedAt: timestampSchema.meta({
      description: '游客按下确认的原始时间（终端时钟）；离线补发也填当时的时间',
    }),
    queued: z.boolean().meta({ description: '是否断网排队后补发' }),
    lang: z
      .string()
      .max(35)
      .nullable()
      .meta({ description: '游客当时选的界面语种（BCP 47），管理员回文字时参考' }),
    capabilities: deviceCapabilitiesSchema.nullable(),
  })
  .meta({ id: 'AssistRaisePayload', title: '求助（终端 → 网关）' })

export type AssistRaisePayload = z.infer<typeof assistRaisePayloadSchema>

/** 处理方式：接听视频、接听语音、回文字、我去现场 */
export const assistHandlingSchema = z
  .enum(['video', 'voice', 'text', 'onsite'])
  .meta({ id: 'AssistHandling', title: '处理方式' })

export type AssistHandling = z.infer<typeof assistHandlingSchema>

export const assistAckPayloadSchema = z
  .object({
    localId: assistLocalIdSchema.meta({
      description: '对应求助的本地去重键（合并的重复按压回各自的键）',
    }),
    requestId: idSchema,
    status: assistStatusSchema,
    handling: assistHandlingSchema.nullable(),
    merged: z.boolean().meta({ description: '这次按压被合并进 60 秒内的同一张求助单' }),
    at: timestampSchema,
  })
  .meta({
    id: 'AssistAckPayload',
    title: '求助已受理 / 状态变化（网关 → 终端）',
    description:
      '收到求助后立即回一次（status = pending，终端据此显示「已通知管理员，请在原地稍候」并清掉本地排队）；之后接单、解决、标为误报时各推一次',
  })

export const assistReplyPayloadSchema = z
  .object({
    requestId: idSchema,
    localId: assistLocalIdSchema,
    replyId: idSchema,
    text: z.string().min(1).max(500),
    at: timestampSchema,
  })
  .meta({ id: 'AssistReplyPayload', title: '管理员文字回复（网关 → 终端）' })

export const assistSignalKindSchema = z
  .enum(['ring', 'offer', 'answer', 'candidate', 'degrade', 'hangup'])
  .meta({
    id: 'AssistSignalKind',
    title: '通话信令种类',
    description:
      'ring 响铃（只由 api 发给终端，data 带 ICE 服务器）；offer / answer 会话描述；candidate ICE 候选；degrade 弱网降为语音（双方停发视频，不重新协商）；hangup 挂断',
  })

/** ICE 服务器（STUN / TURN）。TURN 用 TURN REST 短期凭据：username = 过期时间戳:主体，credential = HMAC-SHA1 的 base64 */
export const assistIceServerSchema = z
  .object({
    urls: z.array(z.string().min(1).max(300)).min(1).max(8),
    username: z.string().max(200).optional(),
    credential: z.string().max(200).optional(),
  })
  .meta({ id: 'AssistIceServer', title: 'ICE 服务器' })

export const assistSignalPayloadSchema = z
  .object({
    requestId: idSchema,
    callId: idSchema.meta({
      description: '一次通话一个 ID（后台发起时生成）；同一张单可以挂断后再打',
    }),
    kind: assistSignalKindSchema,
    media: z.enum(['video', 'voice']).meta({ description: '通话媒体' }),
    data: z.record(z.string(), z.unknown()).nullable().meta({
      description:
        'ring：{ iceServers: AssistIceServer[], ttlSeconds }；offer / answer：{ type, sdp }；candidate：{ candidate, sdpMid, sdpMLineIndex }；degrade：{ reason }；hangup：{ reason } 或 null',
    }),
  })
  .meta({
    id: 'AssistSignalPayload',
    title: '通话信令',
    description:
      '网关只做最少校验后原样转发；api 校验租户、求助单与接单人后再转给对端（后台浏览器经实时通道，终端经网关）',
  })

export type AssistSignalKind = z.infer<typeof assistSignalKindSchema>
export type AssistIceServer = z.infer<typeof assistIceServerSchema>
export type AssistSignalPayload = z.infer<typeof assistSignalPayloadSchema>

/**
 * 下发开始提示（B3-5）：网关 → 终端，下发一开始就发给全部目标（含还没轮到的后批），
 * 终端在任何页面先显示「有新内容正在更新」。旧 App 解不出这个 type，按未知消息忽略、不回执。
 * batch 从 0 起（第 1 批 = 0）；expectedStartAt 只在定时下发时有值。
 */
export const rolloutNoticePayloadSchema = z
  .object({
    rolloutId: idSchema,
    releaseSeq: z.int().positive(),
    versionLabel: z.string().min(1).max(32),
    kind: updateContentNoticeKindSchema,
    estimatedBytes: z.int().nonnegative(),
    batch: z.int().nonnegative(),
    expectedStartAt: timestampSchema.nullable(),
    title: z.string().min(1).max(20),
    quiet: z.boolean(),
  })
  .meta({ id: 'RolloutNoticePayload', title: '下发开始提示' })

export type RolloutNoticePayload = z.infer<typeof rolloutNoticePayloadSchema>

/** 一条信令最多多大（SDP 带视频时约 5–10 KB），网关与 api 都按它拦 */
export const ASSIST_SIGNAL_MAX_BYTES = 32 * 1024

/** 同一台设备 60 秒内重复按只算一次（合并进同一张未关闭的求助单） */
export const ASSIST_DEDUP_SECONDS = 60
/** 待接超过 60 秒没人接 → 升级通知更多人 */
export const ASSIST_ESCALATE_SECONDS = 60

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
  RolloutNoticePayload: rolloutNoticePayloadSchema,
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
  RolloutNoticeShown: deviceRolloutNoticeShownSchema,
  UsageEventType: deviceUsageEventTypeSchema,
  UsageEvent: deviceUsageEventSchema,
  UsageBatch: deviceUsageBatchSchema,
  CameraKind: deviceCameraKindSchema,
  MicrophoneKind: deviceMicrophoneKindSchema,
  Board: deviceBoardSchema,
  Capabilities: deviceCapabilitiesSchema,
  AssistTier: assistTierSchema,
  AssistReason: assistReasonSchema,
  AssistStatus: assistStatusSchema,
  AssistHandling: assistHandlingSchema,
  AssistRaisePayload: assistRaisePayloadSchema,
  AssistAckPayload: assistAckPayloadSchema,
  AssistReplyPayload: assistReplyPayloadSchema,
  AssistSignalKind: assistSignalKindSchema,
  AssistIceServer: assistIceServerSchema,
  AssistSignalPayload: assistSignalPayloadSchema,
} as const

// ── 网关 ⇄ api 内部消息（Redis），不进生成物，但两端按同一结构读写 ──

/** 网关写入上行流 zj:dev:up 的条目种类（assist = 求助，data 为 AssistRaisePayload；signal = 通话信令，data 为 AssistSignalPayload）。 */
export const UPLINK_KINDS = [
  'online',
  'offline',
  'heartbeat',
  'ack',
  'event',
  'assist',
  'signal',
] as const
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
