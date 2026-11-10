import { z } from 'zod'
import {
  auditFieldsSchema,
  idSchema,
  timestampSchema,
  timeZoneSchema,
} from '../conventions/index.js'
import { geoPointSchema, languageSchema } from './common.js'

/** 场所类型（总纲 ② 新建项目向导的模板） */
export const projectKindSchema = z
  .enum([
    'scenic',
    'park',
    'hospital',
    'government',
    'transport',
    'commercial',
    'school',
    'museum',
    'other',
  ])
  .meta({
    description:
      '场所类型：scenic 文旅景区、park 园区、hospital 医院、government 政务大厅、transport 交通枢纽、commercial 商业体、school 学校、museum 展馆、other 其他',
  })

export type ProjectKind = z.infer<typeof projectKindSchema>

/** 项目：一个场所（园区、展馆、医院……）的全部空间、内容与设备的容器。 */
export const projectSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema.meta({ description: '所属客户（租户）' }),
    name: z.string().min(1).max(100).meta({ description: '项目名称' }),
    code: z
      .string()
      .regex(/^[A-Z0-9-]{2,32}$/, '2–32 位大写字母、数字或连字符')
      .meta({ description: '项目短码，对外展示用', example: 'CD-MUSEUM' }),
    timeZone: timeZoneSchema,
    status: z.enum(['draft', 'active', 'archived']).meta({ description: '项目状态' }),
    kind: projectKindSchema,
    address: z.string().max(200).nullable().meta({ description: '场所地址' }),
    center: geoPointSchema.nullable().meta({ description: '场所中心点（WGS-84）' }),
    languages: z.array(languageSchema).min(1).meta({ description: '支持的语种，第一个为默认语种' }),
    shortName: z
      .string()
      .min(1)
      .max(12)
      .nullable()
      .meta({ description: '项目简称，设备自动命名用；没填时用项目短码' }),
    hiddenDeviceTypes: z
      .array(idSchema)
      .meta({ description: '本项目隐藏不用的设备类型（平台类型 ID）' }),
  })
  .extend(auditFieldsSchema.shape)
  .meta({ id: 'Project', title: '项目' })

export type Project = z.infer<typeof projectSchema>

/** 项目详情：项目本身 + 空间、点位、道路、设备的数量（工作台与项目概览用）。 */
export const projectDetailSchema = projectSchema
  .extend({
    stats: z.object({
      spaces: z.int().nonnegative().meta({ description: '空间（区域）数' }),
      pois: z.int().nonnegative().meta({ description: '点位数' }),
      routes: z.int().nonnegative().meta({ description: '道路数' }),
      devices: z.int().nonnegative().meta({ description: '设备数' }),
      devicesOnline: z.int().nonnegative().meta({ description: '当前在线设备数' }),
    }),
  })
  .meta({ id: 'ProjectDetail', title: '项目详情' })

export type ProjectDetail = z.infer<typeof projectDetailSchema>

/** 工作台引导：按真实状态给出下一步（没底图→传底图；没点位→落点；没介绍→导入；没音频→生成；没设备位→建设备位；未发布→发布）。 */
export const projectProgressSchema = z
  .object({
    projectId: idSchema,
    basemaps: z.int().nonnegative().meta({ description: '已上传底图的空间数' }),
    pois: z.int().nonnegative(),
    poisWithIntro: z.int().nonnegative().meta({ description: '默认语种有介绍正文的点位数' }),
    poisWithAudio: z.int().nonnegative().meta({ description: '默认语种有讲解音频的点位数' }),
    poisMissingPhoto: z
      .int()
      .nonnegative()
      .meta({ description: '一张图片都没有的点位数（待办提醒）' }),
    poisMissingEn: z
      .int()
      .nonnegative()
      .meta({ description: '项目含英文时：有中文内容但缺英文文字的点位数（待办提醒）' }),
    poisTypeUnconfirmed: z
      .int()
      .nonnegative()
      .meta({ description: '类型是自动猜的、还没人确认的点位数（待办提醒）' }),
    slots: z.int().nonnegative().meta({ description: '在用的设备位数' }),
    devices: z.int().nonnegative().meta({ description: '已激活的设备数' }),
    lastReleaseAt: z.string().nullable(),
    lastReleaseSeq: z.int().nullable(),
    contentChangedAt: z.string().nullable().meta({ description: '点位与介绍最近一次修改时间' }),
  })
  .meta({ id: 'ProjectProgress', title: '项目进度（工作台引导）' })

export type ProjectProgress = z.infer<typeof projectProgressSchema>

/** 项目封面：项目里第一个有底图的顶层空间（按排序），缩略图走 /assets/{id}/thumb 或平台的 /platform/projects/{id}/cover。 */
export const projectCoverSchema = z
  .object({
    spaceId: idSchema,
    assetId: idSchema,
    width: z.int().positive().meta({ description: '底图原图宽（像素）' }),
    height: z.int().positive().meta({ description: '底图原图高（像素）' }),
  })
  .meta({ id: 'ProjectCover', title: '项目封面（底图）' })

export type ProjectCover = z.infer<typeof projectCoverSchema>

/** 项目一览卡片：项目、客户、点位/设备位/设备在线离线、最近发布与是否有未发布的改动、封面底图。 */
export const projectSummarySchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    tenantName: z.string().meta({ description: '客户（单位）名称' }),
    name: z.string(),
    code: z.string(),
    shortName: z.string().nullable(),
    status: z.string(),
    kind: z.string(),
    pois: z.int().nonnegative(),
    slots: z.int().nonnegative().meta({ description: '在用的设备位数' }),
    devices: z.int().nonnegative().meta({ description: '已激活的设备数' }),
    devicesOnline: z.int().nonnegative(),
    devicesOffline: z
      .int()
      .nonnegative()
      .meta({ description: '已激活但超过在线窗口没有心跳的设备数' }),
    lastReleaseAt: timestampSchema.nullable(),
    pendingPublish: z.boolean().meta({ description: '有点位但从没发布过，或发布后内容又改过' }),
    updatedAt: timestampSchema,
    cover: projectCoverSchema.nullable().meta({ description: '封面底图；项目还没有底图时为 null' }),
  })
  .meta({ id: 'ProjectSummary', title: '项目一览卡片' })

export type ProjectSummary = z.infer<typeof projectSummarySchema>
