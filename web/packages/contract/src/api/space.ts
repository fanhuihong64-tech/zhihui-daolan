import { z } from 'zod'
import {
  API_PREFIX,
  cursorPageInputSchema,
  cursorPageSchema,
  expectedVersionSchema,
  idSchema,
} from '../conventions/index.js'
import { i18nTextSchema, pixelPointSchema, poiTypeNameSchema } from '../entities/common.js'
import {
  poiDisplayLevelSchema,
  poiIconKeySchema,
  poiSchema,
  poiStatusSchema,
  poiTypeSchema,
  projectPoiIconSchema,
} from '../entities/poi.js'
import {
  routeEdgeSchema,
  routeEndpointSchema,
  routeIssueSchema,
  routeNetworkSchema,
  routeNetworkSettingsSchema,
  routeNodeSchema,
  routePlanSchema,
  routeRecomputeRunSchema,
  routeSchema,
  slotRoutesSchema,
} from '../entities/route.js'
import {
  georefControlPointSchema,
  spaceKindSchema,
  spaceOperationSchema,
  spaceOperationUndoResultSchema,
  spaceSchema,
} from '../entities/space.js'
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

const poiCode = z.string().trim().min(1).max(32)
const poiAliases = z.array(z.string().trim().min(1).max(60)).max(20)

const poiWritable = {
  typeId: idSchema.nullable().optional(),
  /** 分类（多选）。传了这个就按它整组替换；不给则沿用 typeId 的旧写法 */
  typeIds: z.array(idSchema).max(20).optional(),
  iconKey: poiIconKeySchema.nullable().optional(),
  code: poiCode.nullable().optional(),
  aliases: poiAliases.optional(),
  displayLevel: poiDisplayLevelSchema.optional(),
  status: poiStatusSchema.optional(),
  labelVisible: z.boolean().optional(),
  intro: i18nTextSchema.nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(20).optional(),
  typeUnconfirmed: z.boolean().optional(),
  closedReason: i18nTextSchema.nullable().optional(),
  openHours: z
    .array(
      z.object({
        days: z.array(z.int().min(0).max(6)).min(1),
        open: z.string().regex(/^\d{2}:\d{2}$/),
        close: z.string().regex(/^\d{2}:\d{2}$/),
      }),
    )
    .max(14)
    .nullable()
    .optional(),
  blocks: z
    .array(
      z.object({
        kind: z.enum(['text', 'media', 'audio', 'gallery']),
        mediaId: idSchema.optional(),
        mediaIds: z.array(idSchema).max(200).optional(),
      }),
    )
    .max(200)
    .nullable()
    .optional(),
}

