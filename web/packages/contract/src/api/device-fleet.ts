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
  deviceActivateRequestSchema,
  deviceCommandKindSchema,
  deviceContentDesiredRequestSchema,
  deviceContentDesiredResponseSchema,
  deviceHardwareSchema,
  devicePollRequestSchema,
  devicePollResponseSchema,
  deviceRegisterRequestSchema,
  deviceRegisterResponseSchema,
  deviceRotateRequestSchema,
  deviceRotateResponseSchema,
  deviceScreenSchema,
  deviceTokenRequestSchema,
  deviceTokenResponseSchema,
  SHORT_ACTIVATION_CODE_DEFAULT_TTL_MINUTES,
} from '../device/index.js'
import { pixelPointSchema } from '../entities/common.js'
import {
  activationCodeFormatSchema,
  deviceCommandSchema,
  deviceCommandStatusSchema,
  deviceHeartbeatSchema,
  deviceOrientationSchema,
  deviceSchema,
  deviceSessionSchema,
  deviceSlotSchema,
  deviceSlotStatusSchema,
  issuedActivationCodeSchema,
} from '../entities/device.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

/**
 * 设备闭环（M1，docs/历史/M1-实施计划.md §3、§7）：设备位与激活码、设备认领、指令，以及终端匿名期接口。
 * 设备列表与详情仍在 api/device.ts。
 */

const slotFields = {
  spaceId: idSchema.nullable().optional(),
  position: z.object({ pixel: pixelPointSchema, floor: z.int() }).nullable().optional(),
  heading: z.number().min(0).max(360).nullable().optional(),
  orientation: deviceOrientationSchema.optional(),
  screen: deviceScreenSchema.nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
  deviceTypeId: idSchema.optional().meta({ description: '设备类型；不传为「导览屏」' }),
}

const slotName = z.string().trim().min(1).max(100)
const codeTtlDays = z
  .int()
  .min(1)
  .max(365)
  .optional()
  .meta({ description: '激活码有效天数，默认 90' })

export const slotWithCodeSchema = z
  .object({ slot: deviceSlotSchema, activationCode: issuedActivationCodeSchema })
  .meta({ id: 'DeviceSlotWithCode', title: '设备位与激活码' })

