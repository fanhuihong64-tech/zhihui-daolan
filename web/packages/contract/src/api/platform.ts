/**
 * 平台层（后台第二版，产品与架构总纲「平台层与项目层」）：
 * - 平台总控：跨客户汇总（总览、客户与项目、设备总表）、开通客户、终端模板库、系统状态；
 * - 平台目录：设备类型与设备命名规则——平台维护，客户只读（项目可隐藏不用的类型）。
 * 跨客户读走数据库里受控的 SECURITY DEFINER 函数，只在平台方租户的事务里返回数据（ADR-008）。
 */
import { z } from 'zod'
import { API_PREFIX, idSchema, timestampSchema, versionSchema } from '../conventions/index.js'
import { deviceScreenSchema } from '../device/index.js'
import { featureSchema } from '../entities/identity.js'
import { projectKindSchema, projectSummarySchema } from '../entities/project.js'
import { errorsFor } from '../errors/index.js'
import { thumbOutputSchema, thumbWidthSchema } from './asset.js'
import { loginIdentifierSchema } from './auth.js'
import { base } from './base.js'

const tags = ['platform']

// ───────────────────────── 设备类型 ─────────────────────────

/** 设备类型的横竖屏（类型只有横竖两种；设备位上还可以选「自动」） */
export const deviceTypeOrientationSchema = z.enum(['portrait', 'landscape'])

export const deviceTypeSchema = z
  .object({
    id: idSchema,
    key: z.string().meta({ description: '稳定标识：预置为 guide / signage / kiosk / doorplate' }),
    name: z.string().min(1).max(20),
    description: z.string(),
    preset: z.boolean().meta({ description: '平台预置类型（可改、可停用，不能删除）' }),
    screen: deviceScreenSchema.meta({ description: '默认屏幕规格' }),
    orientation: deviceTypeOrientationSchema,
    templateId: z
      .string()
      .nullable()
      .meta({ description: '默认终端模板：内置模板 ID 或模板库里的模板 ID' }),
    templateName: z.string().nullable(),
    status: z.enum(['active', 'disabled']),
    sort: z.int(),
    /** 只在带 projectId 查询时有意义：本项目是否隐藏这个类型 */
    hiddenInProject: z.boolean(),
    updatedAt: timestampSchema,
    version: versionSchema,
  })
  .meta({ id: 'DeviceType', title: '设备类型' })

export type DeviceType = z.infer<typeof deviceTypeSchema>

const deviceTypeFields = {
  name: z.string().trim().min(1).max(20),
  description: z.string().trim().max(80).optional(),
  screen: deviceScreenSchema,
  orientation: deviceTypeOrientationSchema,
  templateId: z.string().max(64).nullable().optional(),
}

/** 设备命名规则：占位符 {项目简称}{位置}{类型}{序号} */
export const DEVICE_NAMING_TOKENS = ['{项目简称}', '{位置}', '{类型}', '{序号}'] as const
export const DEFAULT_DEVICE_NAMING = '{项目简称}-{位置}-{类型}-{序号}'

export const deviceNamingSchema = z
  .object({
    pattern: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .refine((v) => v.includes('{序号}'), '命名规则必须带 {序号}，否则同一位置会重名'),
  })
  .meta({ id: 'DeviceNaming', title: '设备命名规则' })

/**
 * 按命名规则生成设备位名称。位置与简称里的空白去掉，空段连同多余的连接符一起省略；序号两位补零。
 * 前后端共用：后台抽屉里实时预览，服务端生成建议名时同样调用。
 */
export function formatDeviceName(
  pattern: string,
  parts: { project: string; location: string; type: string; seq: number },
): string {
  const values: Record<string, string> = {
    '{项目简称}': parts.project.replace(/\s+/g, ''),
    '{位置}': parts.location.replace(/\s+/g, ''),
    '{类型}': parts.type.replace(/\s+/g, ''),
    '{序号}': String(parts.seq).padStart(2, '0'),
  }
  let out = pattern
  for (const [token, value] of Object.entries(values)) out = out.split(token).join(value)
  return out
    .replace(/([-_·\s])\1+/g, '$1')
    .replace(/^[-_·\s]+|[-_·\s]+$/g, '')
    .slice(0, 100)
}

