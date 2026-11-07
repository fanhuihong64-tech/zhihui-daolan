import { z } from 'zod'
import { auditFieldsSchema, idSchema, timeZoneSchema } from '../conventions/index.js'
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
