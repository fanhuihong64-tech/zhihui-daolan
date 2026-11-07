import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  expectedVersionSchema,
  idSchema,
} from '../conventions/index.js'
import { i18nTextSchema } from '../entities/common.js'
import { poiSchema, poiTypeSchema } from '../entities/poi.js'
import { routeSchema } from '../entities/route.js'
import { georefControlPointSchema, spaceKindSchema, spaceSchema } from '../entities/space.js'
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

  create: base
    .meta({ permission: 'space.space.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/spaces`,
      summary: '新建空间',
      description: '在项目下（或某个空间下）新建区域、楼栋或楼层，排在同级最后。',
      tags: ['space'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'SPACE_NOT_FOUND', 'SPACE_TREE_INVALID'))
    .input(
      z.object({
        projectId: idSchema,
        parentId: idSchema.nullable().default(null),
        kind: spaceKindSchema,
        name: i18nTextSchema,
        floor: z.int().min(-20).max(200).default(0),
      }),
    )
    .output(spaceSchema),

  update: base
    .meta({ permission: 'space.space.manage', idempotent: true })
    .route({
      method: 'PATCH',
      path: `${API_PREFIX}/spaces/{id}`,
      summary: '修改空间',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND', 'VERSION_CONFLICT'))
    .input(
      z.object({
        id: idSchema,
        expectedVersion: expectedVersionSchema,
        name: i18nTextSchema.optional(),
        kind: spaceKindSchema.optional(),
        floor: z.int().min(-20).max(200).optional(),
        northBearing: z.number().min(0).lt(360).optional(),
      }),
    )
    .output(spaceSchema),

  move: base
    .meta({ permission: 'space.space.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/spaces/{id}/move`,
      summary: '移动空间（拖拽排序）',
      description:
        '把空间放到 parentId 之下的第 index 位（0 起，超出则放最后）；同级其余空间顺延。不能放到自己或自己的下级里。返回项目的全部空间。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND', 'SPACE_TREE_INVALID'))
    .input(
      z.object({
        id: idSchema,
        parentId: idSchema.nullable(),
        index: z.int().nonnegative(),
      }),
    )
    .output(z.object({ items: z.array(spaceSchema) })),

  delete: base
    .meta({ permission: 'space.space.manage', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/spaces/{id}`,
      summary: '删除空间',
      description: '只能删除空的空间（没有子空间与点位）；删除后可由管理员从回收站恢复（软删除）。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND', 'SPACE_NOT_EMPTY', 'VERSION_CONFLICT'))
    .input(z.object({ id: idSchema, expectedVersion: expectedVersionSchema }))
    .output(z.object({ id: idSchema })),

  setGeoref: base
    .meta({ permission: 'space.space.manage', idempotent: true })
    .route({
      method: 'PUT',
      path: `${API_PREFIX}/spaces/{id}/georef`,
      summary: '地理配准（控制点）',
      description:
        '两个控制点做相似变换（等比 + 旋转），三个及以上做最小二乘仿射并给出每点残差。保存后，该空间里经纬度来源为「按配准推算」的点位全部按新配准重算；实测点位不动。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND', 'VERSION_CONFLICT', 'GEOREF_INVALID'))
    .input(
      z.object({
        id: idSchema,
        expectedVersion: expectedVersionSchema,
        controlPoints: z.array(georefControlPointSchema).min(2).max(50),
      }),
    )
    .output(
      spaceSchema
        .extend({
          recomputedPois: z.int().nonnegative().meta({ description: '重算了经纬度的点位数' }),
        })
        .meta({ id: 'SpaceGeorefResult', title: '配准结果' }),
    ),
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
