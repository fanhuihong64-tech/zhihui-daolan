import { z } from 'zod'
import { auditFieldsSchema, idSchema } from '../conventions/index.js'
import { i18nTextSchema } from './common.js'

/** 折线上的一个点：[x, y]，底图像素（原点左上角，y 向下）。 */
export const pixelVertexSchema = z
  .tuple([z.number(), z.number()])
  .meta({ description: '[x, y] 底图像素' })

/**
 * 路线：底图上的一条像素折线。
 * - road：路网里的一段道路（寻路引擎的输入）
 * - tour：推荐游线（按顺序串起讲解点，M2）
 */
export const routeKindSchema = z
  .enum(['road', 'tour'])
  .meta({ description: 'road 道路；tour 游线' })

export const routeSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    projectId: idSchema,
    spaceId: idSchema,
    kind: routeKindSchema,
    name: i18nTextSchema.nullable(),
    points: z.array(pixelVertexSchema).min(2).meta({ description: '折线顶点（至少 2 个）' }),
    lengthPx: z.number().nonnegative().meta({ description: '折线长度（像素）' }),
  })
  .extend(auditFieldsSchema.shape)
  .meta({ id: 'Route', title: '路线' })

export type Route = z.infer<typeof routeSchema>