export const deviceType = {
  list: base
    .meta({ permission: 'device.slot.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/device-types`,
      summary: '设备类型（平台目录）',
      description:
        '客户只读平台维护的类型。带 projectId 时标出本项目隐藏的类型；includeDisabled 只对平台方生效。',
      tags,
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(
      z.object({
        projectId: idSchema.optional(),
        includeDisabled: z.boolean().optional(),
      }),
    )
    .output(
      z
        .object({ items: z.array(deviceTypeSchema), naming: deviceNamingSchema })
        .meta({ id: 'DeviceTypeList', title: '设备类型与命名规则' }),
    ),

  create: base
    .meta({ permission: 'platform.tenant.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-types`,
      summary: '新增设备类型（平台）',
      tags,
    })
    .errors(errorsFor('PLATFORM_ONLY', 'NAME_TAKEN'))
    .input(z.object(deviceTypeFields))
    .output(deviceTypeSchema),

  update: base
    .meta({ permission: 'platform.tenant.manage', idempotent: true })
    .route({
      method: 'PATCH',
      path: `${API_PREFIX}/device-types/{id}`,
      summary: '修改或停用设备类型（平台）',
      tags,
    })
    .errors(errorsFor('PLATFORM_ONLY', 'NAME_TAKEN', 'DEVICE_TYPE_NOT_FOUND', 'VERSION_CONFLICT'))
    .input(
      z.object({
        id: idSchema,
        expectedVersion: z.int().nonnegative(),
        name: deviceTypeFields.name.optional(),
        description: deviceTypeFields.description,
        screen: deviceScreenSchema.optional(),
        orientation: deviceTypeOrientationSchema.optional(),
        templateId: deviceTypeFields.templateId,
        status: z.enum(['active', 'disabled']).optional(),
      }),
    )
    .output(deviceTypeSchema),

  setNaming: base
    .meta({ permission: 'platform.tenant.manage', idempotent: true })
    .route({
      method: 'PUT',
      path: `${API_PREFIX}/device-types/naming`,
      summary: '设置设备命名规则（平台）',
      tags,
    })
    .errors(errorsFor('PLATFORM_ONLY'))
    .input(deviceNamingSchema)
    .output(deviceNamingSchema),
}

// ───────────────────────── 平台总控 ─────────────────────────

export const platformOverviewSchema = z
  .object({
    customers: z.int().nonnegative(),
    projects: z.int().nonnegative(),
    devices: z.int().nonnegative(),
    devicesOnline: z.int().nonnegative(),
    devicesOffline: z
      .int()
      .nonnegative()
      .meta({ description: '离线告警：已激活但超过在线窗口没有心跳的设备' }),
    pendingPublish: z
      .int()
      .nonnegative()
      .meta({ description: '待发布：有点位但从没发布过，或发布后内容又改过的项目' }),
    voice: z
      .object({
        configured: z.boolean(),
        reachable: z.boolean().nullable(),
        detail: z.string(),
      })
      .meta({ description: '语音服务（Edge 合成）状态' }),
    version: z.string(),
    checkedAt: timestampSchema,
  })
  .meta({ id: 'PlatformOverview', title: '平台总览' })

export const platformCustomerSchema = z
  .object({
    id: idSchema,
    name: z.string(),
    slug: z.string(),
    status: z.string(),
    features: z.array(z.string()),
    createdAt: timestampSchema,
    projects: z.int().nonnegative(),
    slots: z.int().nonnegative(),
    devices: z.int().nonnegative(),
    devicesOnline: z.int().nonnegative(),
    members: z.int().nonnegative(),
    adminAccount: z.string().nullable().meta({ description: '客户管理员账号（手机号或邮箱）' }),
  })
  .meta({ id: 'PlatformCustomer', title: '客户（平台视角）' })

/** 项目（平台视角）= 项目一览卡片（跨全部客户） */
export const platformProjectSchema = projectSummarySchema.meta({
  id: 'PlatformProject',
  title: '项目（平台视角）',
})

export const platformDeviceSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    tenantName: z.string(),
    projectId: idSchema,
    projectName: z.string(),
    name: z.string(),
    slotName: z.string().nullable(),
    deviceTypeName: z.string().nullable(),
    online: z.boolean(),
    lastSeenAt: timestampSchema.nullable(),
    health: z.string(),
    softwareVersion: z.string().nullable(),
    contentVersion: z.string().nullable(),
  })
  .meta({ id: 'PlatformDevice', title: '设备（平台视角）' })