export const poiConflictsSchema = z
  .object({
    duplicates: z.array(
      z.object({
        poiId: idSchema,
        name: z.string(),
        reason: z.enum(['same_name', 'alias']).meta({ description: '同名（规范化后）或别名相同' }),
      }),
    ),
    tooClose: z.array(
      z.object({ poiId: idSchema, name: z.string(), distancePx: z.int().nonnegative() }),
    ),
    nearPx: z.int().positive().meta({ description: '本空间的过近阈值（原图像素）' }),
  })
  .meta({ id: 'PoiConflicts', title: '点位重复与过近检测' })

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

  createType: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/poi-types`,
      summary: '新建点位类型',
      description: '点位编辑里打字即建也走这里；图标不给时按名称自动配。',
      tags: ['space'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'NAME_TAKEN'))
    .input(
      z.object({
        projectId: idSchema,
        name: poiTypeNameSchema,
        iconKey: poiIconKeySchema.nullable().optional(),
      }),
    )
    .output(poiTypeSchema),

  updateType: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'PATCH',
      path: `${API_PREFIX}/poi-types/{id}`,
      summary: '修改点位类型（名称、图标）',
      tags: ['space'],
    })
    .errors(errorsFor('POI_TYPE_NOT_FOUND', 'VERSION_CONFLICT', 'NAME_TAKEN'))
    .input(
      z.object({
        id: idSchema,
        expectedVersion: expectedVersionSchema,
        name: poiTypeNameSchema.optional(),
        iconKey: poiIconKeySchema.nullable().optional(),
        iconAssetId: idSchema.nullable().optional(),
      }),
    )
    .output(poiTypeSchema),

  deleteType: base
    .meta({ permission: 'space.poi.delete', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/poi-types/{id}`,
      summary: '删除点位类型',
      description:
        '直接删。以这个分类为唯一分类的点位转到 transferToId（不给就转未分类）；同时属于别的分类的点位只去掉这条分类。',
      tags: ['space'],
    })
    .errors(errorsFor('POI_TYPE_NOT_FOUND', 'VERSION_CONFLICT'))
    .input(
      z.object({
        id: idSchema,
        expectedVersion: expectedVersionSchema,
        transferToId: idSchema.nullable().optional(),
      }),
    )
    .output(
      z.object({
        id: idSchema,
        movedPois: z
          .int()
          .nonnegative()
          .meta({ description: '以这个分类为唯一分类、被转移的点位数' }),
        detachedPois: z
          .int()
          .nonnegative()
          .meta({ description: '同时属于别的分类、只去掉这条分类的点位数' }),
      }),
    ),

  mergeTypes: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/poi-types/merge`,
      summary: '合并点位类型',
      description: '源类型的点位全部转到目标类型，源类型删除。',
      tags: ['space'],
    })
    .errors(errorsFor('POI_TYPE_NOT_FOUND'))
    .input(z.object({ fromId: idSchema, toId: idSchema }))
    .output(z.object({ id: idSchema, movedPois: z.int().nonnegative() })),

  reorderTypes: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/poi-types/reorder`,
      summary: '点位类型排序',
      description: 'ids 给全项目的类型按新顺序排列（拖动排序后一次提交）。',
      tags: ['space'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'POI_TYPE_NOT_FOUND'))
    .input(z.object({ projectId: idSchema, ids: z.array(idSchema).min(1).max(200) }))
    .output(z.object({ items: z.array(poiTypeSchema) })),

  uploadTypeIcon: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/poi-types/{id}/icon`,
      summary: '上传点位类型的自定义图标',
      description:
        'multipart 上传 SVG 或 PNG（≤ 512 KB，与图标位图标共用上限 POI_ICON_MAX_BYTES），给这个类型换上自定义图标（存入类型 icon 引用的资源，类型原 iconKey 保留作回退）。PNG：等比缩放并居中到 128×128 透明画布，再按原透明度转成纯黑单色剪影（单色化）；SVG：先按图标位图标同一套规则清理（拒脚本/事件/外链），再把 fill / stroke 的颜色统一改成 currentColor（fill="none" 与 stroke="none" 保留），根元素缺 fill 时补 currentColor。处理后的文件沿用现有资源存储（storeAsset），不接任何外部服务。成功返回更新后的完整类型（icon 为处理后资源的引用）。',
      tags: ['space'],
    })
    .errors(errorsFor('POI_TYPE_NOT_FOUND', 'POI_ICON_INVALID'))
    .input(z.object({ id: idSchema, file: z.file() }))
    .output(poiTypeSchema),

  get: base
    .meta({ permission: 'space.poi.read' })
    .route({ method: 'GET', path: `${API_PREFIX}/pois/{id}`, summary: '点位详情', tags: ['space'] })
    .errors(errorsFor('POI_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(poiSchema),

  create: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/pois`,
      summary: '新建点位',
      description:
        '在空间底图上落一个点位；空间已配准时按配准推算经纬度。重复与过近只提示（见 poi.check），不阻止。不传 code 时按名称拼音首字母自动生成编号（韶山广场 → SSGC，同空间重复加序号 SSGC2）；传 null 表示不要编号。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND', 'POI_CODE_TAKEN'))
    .input(
      z.object({
        spaceId: idSchema,
        name: i18nTextSchema,
        pixel: pixelPointSchema,
        ...poiWritable,
      }),
    )
    .output(poiSchema),

  update: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'PATCH',
      path: `${API_PREFIX}/pois/{id}`,
      summary: '修改点位',
      tags: ['space'],
    })
    .errors(errorsFor('POI_NOT_FOUND', 'VERSION_CONFLICT', 'POI_CODE_TAKEN'))
    .input(
      z.object({
        id: idSchema,
        expectedVersion: expectedVersionSchema,
        name: i18nTextSchema.optional(),
        pixel: pixelPointSchema.optional(),
        ...poiWritable,
      }),
    )
    .output(poiSchema),

  delete: base
    .meta({ permission: 'space.poi.delete', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/pois/{id}`,
      summary: '删除点位',
      description: '软删除，可用 poi.restore 撤销。',
      tags: ['space'],
    })
    .errors(errorsFor('POI_NOT_FOUND', 'VERSION_CONFLICT'))
    .input(z.object({ id: idSchema, expectedVersion: expectedVersionSchema }))
    .output(z.object({ id: idSchema })),

  restore: base
    .meta({ permission: 'space.poi.delete', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/pois/{id}/restore`,
      summary: '恢复已删除的点位（撤销删除）',
      tags: ['space'],
    })
    .errors(errorsFor('POI_NOT_FOUND', 'POI_CODE_TAKEN'))
    .input(z.object({ id: idSchema }))
    .output(poiSchema),

  batchUpdate: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/pois/batch-update`,
      summary: '批量修改点位',
      description:
        '框选后批量移动（各自的新像素位置）或批量改分类、图标、可见档、状态；同一事务，全部成功或全部失败。',
      tags: ['space'],
    })
    .errors(errorsFor('POI_NOT_FOUND'))
    .input(
      z.object({
        items: z
          .array(
            z.object({
              id: idSchema,
              pixel: pixelPointSchema.optional(),
              typeId: idSchema.nullable().optional(),
              iconKey: poiIconKeySchema.nullable().optional(),
              displayLevel: poiDisplayLevelSchema.optional(),
              status: poiStatusSchema.optional(),
            }),
          )
          .min(1)
          .max(500),
      }),
    )
    .output(z.object({ items: z.array(poiSchema) })),

  batchDelete: base
    .meta({ permission: 'space.poi.delete', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/pois/batch-delete`,
      summary: '批量删除点位',
      tags: ['space'],
    })
    .errors(errorsFor('POI_NOT_FOUND'))
    .input(z.object({ ids: z.array(idSchema).min(1).max(500) }))
    .output(z.object({ ids: z.array(idSchema) })),

  regenerateCodes: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/spaces/{spaceId}/pois/regenerate-codes`,
      summary: '按名称重新生成编号',
      description:
        '把选中的点位（不传 ids 为本空间全部）编号改成名称拼音首字母，重复的加序号。onlyEmpty 只给还没有编号的点位生成；dryRun 只返回会怎么改、不写库。已有编号不会被自动改，只在这里由人确认后批量改。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND', 'POI_NOT_FOUND'))
    .input(
      z.object({
        spaceId: idSchema,
        ids: z.array(idSchema).min(1).max(2000).optional(),
        onlyEmpty: z.boolean().optional(),
        dryRun: z.boolean().optional(),
      }),
    )
    .output(
      z
        .object({
          items: z.array(
            z.object({
              id: idSchema,
              name: z.string(),
              before: z.string().nullable(),
              after: z.string(),
            }),
          ),
          applied: z.boolean(),
        })
        .meta({ id: 'PoiCodeRegeneration', title: '重新生成编号的结果' }),
    ),

  // 只读检测走 POST（入参含别名数组与像素点）；只读天然幂等，按契约约定声明（键可选，SDK 每次新操作自动带）
  check: base
    .meta({ permission: 'space.poi.read', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/pois/check`,
      summary: '重复与过近检测（规则版）',
      description:
        '同空间内规范化同名或别名相同算重复；同一可见档、像素距离小于阈值算过近。只读，不改数据。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND'))
    .input(
      z.object({
        spaceId: idSchema,
        name: z.string().min(1).max(200),
        pixel: pixelPointSchema,
        aliases: poiAliases.optional(),
        displayLevel: poiDisplayLevelSchema.optional(),
        excludeId: idSchema.optional(),
      }),
    )
    .output(poiConflictsSchema),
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