export const deviceSlot = {
  list: base
    .meta({ permission: 'device.slot.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/device-slots`,
      summary: '设备位列表',
      tags: ['device'],
    })
    .errors(errorsFor('INVALID_CURSOR'))
    .input(
      cursorPageInputSchema.extend({
        projectId: idSchema.optional(),
        status: deviceSlotStatusSchema.optional(),
        deviceTypeId: idSchema.optional(),
      }),
    )
    .output(
      cursorPageSchema(deviceSlotSchema).meta({
        id: 'DeviceSlotPage',
        title: '设备位列表（一页）',
      }),
    ),

  get: base
    .meta({ permission: 'device.slot.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/device-slots/{id}`,
      summary: '设备位详情',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_SLOT_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(deviceSlotSchema),

  create: base
    .meta({ permission: 'device.slot.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-slots`,
      summary: '新建设备位',
      description: '同时生成激活码；明文只在本次响应里出现。',
      tags: ['device'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'SPACE_NOT_FOUND', 'DEVICE_TYPE_NOT_FOUND'))
    .input(
      z.object({
        projectId: idSchema,
        name: slotName,
        activationCodeTtlDays: codeTtlDays,
        ...slotFields,
      }),
    )
    .output(slotWithCodeSchema),

  createBatch: base
    .meta({ permission: 'device.slot.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-slots/batch`,
      summary: '批量新建设备位',
      description:
        '按名称列表，或「前缀 + 起始序号 + 数量」生成，一次最多 200 个；返回每个设备位的激活码明文，用于打印标签与导出。',
      tags: ['device'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'SPACE_NOT_FOUND', 'DEVICE_TYPE_NOT_FOUND'))
    .input(
      z
        .object({
          projectId: idSchema,
          spaceId: idSchema.nullable().optional(),
          names: z.array(slotName).min(1).max(200).optional(),
          prefix: z.string().trim().min(1).max(80).optional(),
          start: z.int().min(0).max(99_999).default(1),
          count: z.int().min(1).max(200).optional(),
          orientation: deviceOrientationSchema.optional(),
          screen: deviceScreenSchema.nullable().optional(),
          tags: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
          deviceTypeId: idSchema.optional(),
          activationCodeTtlDays: codeTtlDays,
        })
        .refine((v) => (v.names ? !v.prefix && !v.count : Boolean(v.prefix && v.count)), {
          message: '给出 names，或同时给出 prefix 与 count',
        }),
    )
    .output(z.object({ items: z.array(slotWithCodeSchema) })),

  update: base
    .meta({ permission: 'device.slot.manage', idempotent: true })
    .route({
      method: 'PATCH',
      path: `${API_PREFIX}/device-slots/{id}`,
      summary: '修改设备位',
      tags: ['device'],
    })
    .errors(
      errorsFor(
        'DEVICE_SLOT_NOT_FOUND',
        'SPACE_NOT_FOUND',
        'VERSION_CONFLICT',
        'DEVICE_TYPE_NOT_FOUND',
      ),
    )
    .input(
      z.object({
        id: idSchema,
        expectedVersion: expectedVersionSchema,
        name: slotName.optional(),
        ...slotFields,
      }),
    )
    .output(deviceSlotSchema),

  suggestName: base
    .meta({ permission: 'device.slot.read', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-slots/suggest-name`,
      summary: '按命名规则给新设备位起名',
      description:
        '「<项目简称>-<位置名>-<类型名>-<两位序号>」（规则在平台总控可配）。位置名取所选底图位置最近的点位名，或用调用方给的 location；序号取同名前缀下一个空号。',
      tags: ['device'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'DEVICE_TYPE_NOT_FOUND'))
    .input(
      z.object({
        projectId: idSchema,
        deviceTypeId: idSchema.optional(),
        spaceId: idSchema.nullable().optional(),
        pixel: pixelPointSchema.nullable().optional(),
        location: z.string().trim().max(40).optional(),
        count: z.int().min(1).max(200).default(1),
      }),
    )
    .output(
      z
        .object({
          names: z.array(z.string()),
          location: z.string().meta({ description: '用到的位置名（可能为空）' }),
          nearestPoi: z.object({ id: idSchema, name: z.string() }).nullable(),
          pattern: z.string(),
          projectShortName: z.string(),
          typeName: z.string(),
          startSeq: z.int(),
        })
        .meta({ id: 'DeviceSlotNameSuggestion', title: '设备位建议名称' }),
    ),

  place: base
    .meta({ permission: 'device.slot.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-slots/place`,
      summary: '批量设定设备位位置（「您在这里」）',
      description: '空间编辑器里拖动设备位后一次提交；逐个按版本号校验，任何一个冲突则整批不生效。',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_SLOT_NOT_FOUND', 'SPACE_NOT_FOUND', 'VERSION_CONFLICT'))
    .input(
      z.object({
        items: z
          .array(
            z.object({
              id: idSchema,
              expectedVersion: expectedVersionSchema,
              spaceId: idSchema,
              pixel: pixelPointSchema,
              floor: z.int().default(0),
            }),
          )
          .min(1)
          .max(200),
      }),
    )
    .output(z.object({ items: z.array(deviceSlotSchema) })),

  reissueCode: base
    .meta({ permission: 'device.slot.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-slots/{id}/activation-code`,
      summary: '重发激活码',
      description:
        '作废旧码并生成新码；也用于换机（终端输入新码即绑定到该设备位，旧设备自动退役）。format = short 发 6 位短码（按分钟有效），默认 long 发 12 位长码。',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_SLOT_NOT_FOUND'))
    .input(
      z.object({
        id: idSchema,
        activationCodeTtlDays: codeTtlDays,
        format: activationCodeFormatSchema.default('long').meta({
          description: 'short：6 位短码，只作废旧短码；long：12 位长码（默认，作废全部未用旧码）',
        }),
        activationCodeTtlMinutes: z
          .int()
          .min(5)
          .max(1440)
          .default(SHORT_ACTIVATION_CODE_DEFAULT_TTL_MINUTES)
          .meta({ description: '仅 format = short：短码有效分钟数，默认 30' }),
      }),
    )
    .output(issuedActivationCodeSchema),

  voidCode: base
    .meta({ permission: 'device.slot.manage', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/device-slots/{id}/activation-code`,
      summary: '作废激活码',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_SLOT_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(deviceSlotSchema),

  claim: base
    .meta({ permission: 'device.unit.activate', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-slots/claim`,
      summary: '用设备码认领终端',
      description:
        '路径 A：输入终端屏幕上的 6 位设备码，绑定到已有设备位（slotId）或当场新建（newSlot）。设备位已有在役设备时需 replace=true（换机）。',
      tags: ['device'],
    })
    .errors(
      errorsFor(
        'DEVICE_CODE_INVALID',
        'DEVICE_SLOT_NOT_FOUND',
        'DEVICE_SLOT_OCCUPIED',
        'DEVICE_QUOTA_EXCEEDED',
        'PROJECT_NOT_FOUND',
        'SPACE_NOT_FOUND',
      ),
    )
    .input(
      z
        .object({
          deviceCode: z.string().min(6).max(16),
          slotId: idSchema.optional(),
          newSlot: z
            .object({
              projectId: idSchema,
              name: slotName,
              spaceId: idSchema.nullable().optional(),
              position: z
                .object({ pixel: pixelPointSchema, floor: z.int() })
                .nullable()
                .optional()
                .meta({ description: '当场落位（0029）：认领弹窗里在底图上点选的位置' }),
              heading: z
                .number()
                .min(0)
                .max(360)
                .nullable()
                .optional()
                .meta({ description: '屏幕朝向角（0029）；与 position 一起在认领时选定' }),
            })
            .optional(),
          replace: z.boolean().default(false),
        })
        .refine((v) => Boolean(v.slotId) !== Boolean(v.newSlot), {
          message: 'slotId 与 newSlot 二选一',
        }),
    )
    .output(deviceSchema),

  retire: base
    .meta({ permission: 'device.slot.manage', idempotent: true, stepUp: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-slots/{id}/retire`,
      summary: '停用设备位',
      description: '作废激活码；在役设备一并退役。',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_SLOT_NOT_FOUND', 'STEP_UP_REQUIRED'))
    .input(z.object({ id: idSchema }))
    .output(deviceSlotSchema),

  delete: base
    .meta({ permission: 'device.slot.manage', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/device-slots/{id}`,
      summary: '删除设备位',
      description:
        '软删除（可由管理员恢复口径同其他实体）；有在役设备绑定时默认拒绝（DEVICE_SLOT_OCCUPIED）。传 retireBoundDevice=true 时同事务先退役绑定设备（吊销凭据、未执行指令作废）再删设备位，一步完成；带标记且确实绑着在役设备时，额外要求 device.unit.retire 权限与有效期内二次验证（与单独退役同口径），不满足分别返回 PERMISSION_DENIED / STEP_UP_REQUIRED 且零写入。删除事务内会复核绑定设备与权限预检时一致，不一致返回 DEVICE_SLOT_BINDING_CHANGED 且零写入。未用激活码一并作废。',
      tags: ['device'],
    })
    .errors(
      errorsFor(
        'DEVICE_SLOT_NOT_FOUND',
        'DEVICE_SLOT_OCCUPIED',
        'DEVICE_SLOT_BINDING_CHANGED',
        'PERMISSION_DENIED',
        'STEP_UP_REQUIRED',
      ),
    )
    .input(z.object({ id: idSchema, retireBoundDevice: z.boolean().optional() }))
    .output(z.object({ id: idSchema })),
}

export const deviceCommand = {
  create: base
    .meta({ permission: 'device.command.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/devices/{deviceId}/commands`,
      summary: '下发指令',
      description:
        '重启、开关屏、定时开关机还需要 device.unit.reboot，截屏还需要 device.unit.screenshot。设备离线时排队，上线后补发。',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_NOT_FOUND', 'DEVICE_RETIRED', 'INVALID_COMMAND_PARAMS'))
    .input(
      z.object({
        deviceId: idSchema,
        kind: deviceCommandKindSchema,
        params: z.record(z.string(), z.unknown()).default({}),
        ttlSeconds: z
          .int()
          .min(10)
          .max(7 * 86_400)
          .optional(),
      }),
    )
    .output(deviceCommandSchema),

  list: base
    .meta({ permission: 'device.command.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/devices/{deviceId}/commands`,
      summary: '设备指令记录',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_NOT_FOUND', 'INVALID_CURSOR'))
    .input(
      cursorPageInputSchema.extend({
        deviceId: idSchema,
        status: deviceCommandStatusSchema.optional(),
      }),
    )
    .output(
      cursorPageSchema(deviceCommandSchema).meta({
        id: 'DeviceCommandPage',
        title: '指令记录（一页）',
      }),
    ),

  get: base
    .meta({ permission: 'device.command.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/device-commands/{id}`,
      summary: '指令详情',
      tags: ['device'],
    })
    .errors(errorsFor('COMMAND_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(deviceCommandSchema),

  createBatch: base
    .meta({ permission: 'device.command.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-commands/batch`,
      summary: '批量下发指令',
      description:
        '一次请求给多台设备各建一条指令，按设备分别返回结果（某台失败不影响其他台）；权限要求同单台下发。',
      tags: ['device'],
    })
    .errors(errorsFor('INVALID_COMMAND_PARAMS'))
    .input(
      z.object({
        deviceIds: z.array(idSchema).min(1).max(200),
        kind: deviceCommandKindSchema,
        params: z.record(z.string(), z.unknown()).default({}),
        ttlSeconds: z
          .int()
          .min(10)
          .max(7 * 86_400)
          .optional(),
      }),
    )
    .output(
      z
        .object({
          items: z.array(
            z
              .object({
                deviceId: idSchema,
                command: deviceCommandSchema.nullable(),
                error: z.object({ code: z.string(), message: z.string() }).nullable(),
              })
              .meta({ id: 'DeviceCommandBatchItem', title: '一台设备的下发结果' }),
          ),
        })
        .meta({ id: 'DeviceCommandBatch', title: '批量下发结果' }),
    ),

  screenshot: base
    .meta({ permission: 'device.command.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/device-commands/{id}/screenshot`,
      summary: '截屏原图地址',
      description:
        '终端经签名地址上传的原图，返回 10 分钟有效的查看地址；没有原图（旧终端内联小图、上传失败）时 url 为 null。',
      tags: ['device'],
    })
    .errors(errorsFor('COMMAND_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(
      z
        .object({
          url: z.string().nullable(),
          expiresAt: timestampSchema.nullable(),
          objectKey: z.string().nullable(),
          bytes: z.int().nonnegative().nullable(),
        })
        .meta({ id: 'DeviceScreenshot', title: '截屏原图' }),
    ),

  cancel: base
    .meta({ permission: 'device.command.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-commands/{id}/cancel`,
      summary: '取消排队中的指令',
      tags: ['device'],
    })
    .errors(errorsFor('COMMAND_NOT_FOUND', 'COMMAND_NOT_CANCELLABLE'))
    .input(z.object({ id: idSchema }))
    .output(deviceCommandSchema),
}

/** 终端匿名期接口：无需登录，全部按 IP、硬件指纹、注册限流。 */
export const deviceAuth = {
  register: base
    .meta({ public: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-auth/register`,
      summary: '终端注册（领取设备码）',
      description: '同一硬件指纹 + 公钥再次注册会取代旧注册（设备码轮换）。',
      tags: ['device-auth'],
    })
    .input(deviceRegisterRequestSchema)
    .output(deviceRegisterResponseSchema),

  poll: base
    .meta({ public: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-auth/poll`,
      summary: '长轮询激活状态',
      tags: ['device-auth'],
    })
    .errors(errorsFor('DEVICE_REGISTRATION_INVALID'))
    .input(devicePollRequestSchema)
    .output(devicePollResponseSchema),

  activate: base
    .meta({ public: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-auth/activate`,
      summary: '用激活码激活',
      tags: ['device-auth'],
    })
    .errors(
      errorsFor('DEVICE_REGISTRATION_INVALID', 'ACTIVATION_CODE_INVALID', 'DEVICE_QUOTA_EXCEEDED'),
    )
    .input(deviceActivateRequestSchema)
    .output(devicePollResponseSchema),

  token: base
    .meta({ public: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-auth/token`,
      summary: '设备签名换访问令牌',
      tags: ['device-auth'],
    })
    .errors(
      errorsFor(
        'DEVICE_AUTH_FAILED',
        'DEVICE_CLOCK_SKEW',
        'DEVICE_CREDENTIAL_REVOKED',
        'DEVICE_RETIRED',
      ),
    )
    .input(deviceTokenRequestSchema)
    .output(deviceTokenResponseSchema),

  rotate: base
    .meta({ public: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-auth/rotate`,
      summary: '轮换设备凭据',
      description:
        '旧私钥签名证明身份、新私钥签名证明持有新密钥；成功后原子换成新凭据，旧凭据立即吊销并通知网关（在线会话用新令牌续期即可，不断线）。',
      tags: ['device-auth'],
    })
    .errors(
      errorsFor(
        'DEVICE_AUTH_FAILED',
        'DEVICE_CLOCK_SKEW',
        'DEVICE_CREDENTIAL_REVOKED',
        'DEVICE_RETIRED',
      ),
    )
    .input(deviceRotateRequestSchema)
    .output(deviceRotateResponseSchema),

  content: base
    .meta({ public: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-auth/content`,
      summary: '本机应有的内容版本',
      description:
        '按面向本机的最新一次下发（进行中、已暂停或已完成；回滚也是一次下发）算期望版本；与终端当前内容不一致时返回 updateContent 参数。终端收到「刷新内容」、开机与重连后调用。',
      tags: ['device-auth'],
    })
    .errors(errorsFor('DEVICE_AUTH_FAILED'))
    .input(deviceContentDesiredRequestSchema)
    .output(deviceContentDesiredResponseSchema),
}

/** 设备详情页的附加接口（吊销、退役、删除、心跳、会话）。 */
export const deviceOps = {
  delete: base
    .meta({ permission: 'device.unit.delete', idempotent: true, stepUp: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/devices/{id}`,
      summary: '删除设备（物理删除）',
      description:
        '彻底删除这台设备的记录：在线/在役的先吊销凭据并断开连接，绑定的设备位回到待安装；凭据、指令、心跳按外键级联一并删除，发布目标里的引用置空。删除写审计。区别于退役（保留记录）。',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_NOT_FOUND', 'STEP_UP_REQUIRED'))
    .input(z.object({ id: idSchema }))
    .output(z.object({ id: idSchema })),

  revoke: base
    .meta({ permission: 'device.unit.revoke', idempotent: true, stepUp: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/devices/{id}/revoke`,
      summary: '吊销设备凭据',
      description: '设备立即断开且不能再换令牌；需要恢复时在终端重新激活。',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_NOT_FOUND', 'STEP_UP_REQUIRED'))
    .input(z.object({ id: idSchema }))
    .output(deviceSchema),

  retire: base
    .meta({ permission: 'device.unit.retire', idempotent: true, stepUp: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/devices/{id}/retire`,
      summary: '退役设备',
      description: '解绑设备位、吊销凭据；设备位回到待安装，配置保留。',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_NOT_FOUND', 'STEP_UP_REQUIRED'))
    .input(z.object({ id: idSchema }))
    .output(deviceSchema),

  heartbeats: base
    .meta({ permission: 'device.unit.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/devices/{id}/heartbeats`,
      summary: '心跳快照',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_NOT_FOUND'))
    .input(
      z.object({
        id: idSchema,
        since: timestampSchema.optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
      }),
    )
    .output(z.object({ items: z.array(deviceHeartbeatSchema) })),

  content: base
    .meta({ permission: 'device.unit.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/devices/{id}/content`,
      summary: '当前内容版本与期望版本',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(
      z
        .object({
          current: z.string().nullable().meta({
            description: '终端心跳报的内容版本（v<序号> <哈希前 12 位>）；没有内容为 null',
          }),
          currentSeq: z.int().positive().nullable(),
          desired: z
            .object({
              releaseId: idSchema,
              releaseSeq: z.int().positive(),
              contentHash: z.string(),
              rolloutId: idSchema,
              rolloutStatus: z.string(),
              targetStatus: z.string(),
              targetErrorCode: z
                .string()
                .nullable()
                .meta({ description: '最新下发目标的错误码；没失败过为 null' }),
              targetErrorMessage: z.string().nullable().meta({
                description: '最新下发目标的失败原因（含已自动重发次数）；没失败过为 null',
              }),
              targetRetryCount: z
                .int()
                .nonnegative()
                .meta({ description: '最新下发目标在本次失败链已自动重发的次数' }),
            })
            .nullable()
            .meta({ description: '面向本机的最新一次下发；从没下发过为 null' }),
          upToDate: z
            .boolean()
            .nullable()
            .meta({ description: '当前与期望一致；任一方未知时为 null' }),
        })
        .meta({ id: 'DeviceContentStatus', title: '设备内容版本' }),
    ),

  session: base
    .meta({ permission: 'device.unit.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/devices/{id}/session`,
      summary: '此刻的长连接',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(deviceSessionSchema),

  hardware: base
    .meta({ permission: 'device.unit.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/devices/{id}/hardware`,
      summary: '激活时上报的硬件信息',
      description:
        '终端注册（拿设备码）时上报的硬件：厂商、型号、序列号、MAC、系统、APP 版本、屏幕。M1 之前登记、没走注册的设备返回 null。',
      tags: ['device'],
    })
    .errors(errorsFor('DEVICE_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(
      z
        .object({
          hardware: deviceHardwareSchema.omit({ fingerprint: true }).nullable(),
          registeredAt: timestampSchema.nullable(),
        })
        .meta({ id: 'DeviceHardwareInfo', title: '设备硬件信息' }),
    ),
}