export const platformTemplateSchema = z
  .object({
    id: z.string().meta({ description: '内置模板为模板键（如 map-dark），自建模板为 UUID' }),
    name: z.string(),
    description: z.string(),
    builtIn: z.boolean(),
    baseTemplateId: z.string().nullable().meta({ description: '自建模板基于哪个内置模板' }),
    usedByTypes: z.array(z.string()).meta({ description: '把它当默认模板的设备类型名' }),
    createdAt: timestampSchema.nullable(),
  })
  .meta({ id: 'PlatformTemplate', title: '终端模板' })

/** 对外证书状态：正常、30 天内到期、14 天内到期、已过期、读不到 */
export const certificateStatusSchema = z
  .enum(['ok', 'expiring', 'critical', 'expired', 'unknown'])
  .meta({ description: '正常 / 30 天内到期 / 14 天内到期 / 已过期 / 读不到' })

/**
 * 对外证书：服务端对对外域名做 TLS 握手（或读配置的证书文件）得到的实际证书。
 * 读不到时 status=unknown、expiresAt 与 daysLeft 为 null，detail 说明原因，不当作错误。
 */
export const platformCertificateSchema = z
  .object({
    host: z.string().nullable().meta({ description: '握手用的域名；读不到时为 null' }),
    source: z.enum(['tls', 'file']).nullable().meta({ description: 'TLS 握手 或 证书文件' }),
    expiresAt: timestampSchema.nullable(),
    daysLeft: z
      .int()
      .nullable()
      .meta({ description: '剩余天数，向上取整；已过期为负数；读不到为 null' }),
    status: certificateStatusSchema,
    detail: z.string(),
  })
  .meta({ id: 'PlatformCertificate', title: '对外证书' })

export const platformSystemSchema = z
  .object({
    version: z.string(),
    nodeVersion: z.string(),
    database: z.object({ version: z.string(), migrations: z.int(), latest: z.string() }),
    storage: z.object({ driver: z.string(), detail: z.string() }),
    backup: z.object({ configured: z.boolean(), detail: z.string() }),
    voice: platformOverviewSchema.shape.voice,
    certificate: platformCertificateSchema,
    checkedAt: timestampSchema,
  })
  .meta({ id: 'PlatformSystem', title: '系统状态' })

const slugSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/, '只能用小写字母、数字和连字符')

/** 项目短码：平台建项目时不给就由服务端生成 */
const projectCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Z0-9-]{2,32}$/, '2–32 位大写字母、数字或连字符')

/** 管理员初始密码：留空时服务端生成一次性密码（只在开通结果里返回一次） */
const initialPasswordSchema = z
  .string()
  .min(12)
  .max(128)
  .meta({ description: '初始密码，至少 12 位；留空由服务端生成一次性密码' })

const adminInputSchema = z.object({
  identifier: loginIdentifierSchema,
  displayName: z.string().trim().min(1).max(50).optional(),
  password: initialPasswordSchema.optional(),
})

/** 客户详情里的成员：只给平台总控看的账号与角色，不含密码 */
export const platformCustomerMemberSchema = z
  .object({
    userId: idSchema,
    displayName: z.string(),
    account: z.string().nullable().meta({ description: '手机号或邮箱' }),
    roleKey: z.string(),
    roleName: z.string(),
    status: z.string(),
  })
  .meta({ id: 'PlatformCustomerMember', title: '客户成员（平台视角）' })

export const platformCustomerDetailSchema = z
  .object({
    customer: platformCustomerSchema,
    projects: z.array(platformProjectSchema),
    members: z.array(platformCustomerMemberSchema),
  })
  .meta({ id: 'PlatformCustomerDetail', title: '客户详情（平台视角）' })

/** 平台在某客户下新建项目的结果：code 与 shortName 没传时由服务端生成 */
export const platformProjectCreatedSchema = z
  .object({
    projectId: idSchema,
    name: z.string(),
    code: z.string(),
    shortName: z.string().nullable(),
  })
  .meta({ id: 'PlatformProjectCreated', title: '新建项目结果' })

/** 平台给客户加管理员的结果：账号是新建的且没给密码时，返回一次性密码 */
export const platformCustomerAdminSchema = z
  .object({
    userId: idSchema,
    adminCreated: z.boolean().meta({ description: '是否新建了账号（否 = 已有账号，密码不变）' }),
    generatedPassword: z
      .string()
      .nullable()
      .meta({ description: '一次性初始密码；只在新建账号且没给密码时返回一次' }),
  })
  .meta({ id: 'PlatformCustomerAdmin', title: '添加管理员结果' })