export const routeCheckResultSchema = z
  .object({
    issues: z.array(routeIssueSchema),
    nearPx: z.number().positive().meta({ description: '「近乎重合」阈值（原图像素）' }),
  })
  .meta({ id: 'RouteCheckResult', title: '路网检查结果' })

/** 路网：整张读、整张存（编辑器本地撤销重做），规则检查与寻路预览走同一套 @zhijing/core 纯函数。 */
export const routeNetwork = {
  get: base
    .meta({ permission: 'space.route.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/spaces/{spaceId}/route-network`,
      summary: '读取路网',
      description: '某个空间的全部节点与路段；从未保存过时返回空图（version = 0）与默认设置。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND'))
    .input(z.object({ spaceId: idSchema }))
    .output(routeNetworkSchema),

  save: base
    .meta({ permission: 'space.route.manage', idempotent: true })
    .route({
      method: 'PUT',
      path: `${API_PREFIX}/spaces/{spaceId}/route-network`,
      summary: '保存路网（整张替换）',
      description:
        '编辑器把整张图交上来，同一事务里替换节点与路段，并按配准（或比例尺）重算每段米数、按生效底图算伪经纬度。expectedVersion 对不上返回 VERSION_CONFLICT。节点或路段引用不存在的点位、设备位、节点时返回 ROUTE_NETWORK_INVALID。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND', 'VERSION_CONFLICT', 'ROUTE_NETWORK_INVALID'))
    .input(
      z.object({
        spaceId: idSchema,
        expectedVersion: expectedVersionSchema,
        nodes: z.array(routeNodeSchema).max(20_000),
        edges: z.array(routeEdgeSchema).max(40_000),
        settings: routeNetworkSettingsSchema.partial().optional(),
      }),
    )
    .output(routeNetworkSchema),

  patch: base
    .meta({ permission: 'space.route.manage', idempotent: true })
    .route({
      method: 'PATCH',
      path: `${API_PREFIX}/spaces/{spaceId}/route-network`,
      summary: '保存路网（只发改动）',
      description:
        '编辑器只交上新增 / 改动的节点与路段和要删的 ID；服务端在同一事务里按 ID 增删改，只重算受影响路段的米数，校验整张图仍然完整（路段两端都在、点位与设备位一处一挂）。expectedVersion 对不上返回 VERSION_CONFLICT。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND', 'VERSION_CONFLICT', 'ROUTE_NETWORK_INVALID'))
    .input(
      z.object({
        spaceId: idSchema,
        expectedVersion: expectedVersionSchema,
        upsertNodes: z.array(routeNodeSchema).max(20_000),
        upsertEdges: z.array(routeEdgeSchema).max(40_000),
        deleteNodeIds: z.array(idSchema).max(20_000),
        deleteEdgeIds: z.array(idSchema).max(40_000),
        settings: routeNetworkSettingsSchema.partial().optional(),
      }),
    )
    .output(routeNetworkSchema),

  slotRoutes: base
    .meta({ permission: 'space.route.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/spaces/{spaceId}/route-network/slot-routes/{slotId}`,
      summary: '设备位到全部点位的路线（路线检查）',
      description:
        '与发布时写进内容包设备层的是同一套计算：没挂上路网的设备位与点位按垂足临时吸附到最近的路（不入库），A* 求最短路线，按配准或比例尺换成米与步行分钟。到不了的点位给出原因。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND', 'DEVICE_SLOT_NOT_FOUND'))
    .input(z.object({ spaceId: idSchema, slotId: idSchema }))
    .output(slotRoutesSchema),

  check: base
    .meta({ permission: 'space.route.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/spaces/{spaceId}/route-network/check`,
      summary: '路网检查（规则版）',
      description:
        '对已保存的路网列出孤岛、没挂上路网（或挂在孤岛上）的点位与设备位、近乎重合却没连上的节点、断头路。编辑器保存前用同一个函数实时检查。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND'))
    .input(z.object({ spaceId: idSchema }))
    .output(routeCheckResultSchema),

  // 只读规划走 POST（入参含端点数组）；只读天然幂等，按契约约定声明
  plan: base
    .meta({ permission: 'space.route.read', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/spaces/{spaceId}/route-network/plan`,
      summary: '规划路线（试走）',
      description:
        '从设备位（或点位、节点）出发到一个或多个目的地：A*（距离 + 台阶惩罚），accessible 时不走台阶；optimizeOrder 时按路网重排目的地顺序（≤ 8 个精确求解，更多用最近邻 + 2-opt）。不可达时说明原因，不报错。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND'))
    .input(
      z.object({
        spaceId: idSchema,
        from: routeEndpointSchema,
        stops: z.array(routeEndpointSchema).min(1).max(20),
        accessible: z.boolean().default(false),
        optimizeOrder: z.boolean().default(false),
        at: z
          .string()
          .regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/)
          .optional()
          .meta({ description: '按这个当地时间排除不在通行时段的路段' }),
      }),
    )
    .output(routePlanSchema),

  recomputeRuns: base
    .meta({ permission: 'space.route.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/spaces/{spaceId}/route-recompute/runs`,
      summary: '最近的路网重算记录',
      description:
        '新的在前。每条记着这次是只重算了受影响的路线（mode = incremental）还是整张路网（full）、受影响多少条、为什么退回全量、耗时与结果摘要。后台据此显示「只重算了 N 条」。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND'))
    .input(z.object({ spaceId: idSchema, limit: z.int().min(1).max(100).optional() }))
    .output(z.object({ items: z.array(routeRecomputeRunSchema) })),
}

