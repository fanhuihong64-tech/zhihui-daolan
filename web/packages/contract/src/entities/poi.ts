import { z } from 'zod'
import { auditFieldsSchema, idSchema } from '../conventions/index.js'
import { assetRefSchema, geoPointSchema, i18nTextSchema, pixelPointSchema } from './common.js'

/** 点位类型（分类与图例，总纲 ③）。 */
export const poiTypeSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    projectId: idSchema,
    name: i18nTextSchema,
    icon: assetRefSchema.nullable().meta({ description: '类型图标' }),
    sort: z.int().meta({ description: '图例排序，小的在前' }),
    poiCount: z.int().nonnegative().meta({ description: '该类型的点位数' }),
  })
  .extend(auditFieldsSchema.shape)
  .meta({ id: 'PoiType', title: '点位类型' })

export type PoiType = z.infer<typeof poiTypeSchema>

/**
 * 经纬度来源：surveyed 实测（现场或可靠来源给出）、georef 由底图像素坐标按空间配准推算。
 * 推算值的精度取决于底图本身是否按比例，导览示意图上可能偏差几十米。
 */
export const geoSourceSchema = z
  .enum(['surveyed', 'georef'])
  .meta({ description: 'surveyed 实测；georef 由像素坐标按底图配准推算' })

/** 点位（POI）：地图上可被导览、搜索、指路的地点。 */
export const poiSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    projectId: idSchema,
    spaceId: idSchema.meta({ description: '所在空间' }),
    typeId: idSchema.nullable().meta({ description: '点位类型' }),
    name: i18nTextSchema,
    intro: i18nTextSchema.nullable().meta({ description: '介绍' }),
    signage: z.array(i18nTextSchema).meta({ description: '指路牌文字（逐行）' }),
    pixel: pixelPointSchema.meta({ description: '在所在空间底图上的位置' }),
    floor: z.int().meta({ description: '楼层' }),
    geo: geoPointSchema.nullable().meta({ description: 'WGS-84 位置' }),
    geoSource: geoSourceSchema.nullable(),
    icon: assetRefSchema.nullable().meta({ description: '点位自己的图标；为空时用类型图标' }),
  })
  .extend(auditFieldsSchema.shape)
  .meta({ id: 'Poi', title: '点位' })

export type Poi = z.infer<typeof poiSchema>
