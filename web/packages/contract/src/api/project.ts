import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  expectedVersionSchema,
  idSchema,
} from '../conventions/index.js'
import {
  projectDetailSchema,
  projectProgressSchema,
  projectSchema,
  projectSummarySchema,
} from '../entities/project.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

export const projectListInputSchema = cursorPageInputSchema.extend({
  status: z
    .enum(['draft', 'active', 'archived'])
    .optional()
    .meta({ description: '按状态筛选；不传返回全部' }),
})

export const projectListOutputSchema = cursorPageSchema(projectSchema).meta({
  id: 'ProjectPage',
  title: '项目列表（一页）',
})

/** 项目短码：与 Project.code 同一套规则，用户显式填时用。 */
export const projectCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Z0-9-]{2,32}$/, '2–32 位大写字母、数字或连字符')

export const project = {
  create: base
    .meta({ permission: 'project.project.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects`,
      summary: '新建项目',
      description:
        '在本单位里新建一个项目（新建者进得去）。不填 code 时自动生成 P- 开头的短码；不填 shortName 时取名称去空白后前 12 字。',
      tags: ['project'],
    })
    .errors(errorsFor('NAME_TAKEN'))
    .input(
      z.object({
        name: z.string().trim().min(1).max(100).meta({ description: '项目名称' }),
        shortName: z
          .string()
          .trim()
          .min(1)
          .max(12)
          .optional()
          .meta({ description: '项目简称，设备自动命名用；不填时取名称前 12 字' }),
        code: projectCodeSchema.optional().meta({ description: '项目短码；不填时自动生成' }),
      }),
    )
    .output(projectSchema),

  list: base
    .meta({ permission: 'project.project.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects`,
      summary: '项目列表',
      description: '游标分页，按创建时间从新到旧排列。',
      tags: ['project'],
    })
    .errors(errorsFor('INVALID_CURSOR'))
    .input(projectListInputSchema)
    .output(projectListOutputSchema),

  /**
   * 复制项目：只带内容与结构（空间、点位、路网、分类、讲解内容与媒体引用），
   * 不带设备、成员、审计与发布记录。新项目从草稿开始。
   */
  copy: base
    .meta({ permission: 'project.project.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{id}/copy`,
      summary: '把项目复制成新项目',
      description:
        '复制空间、点位、路网、分类、讲解内容与媒体引用；不复制设备、成员、审计与发布记录。新项目名必填，同一事务内完成。',
      tags: ['project'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(
      z.object({
        id: idSchema,
        name: z.string().trim().min(1).max(100),
      }),
    )
    .output(projectSchema),

  get: base
    .meta({ permission: 'project.project.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{id}`,
      summary: '项目详情',
      description: '项目本身与空间、点位、道路、设备的数量。',
      tags: ['project'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(projectDetailSchema),

  update: base
    .meta({ permission: 'project.project.update', idempotent: true })
    .route({
      method: 'PATCH',
      path: `${API_PREFIX}/projects/{id}`,
      summary: '修改项目（名称、简称、本项目隐藏的设备类型）',
      tags: ['project'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'VERSION_CONFLICT', 'DEVICE_TYPE_NOT_FOUND'))
    .input(
      z.object({
        id: idSchema,
        expectedVersion: expectedVersionSchema,
        name: z.string().trim().min(1).max(100).optional(),
        shortName: z.string().trim().min(1).max(12).nullable().optional(),
        hiddenDeviceTypes: z.array(idSchema).max(50).optional(),
      }),
    )
    .output(projectSchema),

  progress: base
    .meta({ permission: 'project.project.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{id}/progress`,
      summary: '项目进度（工作台「下一步」引导用）',
      tags: ['project'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(projectProgressSchema),

  summaries: base
    .meta({ permission: 'project.project.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/project-summaries`,
      summary: '本单位的项目一览',
      description:
        '登录后第一屏：每个项目的点位、设备位、在线/离线设备、最近发布、是否有未发布改动与封面底图。只含当前账号能看的项目。',
      tags: ['project'],
    })
    .output(
      z
        .object({ items: z.array(projectSummarySchema) })
        .meta({ id: 'ProjectSummaryList', title: '项目一览' }),
    ),
}