/** 空间编辑的操作记录与撤回（二期 2C）：点位 / 设备位移动、批量移动、增删与关键字段修改。 */
export const spaceOperation = {
  list: base
    .meta({ permission: 'space.poi.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/spaces/{spaceId}/operations`,
      summary: '最近的空间编辑操作',
      description:
        '新的在前（默认 50 条，最多 200）。每条带 canUndo / undoBlockedReason，界面据此决定撤回按钮能不能点。',
      tags: ['space'],
    })
    .errors(errorsFor('SPACE_NOT_FOUND'))
    .input(z.object({ spaceId: idSchema, limit: z.int().min(1).max(200).optional() }))
    .output(
      z.object({
        items: z.array(spaceOperationSchema),
        latestUndoableId: idSchema.nullable().meta({
          description: '当前可撤回的最近一条（按本人、本空间）；没有时为 null',
        }),
      }),
    ),

  undo: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/spaces/{spaceId}/operations/{id}/undo`,
      summary: '撤回一次操作',
      description:
        '整批一起回（批量移动撤一次就全回去）。对象在这次操作之后又被别人或自己改过时拒绝撤回，返回 OPERATION_CONFLICT，不会静默覆盖。撤回后自动重算受影响的路网。',
      tags: ['space'],
    })
    .errors(
      errorsFor(
        'SPACE_NOT_FOUND',
        'OPERATION_NOT_FOUND',
        'OPERATION_ALREADY_UNDONE',
        'OPERATION_CONFLICT',
        'VERSION_CONFLICT',
      ),
    )
    .input(z.object({ spaceId: idSchema, id: idSchema }))
    .output(spaceOperationUndoResultSchema),

  undoLatest: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/spaces/{spaceId}/operations/undo-latest`,
      summary: '撤回本人在这个空间最近一次操作',
      description:
        '等价于对「本人在本空间最近一次可撤回的操作」调 undo；没有可撤回的操作时返回 OPERATION_NOT_FOUND。',
      tags: ['space'],
    })
    .errors(
      errorsFor(
        'SPACE_NOT_FOUND',
        'OPERATION_NOT_FOUND',
        'OPERATION_ALREADY_UNDONE',
        'OPERATION_CONFLICT',
        'VERSION_CONFLICT',
      ),
    )
    .input(z.object({ spaceId: idSchema }))
    .output(spaceOperationUndoResultSchema),
}

