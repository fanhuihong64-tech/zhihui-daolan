import { z } from 'zod'
import { API_PREFIX, cursorPageInputSchema, cursorPageSchema } from '../conventions/index.js'
import { projectSchema } from '../entities/project.js'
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
}
