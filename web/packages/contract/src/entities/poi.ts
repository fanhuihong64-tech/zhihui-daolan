import { z } from 'zod'
import { auditFieldsSchema, idSchema } from '../conventions/index.js'
import {
  assetRefSchema,
  geoPointSchema,
  i18nTextSchema,
  pixelPointSchema,
  poiTypeNameSchema,
} from './common.js'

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

/**
 * 点位图标键：内置图标位（POI_ICON_KEYS）或项目图标库里自动生成的 ic_poi_custom_<字母>。
 * 终端按这个键在内容包的 icons 里找项目自己的图，找不到再用内置墨白线性图标。
 */
export const poiIconKeySchema = z
  .string()
  .regex(/^ic_poi_[a-z_]+$/, '图标键只能是 ic_poi_ 开头的小写字母与下划线')
  .meta({ description: '图标键：内置图标位或项目图标库里的自定义图标' })
export type PoiIconKey = z.infer<typeof poiIconKeySchema>

/**
 * 最远可见档（终端体验设计 §5.1 的三档）：far 远中近都显示；mid 中、近显示；near 只在近处显示。
 * 远处标记过密时，后台把次要点位设成 mid / near。
 */
export const poiDisplayLevelSchema = z
  .enum(['far', 'mid', 'near'])
  .meta({ description: '最远可见档：far 远中近都显示；mid 中近；near 只在近处' })

export const poiStatusSchema = z.enum(['active', 'hidden', 'closed']).meta({
  description:
    'active 正常；hidden 终端不显示（后台仍可编辑）；closed 临时关闭：终端照常显示但变灰并写明关闭原因',
})

/** 开放时间一条规则：一周里哪几天、几点到几点（项目本地时间，HH:MM）。 */
export const poiOpenHourRuleSchema = z
  .object({
    days: z.array(z.int().min(0).max(6)).min(1).meta({ description: '星期：0=周日 … 6=周六' }),
    open: z
      .string()
      .regex(/^\d{2}:\d{2}$/)
      .meta({ description: '开始 HH:MM' }),
    close: z
      .string()
      .regex(/^\d{2}:\d{2}$/)
      .meta({ description: '结束 HH:MM（可小于开始，表示跨夜）' }),
  })
  .meta({ id: 'PoiOpenHourRule', title: '开放时间规则' })

export type PoiOpenHourRule = z.infer<typeof poiOpenHourRuleSchema>

/**
 * 点位内容积木块的编排（v1.7）：文字块至多一块、讲解音频至多一块，媒体块逐项引用 poi_media，
 * 图集块一次引用多项图片媒体（mediaIds）。不存顺序时终端按
 * 「文字 → 图集（全部图片）/ 媒体（视频逐项）→ 音频」的默认编排显示（见 @zhijing/core mergePoiBlocks）。
 */
export const poiBlockSchema = z
  .object({
    kind: z
      .enum(['text', 'media', 'audio', 'gallery'])
      .meta({ description: '文字 / 单个图片或视频 / 讲解音频 / 图集（多张图片）' }),
    mediaId: idSchema.optional().meta({ description: 'kind = media 时引用的媒体关联 id' }),
    mediaIds: z
      .array(idSchema)
      .max(200)
      .optional()
      .meta({ description: 'kind = gallery 时引用的媒体关联 id 列表（顺序即图集内顺序）' }),
  })
  .meta({ id: 'PoiBlock', title: '点位内容块' })

export type PoiBlock = z.infer<typeof poiBlockSchema>

/** 点位类型（分类与图例，总纲 ③）。 */
export const poiTypeSchema = z
  .object({
    id: idSchema,
    tenantId: idSchema,
    projectId: idSchema,
    name: poiTypeNameSchema,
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
    typeId: idSchema
      .nullable()
      .meta({ description: '第一个分类（旧字段；多分类见 typeIds，终端旧包读这个）' }),
    typeIds: z
      .array(idSchema)
      .meta({ description: '分类（可多选）；为空时按 typeId 回退。第一个同时写进 typeId' }),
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
    tags: z
      .array(z.string())
      .meta({ description: '自由标签（主题、线路等），可多选；打字即建，不预设清单' }),
    typeUnconfirmed: z
      .boolean()
      .meta({ description: '类型是按名称自动猜的、还没人确认（后台标黄提醒）' }),
    closedReason: i18nTextSchema
      .nullable()
      .meta({ description: '临时关闭原因（status = closed 时终端变灰处显示）' }),
    openHours: z
      .array(poiOpenHourRuleSchema)
      .nullable()
      .meta({ description: '开放时间规则；为空表示不对外说明（按全天开放处理）' }),
    blocks: z
      .array(poiBlockSchema)
      .nullable()
      .meta({ description: '内容积木块编排；为空用默认编排（文字→媒体→音频）' }),
  })
  .extend(auditFieldsSchema.shape)
  .meta({ id: 'Poi', title: '点位' })

export type Poi = z.infer<typeof poiSchema>

/** 项目自定义点位图标：某个图标位换成项目自己上传的 SVG / PNG（没有就用内置墨白线性图标） */
export const projectPoiIconSchema = z
  .object({
    iconKey: poiIconKeySchema,
    /** 图标库里的显示名（默认取文件名，可改） */
    name: z.string(),
    asset: assetRefSchema,
    format: z.enum(['svg', 'png']),
    fileName: z.string().meta({ description: '上传时的文件名' }),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'ProjectPoiIcon', title: '项目自定义点位图标' })

export type ProjectPoiIcon = z.infer<typeof projectPoiIconSchema>