/** 单个图标文件上限 512 KB */
export const POI_ICON_MAX_BYTES = 512 * 1024

export const poiIcon = {
  list: base
    .meta({ permission: 'space.poi.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/projects/{projectId}/poi-icons`,
      summary: '项目自定义点位图标',
      description: '换过的图标位；没列出的图标位用内置墨白线性图标。',
      tags: ['space'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema }))
    .output(z.object({ items: z.array(projectPoiIconSchema) })),

  upload: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/projects/{projectId}/poi-icons`,
      summary: '往图标库里加一个图标',
      description:
        'multipart 上传 SVG 或 PNG（≤ 512 KB）。按文件名命名（可另给 name）；不需要对上任何内置图标位，传几个就进几个。给 iconKey 时替换库里那一个。',
      tags: ['space'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'POI_ICON_INVALID'))
    .input(
      z.object({
        projectId: idSchema,
        file: z.file().meta({ description: 'SVG 或 PNG（≤ 512 KB）' }),
        name: z
          .string()
          .trim()
          .min(1)
          .max(60)
          .optional()
          .meta({ description: '图标库里的名字；不给就用文件名' }),
        iconKey: poiIconKeySchema
          .optional()
          .meta({ description: '替换库里已有的图标时给它的键；不给就新建一个' }),
      }),
    )
    .output(projectPoiIconSchema),

  rename: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'PATCH',
      path: `${API_PREFIX}/projects/{projectId}/poi-icons/{iconKey}`,
      summary: '改图标库里的名字',
      tags: ['space'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'POI_ICON_INVALID'))
    .input(
      z.object({
        projectId: idSchema,
        iconKey: poiIconKeySchema,
        name: z.string().trim().min(1).max(60),
      }),
    )
    .output(projectPoiIconSchema),

  remove: base
    .meta({ permission: 'space.poi.create', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/projects/{projectId}/poi-icons/{iconKey}`,
      summary: '从图标库删掉一个图标',
      description: '删掉库里这一项；用了它的点位回到内置图标。',
      tags: ['space'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema, iconKey: poiIconKeySchema }))
    .output(z.object({ iconKey: poiIconKeySchema })),
}
