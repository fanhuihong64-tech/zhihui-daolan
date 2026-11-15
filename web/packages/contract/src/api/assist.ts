/**
 * 现场求助接口（docs/现场求助与通话.md）。求助单由终端经设备网关上行创建，后台只读与处理：
 * 接单（接听视频 / 接听语音 / 回文字 / 我去现场）、回文字、标为已解决、标为误报；项目设置里配救援电话与通知接收人。
 * 读与处理：assist.request.handle；设置：assist.settings.manage。数据范围按项目。
 * 通话（WebRTC）：后台经 signal 发信令给终端，终端的信令经实时通道（kind = signal）只推给接单人；ice-servers 发短期 TURN 凭据。
 */
import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  expectedVersionSchema,
  idSchema,
  timestampSchema,
} from '../conventions/index.js'
import {
  ASSIST_SIGNAL_MAX_BYTES,
  assistHandlingSchema,
  assistIceServerSchema,
  assistSignalKindSchema,
  assistSignalPayloadSchema,
  assistStatusSchema,
} from '../device/index.js'
import {
  assistRequestSchema,
  assistSettingsSchema,
  assistStatsSchema,
  rescuePhoneSchema,
} from '../entities/assist.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

const filterInput = z.object({
  projectId: idSchema.optional().meta({ description: '只看某个项目' }),
  deviceId: idSchema.optional().meta({ description: '只看某台设备' }),
  status: assistStatusSchema.optional(),
  from: timestampSchema.optional().meta({ description: '收到时间下限（含）' }),
  to: timestampSchema.optional().meta({ description: '收到时间上限（不含）' }),
})

const byId = z.object({ id: idSchema })
const noteInput = z.string().trim().max(500).optional()

const requestErrors = errorsFor('ASSIST_REQUEST_NOT_FOUND', 'ASSIST_TRANSITION_INVALID')

/** 后台发的信令：不能发 ring（响铃只由接单时的 api 发）；整条按 ASSIST_SIGNAL_MAX_BYTES 拦 */
const signalInput = byId
  .extend({
    callId: assistSignalPayloadSchema.shape.callId,
    kind: assistSignalKindSchema.exclude(['ring']),
    media: assistSignalPayloadSchema.shape.media,
    data: assistSignalPayloadSchema.shape.data,
  })
  .refine(
    (v) =>
      new TextEncoder().encode(JSON.stringify(v.data ?? null)).length <= ASSIST_SIGNAL_MAX_BYTES,
    {
      message: `信令过大（上限 ${ASSIST_SIGNAL_MAX_BYTES} 字节）`,
      path: ['data'],
    },
  )

/** 通话用的 ICE 服务器与凭据有效期 */
export const assistIceConfigSchema = z
  .object({
    iceServers: z.array(assistIceServerSchema).max(8),
    ttlSeconds: z.int().positive().meta({ description: 'TURN 短期凭据有效秒数（到期前重取）' }),
  })
  .meta({ id: 'AssistIceConfig', title: '通话 ICE 服务器' })

