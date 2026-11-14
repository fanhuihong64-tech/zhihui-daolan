import { z } from 'zod'
import { auditFieldsSchema, idSchema, timestampSchema } from '../conventions/index.js'
import { assetRefSchema, geoPointSchema, i18nTextSchema, pixelPointSchema } from './common.js'

/**
 * 空间（灵枢空间引擎的基本单位，总纲 ③）：场所 → 楼栋 → 楼层 → 区域。
 * M0 先落地"区域"（一张底图 + 两角地理配准），空间树（parentId）预留。
 */
export const spaceKindSchema = z
  .enum(['area', 'building', 'floor'])
  .meta({ description: 'area 区域（室外或整片场地）、building 楼栋、floor 楼层' })

/** 配准控制点：底图上一点的像素位置与它的真实经纬度。 */
export const georefControlPointSchema = z
  .object({
    pixel: pixelPointSchema,
    geo: geoPointSchema,
  })
  .meta({ id: 'GeorefControlPoint', title: '配准控制点' })

/** 像素 → 局部平面米（东、北）的 2×3 仿射矩阵，origin 为局部平面原点（控制点经纬度质心）。 */
export const georefTransformSchema = z
  .object({
    origin: geoPointSchema,
    matrix: z
      .tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()])
      .meta({ description: 'E = a·x + b·y + c，N = d·x + e·y + f，依次为 [a, b, c, d, e, f]' }),
  })
  .meta({ id: 'GeorefTransform', title: '配准变换' })

/**
 * 地理配准（像素 ↔ WGS-84）：
 * - corners：M0 的两角线性配准（左上、右下），要求底图正北朝上；
 * - similarity：两个控制点，等比缩放 + 旋转（底图可以不朝北）；
 * - affine：三个及以上控制点，最小二乘仿射，给出每点残差，便于找出点错的那个。
 */
export const spaceGeorefSchema = z
  .object({
    method: z.enum(['corners', 'similarity', 'affine']).meta({ description: '配准方式' }),
    topLeft: geoPointSchema
      .nullable()
      .meta({ description: '底图左上角（像素 0,0）的经纬度（推算）' }),
    bottomRight: geoPointSchema
      .nullable()
      .meta({ description: '底图右下角（像素 宽,高）的经纬度（推算）' }),
    controlPoints: z
      .array(georefControlPointSchema)
      .meta({ description: '控制点（corners 时为空）' }),
    transform: georefTransformSchema.nullable(),
    residualsMeters: z
      .array(z.number().nonnegative())
      .meta({ description: '每个控制点的残差（米）' }),
    rmsMeters: z.number().nonnegative().meta({ description: '残差均方根（米）' }),
  })
  .meta({ id: 'SpaceGeoref', title: '底图地理配准' })

/** 底图版本的切片状态。 */
export const basemapStatusSchema = z
  .enum(['queued', 'processing', 'ready', 'failed'])
  .meta({ description: 'queued 排队、processing 切片中、ready 可用、failed 失败' })

/**
 * 底图版本：每次上传生成一个，后台任务切成 512 瓦片金字塔（WebP），打包成单文件 PMTiles。
 * 瓦片坐标约定见 M2 实施计划 §3：底图第 0 级放在墨卡托第 zoomOffset 级，左上角钉在 (0°, 0°)。
 */
export const basemapVersionSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    projectId: idSchema,
    spaceId: idSchema,
    seq: z.int().positive().meta({ description: '该空间的第几版底图（1 起）' }),
    source: assetRefSchema.meta({ description: '上传的原图' }),
    archive: assetRefSchema.nullable().meta({ description: 'PMTiles 单文件（切片完成后才有）' }),
    width: z.int().positive(),
    height: z.int().positive(),
    maxLevel: z
      .int()
      .nonnegative()
      .meta({ description: '金字塔最大级（0 起；最大级 = 原图像素）' }),
    zoomOffset: z.int().nonnegative().meta({ description: '底图第 0 级对应的墨卡托缩放级' }),
    tileSize: z.int().positive(),
    tileCount: z.int().nonnegative(),
    status: basemapStatusSchema,
    stage: z
      .enum(['preparing', 'tiling', 'packing', 'storing'])
      .nullable()
      .meta({ description: '切片阶段' }),
    progress: z.number().min(0).max(1),
    error: z.string().nullable(),
    active: z.boolean().meta({ description: '是否为该空间当前生效的底图' }),
    startedAt: timestampSchema.nullable(),
    finishedAt: timestampSchema.nullable(),
  })
  .extend(auditFieldsSchema.shape)
  .meta({ id: 'BasemapVersion', title: '底图版本' })

export type BasemapVersion = z.infer<typeof basemapVersionSchema>

/** 空间上的瓦片信息（当前生效版本）：后台与终端按它配置 MapLibre 的栅格源。 */
export const spaceTilesSchema = z
  .object({
    versionId: idSchema,
    seq: z.int().positive(),
    minZoom: z.int().nonnegative(),
    maxZoom: z.int().nonnegative(),
    maxLevel: z.int().nonnegative(),
    zoomOffset: z.int().nonnegative(),
    tileSize: z.int().positive(),
    archive: assetRefSchema.meta({ description: 'PMTiles 单文件（终端离线包直接用）' }),
  })
  .meta({ id: 'SpaceTiles', title: '底图瓦片' })

