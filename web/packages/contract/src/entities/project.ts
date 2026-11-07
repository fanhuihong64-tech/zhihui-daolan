import { z } from 'zod'
import { auditFieldsSchema, idSchema, timeZoneSchema } from '../conventions/index.js'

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
  })
  .extend(auditFieldsSchema.shape)
  .meta({ id: 'Project', title: '项目' })

export type Project = z.infer<typeof projectSchema>