export const assist = {
  list: base
    .meta({ permission: 'assist.request.handle' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/assist/requests`,
      summary: '求助记录',
      description: '按收到时间倒序，游标分页；可按项目、设备、状态、时间筛选。只含能看的项目。',
      tags: ['assist'],
    })
    .errors(errorsFor('INVALID_CURSOR'))
    .input(cursorPageInputSchema.extend(filterInput.shape))
    .output(
      cursorPageSchema(assistRequestSchema).meta({
        id: 'AssistRequestPage',
        title: '求助记录（一页）',
      }),
    ),

  active: base
    .meta({ permission: 'assist.request.handle' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/assist/active`,
      summary: '进行中的求助',
      description:
        '待接与处理中的求助单（最多 50 条，待接在前、越早越前）。后台外壳据此弹窗响铃；实时事件 assist.request.* 到达时重取。',
      tags: ['assist'],
    })
    .input(z.object({}).optional())
    .output(z.array(assistRequestSchema)),

  get: base
    .meta({ permission: 'assist.request.handle' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/assist/requests/{id}`,
      summary: '求助单详情',
      tags: ['assist'],
    })
    .errors(errorsFor('ASSIST_REQUEST_NOT_FOUND'))
    .input(byId)
    .output(assistRequestSchema),

  stats: base
    .meta({ permission: 'assist.request.handle' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/assist/stats`,
      summary: '求助统计',
      description:
        '按与列表相同的筛选条件统计：各状态单数、响应时长（接单或直接标误报 − 后台收到）的平均、中位、P90，升级过的单数。',
      tags: ['assist'],
    })
    .input(filterInput)
    .output(assistStatsSchema),

  accept: base
    .meta({ permission: 'assist.request.handle', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/assist/requests/{id}/accept`,
      summary: '接单',
      description:
        '待接 → 处理中，记接单人与方式（接听视频、接听语音、回文字、我去现场）并通知终端。接听视频 / 语音在阶段 2 接入通话前只记录方式、给终端发响铃信令占位。已被别人接单时返回 ASSIST_TRANSITION_INVALID。',
      tags: ['assist'],
    })
    .errors(requestErrors)
    .input(byId.extend({ handling: assistHandlingSchema }))
    .output(assistRequestSchema),

  reply: base
    .meta({ permission: 'assist.request.handle', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/assist/requests/{id}/reply`,
      summary: '回文字',
      description:
        '给终端发一条文字（听障游客看屏幕）。待接时回文字同时算接单（方式 = 回文字）。已关闭的单不能再回。',
      tags: ['assist'],
    })
    .errors(requestErrors)
    .input(byId.extend({ text: z.string().trim().min(1).max(500) }))
    .output(assistRequestSchema),

  resolve: base
    .meta({ permission: 'assist.request.handle', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/assist/requests/{id}/resolve`,
      summary: '标为已解决',
      tags: ['assist'],
    })
    .errors(requestErrors)
    .input(byId.extend({ note: noteInput }))
    .output(assistRequestSchema),

  markFalseAlarm: base
    .meta({ permission: 'assist.request.handle', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/assist/requests/{id}/false-alarm`,
      summary: '标为误报',
      description: '待接或处理中都可以标；待接时直接标误报也计入响应时长。',
      tags: ['assist'],
    })
    .errors(requestErrors)
    .input(byId.extend({ note: noteInput }))
    .output(assistRequestSchema),

  signal: base
    .meta({ permission: 'assist.request.handle', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/assist/requests/{id}/signal`,
      summary: '发通话信令',
      description:
        '后台浏览器 → 终端：offer / answer / candidate / degrade / hangup（不能发 ring）。只有这张单的接单人、单子处理中且方式为接听视频或语音时才能发，否则 ASSIST_CALL_FORBIDDEN。delivered = 终端此刻在线、已交给网关。',
      tags: ['assist'],
    })
    .errors(errorsFor('ASSIST_REQUEST_NOT_FOUND', 'ASSIST_CALL_FORBIDDEN'))
    .input(signalInput)
    .output(
      z
        .object({ delivered: z.boolean() })
        .meta({ id: 'AssistSignalResult', title: '信令投递结果' }),
    ),

  iceServers: base
    .meta({ permission: 'assist.request.handle' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/assist/ice-servers`,
      summary: '通话 ICE 服务器',
      description:
        'STUN 与 TURN 地址；TURN 用 TURN REST 短期凭据（username = 过期时间戳:用户 ID，credential = base64(HMAC-SHA1(共享密钥, username))）。未配置 TURN 时只返回 STUN 或空数组。',
      tags: ['assist'],
    })
    .input(z.object({}).optional())
    .output(assistIceConfigSchema),

  settings: base
    .meta({ permission: 'assist.request.handle' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/assist-settings`,
      summary: '项目求助设置',
      description: '景区救援电话、首批与升级通知人、可选的接收人（本项目有处理权限的成员）。',
      tags: ['assist'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema }))
    .output(assistSettingsSchema),

  saveSettings: base
    .meta({ permission: 'assist.settings.manage', idempotent: true })
    .route({
      method: 'PUT',
      path: `${API_PREFIX}/projects/{projectId}/assist-settings`,
      summary: '保存项目求助设置',
      description:
        '救援电话随下一次发布进内容包（manifest.assist），终端身体不适时与 120 同屏显示、断网时常显。接收人必须有处理权限且能看这个项目。',
      tags: ['assist'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'VERSION_CONFLICT', 'ASSIST_RECIPIENT_INVALID'))
    .input(
      z.object({
        projectId: idSchema,
        rescuePhone: rescuePhoneSchema.nullable(),
        primaryUserIds: z.array(idSchema).max(50),
        escalationUserIds: z.array(idSchema).max(50),
        expectedVersion: expectedVersionSchema.optional(),
      }),
    )
    .output(assistSettingsSchema),
}
