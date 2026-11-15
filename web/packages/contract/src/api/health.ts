/**
 * 项目健康检查（只读）。后台概览用它回答「这个项目还差什么才能放心发布」；
 * 单项接口供抽屉里翻页。权限沿用项目级只读权限 project.project.read。
 */
import { z } from 'zod'
import { API_PREFIX, idSchema } from '../conventions/index.js'
import { errorsFor } from '../errors/index.js'
import {
  HEALTH_PREVIEW_LIMIT,
  healthCheckKindSchema,
  healthCheckPageSchema,
  projectHealthSchema,
} from '../health/index.js'
import { base } from './base.js'

const tags = ['health']

export const health = {
  overview: base
    .meta({ permission: 'project.project.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/health`,
      summary: '项目健康检查',
      description:
        `六项只读检查：点位名称与坐标、图片视频、英文讲解稿、路网挂接、设备离线、设备内容版本。` +
        `每项给总数与前 ${HEALTH_PREVIEW_LIMIT} 个对象；更多用单项接口按 ${HEALTH_PREVIEW_LIMIT} 条之后的游标翻页。`,
      tags,
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema }))
    .output(projectHealthSchema),

  check: base
    .meta({ permission: 'project.project.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/health/{kind}`,
      summary: '健康检查单项（按游标翻页）',
      description: '某一项的问题对象，按对象 ID 升序；游标来自概览或上一页的 nextCursor。',
      tags,
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'INVALID_CURSOR'))
    .input(
      z.object({
        projectId: idSchema,
        kind: healthCheckKindSchema,
        cursor: z
          .string()
          .min(1)
          .max(512)
          .optional()
          .meta({ description: '上一页返回的 nextCursor' }),
        limit: z
          .int()
          .min(1)
          .max(100)
          .default(20)
          .meta({ description: '每页条数，1–100，默认 20' }),
      }),
    )
    .output(healthCheckPageSchema),
}
