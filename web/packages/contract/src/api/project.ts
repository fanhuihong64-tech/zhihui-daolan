import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  idSchema,
} from '../conventions/index.js'
import { projectDetailSchema, projectSchema } from '../entities/project.js'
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
}
