import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  expectedVersionSchema,
  idSchema,
} from '../conventions/index.js'
import { projectDetailSchema, projectProgressSchema, projectSchema } from '../entities/project.js'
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

export const project = {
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
}
