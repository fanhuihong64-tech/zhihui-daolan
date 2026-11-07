import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  idSchema,
} from '../conventions/index.js'
import { poiSchema, poiTypeSchema } from '../entities/poi.js'
import { routeSchema } from '../entities/route.js'
import { spaceSchema } from '../entities/space.js'
import { errorsFor } from '../errors/index.js'
import { base } from './base.js'

export const space = {
  list: base
    .meta({ permission: 'space.space.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/spaces`,
      summary: '空间列表',
      description: '某个项目的全部空间，按 sort 排列。一个项目的空间数量有限，不分页。',
      tags: ['space'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema }))
    .output(z.object({ items: z.array(spaceSchema) }).meta({ id: 'SpaceList', title: '空间列表' })),

  get: base
    .meta({ permission: 'space.space.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/spaces/{id}`,
      summary: '空间详情',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(spaceSchema),
}

export const poiListInputSchema = cursorPageInputSchema.extend({
  projectId: idSchema,
  spaceId: idSchema.optional().meta({ description: '只看某个空间' }),
  typeId: idSchema.optional().meta({ description: '只看某个类型' }),
})

export const poi = {
  list: base
    .meta({ permission: 'space.poi.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/pois`,
      summary: '点位列表',
      description: '游标分页（limit 最大 100），按创建顺序排列。',
      tags: ['space'],
    })
    .errors(errorsFor('INVALID_CURSOR', 'PROJECT_NOT_FOUND'))
    .input(poiListInputSchema)
    .output(cursorPageSchema(poiSchema).meta({ id: 'PoiPage', title: '点位列表（一页）' })),

  types: base
    .meta({ permission: 'space.poi.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/poi-types`,
      summary: '点位类型（图例）',
      description: '某个项目的全部点位类型与各类型点位数，按 sort 排列。',
      tags: ['space'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema }))
    .output(
      z
        .object({ items: z.array(poiTypeSchema) })
        .meta({ id: 'PoiTypeList', title: '点位类型列表' }),
    ),
}

export const route = {
  list: base
    .meta({ permission: 'space.route.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/routes`,
      summary: '路线列表',
      description: '某个空间的道路与游线（像素折线），游标分页（limit 最大 100）。',
      tags: ['space'],
    })
    .errors(errorsFor('INVALID_CURSOR', 'SPACE_NOT_FOUND'))
    .input(cursorPageInputSchema.extend({ spaceId: idSchema }))
    .output(cursorPageSchema(routeSchema).meta({ id: 'RoutePage', title: '路线列表（一页）' })),
}