export const platform = {
  overview: base
    .meta({ permission: 'platform.tenant.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/platform/overview`,
      summary: '平台总览',
      description: '客户数、项目数、在线 / 全部设备、离线告警、待发布、语音服务状态、系统版本。',
      tags,
    })
    .errors(errorsFor('PLATFORM_ONLY'))
    .output(platformOverviewSchema),

  customers: base
    .meta({ permission: 'platform.tenant.read' })
    .route({ method: 'GET', path: `${API_PREFIX}/platform/customers`, summary: '客户列表', tags })
    .errors(errorsFor('PLATFORM_ONLY'))
    .output(
      z
        .object({ items: z.array(platformCustomerSchema) })
        .meta({ id: 'PlatformCustomerList', title: '客户列表' }),
    ),

  customer: base
    .meta({ permission: 'platform.tenant.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/platform/customers/{id}`,
      summary: '客户详情（平台）',
      description: '一个客户单位、它的项目与成员（管理员账号）。',
      tags,
    })
    .errors(errorsFor('PLATFORM_ONLY', 'NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(platformCustomerDetailSchema),

  createCustomer: base
    .meta({ permission: 'platform.tenant.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/platform/customers`,
      summary: '开通客户',
      description:
        '只需要客户名称；单位标识由服务端生成。管理员与第一个项目都可选：管理员已有账号时只加成员资格、不改密码；密码留空时服务端生成一次性密码。',
      tags,
    })
    .errors(errorsFor('PLATFORM_ONLY', 'NAME_TAKEN'))
    .input(
      z.object({
        name: z.string().trim().min(1).max(100),
        slug: slugSchema
          .optional()
          .meta({ description: '不传时由服务端按名称生成（唯一、开通后不变）' }),
        features: z.array(featureSchema).max(20).default(['release', 'voice']),
        admin: adminInputSchema.optional(),
        project: z
          .object({
            name: z.string().trim().min(1).max(100),
            code: projectCodeSchema.optional(),
            shortName: z.string().trim().min(1).max(12).optional(),
            kind: projectKindSchema.default('other'),
          })
          .optional(),
      }),
    )
    .output(
      z
        .object({
          customer: platformCustomerSchema,
          projectId: idSchema.nullable(),
          adminCreated: z
            .boolean()
            .meta({ description: '是否新建了账号（否 = 已有账号，密码不变）' }),
          generatedPassword: z
            .string()
            .nullable()
            .meta({ description: '一次性初始密码；只在新建账号且密码留空时返回一次' }),
        })
        .meta({ id: 'PlatformCustomerCreated', title: '开通结果' }),
    ),

  createCustomerProject: base
    .meta({ permission: 'platform.tenant.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/platform/customers/{id}/projects`,
      summary: '给客户新建项目（平台）',
      description: '只需要项目名称；短码与简称由服务端生成。',
      tags,
    })
    .errors(errorsFor('PLATFORM_ONLY', 'NOT_FOUND', 'NAME_TAKEN'))
    .input(
      z.object({
        id: idSchema,
        name: z.string().trim().min(1).max(100),
        code: projectCodeSchema.optional(),
        shortName: z.string().trim().min(1).max(12).optional(),
        kind: projectKindSchema.default('other'),
      }),
    )
    .output(platformProjectCreatedSchema),

  attachCustomerProject: base
    .meta({ permission: 'platform.tenant.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/platform/customers/{id}/attached-projects`,
      summary: '给客户挂上一个已有项目（平台）',
      description:
        '把一个已有项目的空间、点位、类型、媒体、讲解与路网整份复制到这个客户名下（源项目保持不动，设备与发布包不跟过来）。源项目可以是任意客户的；名称、短码在同客户内不重复。',
      tags,
    })
    .errors(errorsFor('PLATFORM_ONLY', 'NOT_FOUND', 'PROJECT_NOT_FOUND', 'NAME_TAKEN'))
    .input(
      z.object({
        id: idSchema.meta({ description: '目标客户（租户）ID' }),
        sourceProjectId: idSchema.meta({ description: '要挂过来的源项目 ID' }),
        name: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional()
          .meta({ description: '不传时沿用源项目名称' }),
      }),
    )
    .output(platformProjectCreatedSchema),

  createCustomerAdmin: base
    .meta({ permission: 'platform.tenant.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/platform/customers/{id}/admins`,
      summary: '给客户添加管理员（平台）',
      description: '已有账号只加成员资格、不改密码；密码留空时服务端生成一次性密码。',
      tags,
    })
    .errors(errorsFor('PLATFORM_ONLY', 'NOT_FOUND', 'NAME_TAKEN'))
    .input(z.object({ id: idSchema, ...adminInputSchema.shape }))
    .output(platformCustomerAdminSchema),

  projects: base
    .meta({ permission: 'platform.tenant.read' })
    .route({ method: 'GET', path: `${API_PREFIX}/platform/projects`, summary: '全部项目', tags })
    .errors(errorsFor('PLATFORM_ONLY'))
    .output(
      z
        .object({ items: z.array(platformProjectSchema) })
        .meta({ id: 'PlatformProjectList', title: '全部项目' }),
    ),

  projectCover: base
    .meta({ permission: 'platform.tenant.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/platform/projects/{id}/cover`,
      summary: '项目封面缩略图（平台）',
      description: '任一客户项目的封面底图缩略图（WebP）。w 按 240/480/960/1600 档取最接近的。',
      tags,
      outputStructure: 'detailed',
    })
    .errors(errorsFor('PLATFORM_ONLY', 'PROJECT_NOT_FOUND', 'ASSET_NOT_FOUND'))
    .input(z.object({ id: idSchema, w: thumbWidthSchema }))
    .output(thumbOutputSchema),

  devices: base
    .meta({ permission: 'platform.tenant.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/platform/devices`,
      summary: '设备总表（跨项目，只读）',
      description: '离线的排在前面；最多 1000 台。',
      tags,
    })
    .errors(errorsFor('PLATFORM_ONLY'))
    .input(z.object({ limit: z.int().min(1).max(1000).default(500) }))
    .output(
      z
        .object({ items: z.array(platformDeviceSchema), truncated: z.boolean() })
        .meta({ id: 'PlatformDeviceList', title: '设备总表' }),
    ),

  templates: base
    .meta({ permission: 'platform.tenant.read' })
    .route({ method: 'GET', path: `${API_PREFIX}/platform/templates`, summary: '终端模板库', tags })
    .errors(errorsFor('PLATFORM_ONLY'))
    .output(
      z
        .object({ items: z.array(platformTemplateSchema) })
        .meta({ id: 'PlatformTemplateList', title: '终端模板库' }),
    ),

  createTemplate: base
    .meta({ permission: 'platform.tenant.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/platform/templates`,
      summary: '新建终端模板',
      description: '基于一个内置模板另存一份（覆盖项可在终端定制里细调）。',
      tags,
    })
    .errors(errorsFor('PLATFORM_ONLY', 'NAME_TAKEN'))
    .input(
      z.object({
        name: z.string().trim().min(1).max(40),
        description: z.string().trim().max(120).default(''),
        baseTemplateId: z.enum(['map-dark', 'day-light', 'large-access', 'list-park']),
      }),
    )
    .output(platformTemplateSchema),

  system: base
    .meta({ permission: 'platform.tenant.read' })
    .route({ method: 'GET', path: `${API_PREFIX}/platform/system`, summary: '系统状态', tags })
    .errors(errorsFor('PLATFORM_ONLY'))
    .output(platformSystemSchema),
}

export type PlatformOverview = z.infer<typeof platformOverviewSchema>
export type PlatformCustomer = z.infer<typeof platformCustomerSchema>
export type PlatformCustomerMember = z.infer<typeof platformCustomerMemberSchema>
export type PlatformCustomerDetail = z.infer<typeof platformCustomerDetailSchema>
export type PlatformProjectCreated = z.infer<typeof platformProjectCreatedSchema>
export type PlatformCustomerAdmin = z.infer<typeof platformCustomerAdminSchema>
export type PlatformProject = z.infer<typeof platformProjectSchema>
export type PlatformDevice = z.infer<typeof platformDeviceSchema>
export type PlatformTemplate = z.infer<typeof platformTemplateSchema>
export type PlatformSystem = z.infer<typeof platformSystemSchema>
export type PlatformCertificate = z.infer<typeof platformCertificateSchema>
export type CertificateStatus = z.infer<typeof certificateStatusSchema>
export type DeviceNaming = z.infer<typeof deviceNamingSchema>
