import { z } from 'zod'
import { auditFieldsSchema, idSchema } from '../conventions/index.js'
import { assetRefSchema, geoPointSchema, i18nTextSchema, pixelPointSchema } from './common.js'

/**
 * 空间（灵枢空间引擎的基本单位，总纲 ③）：场所 → 楼栋 → 楼层 → 区域。
 * M0 先落地"区域"（一张底图 + 两角地理配准），空间树（parentId）预留。
 */
export const spaceKindSchema = z
  .enum(['area', 'building', 'floor'])
  .meta({ description: 'area 区域（室外或整片场地）、building 楼栋、floor 楼层' })

/** 两角地理配准：底图左上角、右下角的 WGS-84 坐标；要求底图正北朝上、无旋转。 */
export const spaceGeorefSchema = z
  .object({
    method: z.literal('corners').meta({ description: '配准方式：corners 两角线性配准' }),
    topLeft: geoPointSchema.meta({ description: '底图左上角（像素 0,0）的经纬度' }),
    bottomRight: geoPointSchema.meta({ description: '底图右下角（像素 宽,高）的经纬度' }),
  })
  .meta({ id: 'SpaceGeoref', title: '底图地理配准' })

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