export const spaceBasemapSchema = assetRefSchema
  .extend({
    width: z.int().positive().meta({ description: '底图宽（像素）' }),
    height: z.int().positive().meta({ description: '底图高（像素）' }),
  })
  .meta({ id: 'SpaceBasemap', title: '底图' })

export const spaceSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    projectId: idSchema,
    parentId: idSchema.nullable().meta({ description: '上级空间；顶层为 null' }),
    kind: spaceKindSchema,
    name: i18nTextSchema,
    floor: z.int().meta({ description: '楼层；室外与地面层为 0，地下为负数' }),
    sort: z.int().meta({ description: '同级排序，小的在前' }),
    basemap: spaceBasemapSchema.nullable().meta({ description: '底图；尚未上传时为 null' }),
    tiles: spaceTilesSchema
      .nullable()
      .meta({ description: '当前生效底图的瓦片；未切片（如数据集导入的旧底图）时为 null' }),
    compass: assetRefSchema.nullable().meta({ description: '指南针图标（终端叠加显示）' }),
    georef: spaceGeorefSchema.nullable().meta({ description: '地理配准；未配准时为 null' }),
    northBearing: z
      .number()
      .min(0)
      .lt(360)
      .meta({ description: '底图"上方"相对正北的顺时针角度（度）；0 表示上北下南' }),
    entrance: z
      .object({ geo: geoPointSchema.nullable(), pixel: pixelPointSchema.nullable() })
      .nullable()
      .meta({ description: '主入口（经纬度与底图像素，可只有其一）' }),
    poiCount: z.int().nonnegative().meta({ description: '点位数' }),
    routeCount: z.int().nonnegative().meta({ description: '道路数' }),
  })
  .extend(auditFieldsSchema.shape)
  .meta({ id: 'Space', title: '空间' })

export type Space = z.infer<typeof spaceSchema>

// ───────────────────────── 空间编辑操作记录（二期 2C 撤回） ─────────────────────────

export const spaceOperationKindSchema = z
  .enum([
    'poi_move',
    'poi_batch_move',
    'poi_update',
    'poi_create',
    'poi_delete',
    'slot_move',
    'slot_update',
    'undo',
  ])
  .meta({
    description: '操作类型：点位移动 / 批量移动 / 修改 / 新建 / 删除 / 设备位移动或修改 / 撤回',
  })

export const spaceOperationTargetSchema = z.enum(['poi', 'slot'])

/** 操作快照：只留能还原与判冲突的字段（点位与设备位共用；没有的字段不出现） */
export const spaceOperationSnapshotSchema = z
  .object({
    id: idSchema,
    version: z.int().nonnegative(),
    x: z.number().nullable().optional(),
    y: z.number().nullable().optional(),
    floor: z.int().optional(),
    heading: z.number().nullable().optional(),
    spaceId: idSchema.nullable().optional(),
    name: z.union([z.string(), i18nTextSchema]).optional(),
    status: z.string().optional(),
    typeId: idSchema.nullable().optional(),
    iconKey: z.string().nullable().optional(),
    displayLevel: z.string().optional(),
    deletedAt: timestampSchema.nullable().optional(),
  })
  .meta({ id: 'SpaceOperationSnapshot', title: '操作快照' })

export type SpaceOperationSnapshot = z.infer<typeof spaceOperationSnapshotSchema>

export const spaceOperationUndoBlockSchema = z
  .enum(['already_undone', 'conflict', 'superseded', 'forbidden'])
  .meta({
    description:
      '为什么现在不能撤回：已撤回过 · 对象在这次操作之后又被改过 · 已有更新的一次操作（只能撤最近一次）· 没有设备位管理权限',
  })

export const spaceOperationSchema = z
  .object({
    id: idSchema,
    spaceId: idSchema,
    batchId: idSchema.meta({ description: '同一次用户操作（批量移动 / 批量改）共用的批次 id' }),
    kind: spaceOperationKindSchema,
    targetType: spaceOperationTargetSchema,
    targetIds: z.array(idSchema),
    before: z.array(spaceOperationSnapshotSchema),
    after: z.array(spaceOperationSnapshotSchema),
    actorUserId: idSchema.nullable(),
    undoneAt: timestampSchema.nullable(),
    undoneBy: idSchema.nullable(),
    undoOf: idSchema.nullable().meta({ description: '撤回记录指回被撤回的那条；普通操作为 null' }),
    createdAt: timestampSchema,
    canUndo: z
      .boolean()
      .meta({ description: '现在能不能撤回（已撤回、被后改、或不是最近一次时为 false）' }),
    undoBlockedReason: spaceOperationUndoBlockSchema.nullable(),
  })
  .meta({ id: 'SpaceOperation', title: '空间编辑操作' })

export type SpaceOperation = z.infer<typeof spaceOperationSchema>

export const spaceOperationUndoResultSchema = z
  .object({
    operation: spaceOperationSchema.meta({ description: '被撤回的那条操作（已标记 undoneAt）' }),
    undo: spaceOperationSchema.meta({ description: '这次撤回本身记的一行，便于以后重做' }),
    restored: z.object({
      poiIds: z.array(idSchema),
      slotIds: z.array(idSchema),
    }),
  })
  .meta({ id: 'SpaceOperationUndoResult', title: '撤回结果' })
