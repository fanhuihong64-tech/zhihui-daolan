/**
 * 现场求助（docs/现场求助与通话.md）：终端求助 → 设备网关 → api 建求助单 → 后台任何页面弹窗响铃 → 接单 → 解决 / 误报。
 * 求助单全程审计；按项目配置通知接收人，60 秒无人接升级通知更多人。
 */
import { z } from 'zod'
import { idSchema, timestampSchema, versionSchema } from '../conventions/index.js'
import {
  type AssistHandling,
  type AssistReason,
  type AssistStatus,
  type AssistTier,
  assistHandlingSchema,
  assistReasonSchema,
  assistStatusSchema,
  assistTierSchema,
} from '../device/index.js'
import { pixelPointSchema } from './common.js'

export const assistReasonLabels: Record<AssistReason, string> = {
  unwell: '身体不适',
  directions: '问路',
  lost: '走失',
  other: '其他',
}

export const assistStatusLabels: Record<AssistStatus, string> = {
  pending: '待接',
  handling: '处理中',
  resolved: '已解决',
  false_alarm: '误报',
}

export const assistTierLabels: Record<AssistTier, string> = {
  video: '视频',
  voice: '语音',
  text: '文字',
  alarm: '仅报警',
}

export const assistHandlingLabels: Record<AssistHandling, string> = {
  video: '接听视频',
  voice: '接听语音',
  text: '回文字',
  onsite: '我去现场',
}

/** 设备页的能力标签：视频 / 语音 / 仅求助（文字与仅报警都只能求助，文字档还能收管理员回复） */
export function deviceAssistLabel(tier: AssistTier | null | undefined): '视频' | '语音' | '仅求助' {
  if (tier === 'video') return '视频'
  if (tier === 'voice') return '语音'
  return '仅求助'
}

/**
 * 状态机：待接 → 处理中（接单，四种方式之一）/ 误报；处理中 → 已解决 / 误报。已解决、误报是终态。
 * 待接时直接「回文字」或「我去现场」也算接单（先进处理中）。
 */
export const ASSIST_TRANSITIONS: Record<AssistStatus, readonly AssistStatus[]> = {
  pending: ['handling', 'false_alarm'],
  handling: ['resolved', 'false_alarm'],
  resolved: [],
  false_alarm: [],
}

export function canTransition(from: AssistStatus, to: AssistStatus): boolean {
  return ASSIST_TRANSITIONS[from].includes(to)
}

export const isAssistOpen = (status: AssistStatus) => status === 'pending' || status === 'handling'

export const assistReplySchema = z
  .object({
    id: idSchema,
    text: z.string(),
    at: timestampSchema,
    by: z.string().nullable().meta({ description: '回复人显示名' }),
    delivered: z.boolean().meta({ description: '发出时设备在线、网关已收到' }),
  })
  .meta({ id: 'AssistReply', title: '管理员文字回复' })

export const assistRequestSchema = z
  .object({
    id: idSchema,
    projectId: idSchema,
    projectName: z.string(),
    deviceId: idSchema,
    deviceName: z.string(),
    slotId: idSchema.nullable(),
    slotName: z.string().nullable(),
    spaceId: idSchema.nullable(),
    spaceName: z.string().nullable(),
    position: z
      .object({ pixel: pixelPointSchema, floor: z.int() })
      .nullable()
      .meta({ description: '设备位在底图上的位置（求助时的快照）' }),
    reason: assistReasonSchema,
    tier: assistTierSchema.meta({ description: '求助时终端能提供的档位' }),
    status: assistStatusSchema,
    raisedAt: timestampSchema.meta({ description: '游客按下的原始时间（终端时钟）' }),
    receivedAt: timestampSchema.meta({ description: '后台收到的时间；离线补发时晚于 raisedAt' }),
    queued: z.boolean().meta({ description: '断网排队后补发' }),
    presses: z.int().positive().meta({ description: '按压次数（60 秒内重复按合并进这张单）' }),
    lang: z.string().nullable(),
    handling: assistHandlingSchema.nullable(),
    handledBy: z
      .object({ userId: idSchema, name: z.string().nullable() })
      .nullable()
      .meta({ description: '接单人' }),
    acceptedAt: timestampSchema.nullable(),
    closedAt: timestampSchema.nullable(),
    responseSeconds: z
      .int()
      .nonnegative()
      .nullable()
      .meta({ description: '响应时长：接单（或直接标误报）减后台收到，秒' }),
    escalationLevel: z.int().min(0).meta({ description: '0 首批通知；1 起为超时升级次数' }),
    escalatedAt: timestampSchema.nullable(),
    note: z.string().nullable().meta({ description: '处理说明（解决、误报时填）' }),
    replies: z.array(assistReplySchema),
    version: versionSchema,
    updatedAt: timestampSchema,
  })
  .meta({ id: 'AssistRequest', title: '求助单' })

export type AssistRequest = z.infer<typeof assistRequestSchema>

export const assistStatsSchema = z
  .object({
    total: z.int().nonnegative(),
    byStatus: z.record(assistStatusSchema, z.int().nonnegative()),
    responded: z.int().nonnegative().meta({ description: '有响应时长的单数' }),
    avgResponseSeconds: z.number().nonnegative().nullable(),
    medianResponseSeconds: z.number().nonnegative().nullable(),
    p90ResponseSeconds: z.number().nonnegative().nullable(),
    escalated: z.int().nonnegative().meta({ description: '超时升级过的单数' }),
  })
  .meta({ id: 'AssistStats', title: '求助统计（按筛选条件）' })

export type AssistStats = z.infer<typeof assistStatsSchema>

/** 景区救援电话：数字、空格、+ - ( ) 与分机号 */
export const rescuePhoneSchema = z
  .string()
  .trim()
  .regex(/^[0-9+\-() ]{3,32}$/, '只能填数字、空格和 + - ( )，3–32 位')

export const assistRecipientSchema = z
  .object({
    userId: idSchema,
    name: z.string().nullable(),
    identifier: z.string().nullable().meta({ description: '手机号或邮箱（脱敏前的登录名）' }),
  })
  .meta({ id: 'AssistRecipient', title: '可选的通知接收人' })

export const assistSettingsSchema = z
  .object({
    projectId: idSchema,
    rescuePhone: z
      .string()
      .nullable()
      .meta({ description: '景区救援电话；随内容包下发，身体不适时与 120 同屏显示' }),
    primaryUserIds: z
      .array(idSchema)
      .meta({ description: '首批通知人；为空时通知本项目全部有 assist.request.handle 权限的成员' }),
    escalationUserIds: z
      .array(idSchema)
      .meta({ description: '60 秒无人接时追加通知的人；为空时追加通知全部有处理权限的成员' }),
    channels: z
      .array(z.string())
      .meta({ description: '启用的通知通道（inapp 站内；sms、wechat 只留接口，未接入）' }),
    candidates: z.array(assistRecipientSchema).meta({ description: '本项目有处理权限的成员' }),
    version: versionSchema,
    updatedAt: timestampSchema.nullable(),
  })
  .meta({ id: 'AssistSettings', title: '项目求助设置（救援电话、通知接收人）' })

export type AssistSettings = z.infer<typeof assistSettingsSchema>
