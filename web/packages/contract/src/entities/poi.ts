import { z } from 'zod'
import { auditFieldsSchema, idSchema } from '../conventions/index.js'
import { assetRefSchema, geoPointSchema, i18nTextSchema, pixelPointSchema } from './common.js'

/** 图标集（终端体验设计 §9.2，docs/assets/terminal-icons/）：后台 SVG 与终端 VectorDrawable 同源。 */
export const POI_ICON_KEYS = [
  'ic_poi_scenic',
  'ic_poi_exhibition',
  'ic_poi_memorial',
  'ic_poi_visitor_center',
  'ic_poi_ticket',
  'ic_poi_toilet',
  'ic_poi_toilet_accessible',
  'ic_poi_nursery',
  'ic_poi_parking',
  'ic_poi_bus',
  'ic_poi_entrance',
  'ic_poi_food',
  'ic_poi_shop',
  'ic_poi_medical',
  'ic_poi_rest',
  'ic_poi_viewpoint',
  'ic_poi_photo',
  'ic_poi_charging',
  'ic_poi_water',
  'ic_poi_info',
  'ic_poi_accessible',
] as const

export const poiIconKeySchema = z.enum(POI_ICON_KEYS).meta({ description: '图标集里的图标' })
export type PoiIconKey = z.infer<typeof poiIconKeySchema>

/**
 * 最远可见档（终端体验设计 §5.1 的三档）：far 远中近都显示；mid 中、近显示；near 只在近处显示。
 * 远处标记过密时，后台把次要点位设成 mid / near。
 */
export const poiDisplayLevelSchema = z
  .enum(['far', 'mid', 'near'])
  .meta({ description: '最远可见档：far 远中近都显示；mid 中近；near 只在近处' })

export const poiStatusSchema = z
  .enum(['active', 'hidden'])
  .meta({ description: 'active 正常；hidden 终端不显示（后台仍可编辑）' })

/** 点位类型（分类与图例，总纲 ③）。 */
export const poiTypeSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    projectId: idSchema,
    name: i18nTextSchema,
    icon: assetRefSchema.nullable().meta({ description: '类型图标' }),
    iconKey: poiIconKeySchema.nullable(),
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
    pixel: pixelPointSchema.meta({ description: '在所在空间底图上的位置' }),
    floor: z.int().meta({ description: '楼层' }),
    geo: geoPointSchema.nullable().meta({ description: 'WGS-84 位置' }),
    geoSource: geoSourceSchema.nullable(),
    icon: assetRefSchema.nullable().meta({ description: '点位自己的图标；为空时用类型图标' }),
    iconKey: poiIconKeySchema.nullable().meta({ description: '图标集图标；为空时用类型的图标' }),
    code: z.string().nullable().meta({
      description:
        '编号（同一空间内唯一）；新建时不给就按名称拼音首字母自动生成，如 韶山广场 → SSGC',
    }),
    aliases: z.array(z.string()).meta({
      description:
        '搜索别名（用户填的俗称、旧称、简称）；名称、编号、拼音由系统自动加，见 searchTerms',
    }),
    searchTerms: z.array(z.string()).meta({
      description:
        '系统自动带上的搜索词（只读）：名称、编号、名称拼音全拼与首字母。终端搜索与后台查找都用，不用用户填',
    }),
    displayLevel: poiDisplayLevelSchema,
    status: poiStatusSchema,
    labelVisible: z
      .boolean()
      .meta({ description: '地图上显示名称标签；底图已印着这个地名时设为 false，避免重复' }),
  })
  .extend(auditFieldsSchema.shape)
  .meta({ id: 'Poi', title: '点位' })

export type Poi = z.infer<typeof poiSchema>

/** 项目自定义点位图标：某个图标位换成项目自己上传的 SVG / PNG（没有就用内置墨白线性图标） */
export const projectPoiIconSchema = z
  .object({
    iconKey: poiIconKeySchema,
    asset: assetRefSchema,
    format: z.enum(['svg', 'png']),
    fileName: z.string().meta({ description: '上传时的文件名' }),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'ProjectPoiIcon', title: '项目自定义点位图标' })

export type ProjectPoiIcon = z.infer<typeof projectPoiIconSchema>
