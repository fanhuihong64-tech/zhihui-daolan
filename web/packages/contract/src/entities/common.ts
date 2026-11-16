import { z } from 'zod'
import { idSchema } from '../conventions/index.js'

/**
 * 多语言文本：zh 必填，其他语种可选。键为 BCP 47 主语言子标签（zh、en、ja、ko……）。
 * 后台按项目支持的语种显示覆盖率；终端按访客选择的语种取值，缺失时回落到 zh。
 */
export const i18nTextSchema = z
  .object({
    zh: z.string().min(1).max(2000).meta({ description: '中文（必填）' }),
    en: z.string().min(1).max(2000).optional().meta({ description: '英文' }),
  })
  .meta({ id: 'I18nText', title: '多语言文本' })

export type I18nText = z.infer<typeof i18nTextSchema>

/** 点位类型名称的语种键：中文用 zh，繁体中文单独用 zh-Hant，其他语种用主语言子标签（en、ja、ko……） */
const poiTypeNameKeyPattern = /^(zh|zh-Hant|[a-z]{2,3})$/

/**
 * 点位类型名称：中文必填（zh），其他语种可选，键为 BCP 47 主语言子标签（en、ja、ko、fr……）。
 * 简体中文与繁体中文共用 zh 键、zh-Hant 单独存（与内容语种 zh-Hant 对应）。
 * 更新接口按语种合并：不传的键保持原值，传 null 表示删除该语种；zh 不能为 null 或空。
 * 只放宽类型名，其他多语言文本仍用 [i18nTextSchema]。
 */
export const poiTypeNameSchema = z
  .object({
    zh: z.string().min(1).max(2000).meta({ description: '中文（必填）' }),
  })
  .catchall(
    z
      .string()
      .min(1)
      .max(2000)
      .nullable()
      .optional()
      .meta({ description: '该语种的名称；null 表示删除这个语种' }),
  )
  .superRefine((value, ctx) => {
    for (const key of Object.keys(value)) {
      if (key === 'zh' || poiTypeNameKeyPattern.test(key)) continue
      ctx.addIssue({ code: 'custom', path: [key], message: '不支持的语种键' })
    }
  })
  .meta({ id: 'PoiTypeName', title: '点位类型名称' })

export type PoiTypeName = z.infer<typeof poiTypeNameSchema>

/**
 * 内容语种（BCP 47，规范化后）：中文必须带书写系统（zh-Hans / zh-Hant），其他语种只用主语言子标签（en、ja、ko……）。
 * M2 I4 起放宽（多语言与语音 §2.1）；存量的 zh 已由迁移 0008 改写为 zh-Hans。
 */
export const languageSchema = z
  .string()
  .regex(/^(zh-Hans|zh-Hant|[a-z]{2,3})$/)
  .meta({
    id: 'ContentLanguage',
    description: '内容语种（BCP 47）',
    examples: ['zh-Hans', 'en', 'ja', 'ko'],
  })

/** WGS-84 经纬度（EPSG:4326）。库内与接口一律用 WGS-84；GCJ-02 / BD-09 只在导入时出现并被转换。 */
export const geoPointSchema = z
  .object({
    lng: z.number().min(-180).max(180).meta({ description: '经度（WGS-84）' }),
    lat: z.number().min(-90).max(90).meta({ description: '纬度（WGS-84）' }),
  })
  .meta({ id: 'GeoPoint', title: 'WGS-84 经纬度' })

export type GeoPoint = z.infer<typeof geoPointSchema>

/** 底图像素坐标：原点在底图左上角，x 向右、y 向下，单位为底图原始像素。 */
export const pixelPointSchema = z
  .object({
    x: z.number().meta({ description: '横坐标（像素，向右）' }),
    y: z.number().meta({ description: '纵坐标（像素，向下）' }),
  })
  .meta({ id: 'PixelPoint', title: '底图像素坐标' })

export type PixelPoint = z.infer<typeof pixelPointSchema>

/** 对一个资源文件（图片等）的引用。文件本体经 GET /v1/assets/{id} 读取。 */
export const assetRefSchema = z
  .object({
    assetId: idSchema,
    contentType: z.string().meta({ description: 'MIME 类型', example: 'image/jpeg' }),
    byteSize: z.int().nonnegative().meta({ description: '字节数' }),
  })
  .meta({ id: 'AssetRef', title: '资源引用' })

export type AssetRef = z.infer<typeof assetRefSchema>
