/**
 * 知径数据集格式 v1：把一个现场项目（空间、底图、点位、道路、设备）整理成一个目录，
 * 由 web/tools/dataset-import 幂等导入到指定租户。目录结构：
 *
 *   <数据集目录>/
 *     dataset.json        本文件描述的内容
 *     <资源文件>           底图、图标……；dataset.json 里用相对路径引用
 *
 * - 同一数据集内每个对象有稳定的 key；重复导入按 (项目, key) 更新而不是新增。
 * - 经纬度可以用 wgs84 / gcj02 / bd09 任一坐标系书写（crs 字段声明），导入时统一转成 WGS-84 入库。
 * - 点位没给经纬度、所在空间有两角配准时，导入工具按像素坐标推算（geoSource = georef）。
 */

import { z } from 'zod'
import { timestampSchema, timeZoneSchema } from '../conventions/index.js'
import { i18nTextSchema, languageSchema, pixelPointSchema } from '../entities/common.js'
import { projectKindSchema } from '../entities/project.js'
import { pixelVertexSchema, routeKindSchema } from '../entities/route.js'
import { spaceKindSchema } from '../entities/space.js'

export const DATASET_FORMAT = 'zhijing.dataset' as const
export const DATASET_VERSION = 1 as const

const keySchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, '1–64 位小写字母、数字或 . _ -，字母或数字开头')
  .meta({ description: '数据集内的稳定标识；重复导入据此更新' })

const fileSchema = z
  .string()
  .regex(/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\\:*?"<>|]+$/, '数据集目录内的相对路径，不能含 ..')
  .meta({ description: '资源文件相对数据集目录的路径' })

const fileRefSchema = z.object({ file: fileSchema })

/** 经纬度，坐标系由数据集顶层的 crs 决定 */
const lngLatSchema = z.object({
  lng: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
})

export const datasetSpaceSchema = z.object({
  key: keySchema,
  kind: spaceKindSchema,
  name: i18nTextSchema,
  floor: z.int().default(0),
  sort: z.int().default(0),
  basemap: fileRefSchema
    .extend({ width: z.int().positive(), height: z.int().positive() })
    .nullable()
    .meta({ description: '底图文件与像素尺寸' }),
  compass: fileRefSchema.nullable().default(null),
  georef: z
    .object({ topLeft: lngLatSchema, bottomRight: lngLatSchema })
    .nullable()
    .meta({ description: '两角配准：底图左上角与右下角的经纬度（底图须正北朝上）' }),
  northBearing: z.number().min(0).lt(360).default(0),
  entrance: z
    .object({
      geo: lngLatSchema.nullable().default(null),
      pixel: pixelPointSchema.nullable().default(null),
    })
    .nullable()
    .default(null),
})

export const datasetPoiTypeSchema = z.object({
  key: keySchema,
  name: i18nTextSchema,
  icon: fileRefSchema.nullable().default(null),
  sort: z.int().default(0),
})

export const datasetPoiSchema = z.object({
  key: keySchema,
  space: keySchema.meta({ description: '所在空间的 key' }),
  type: keySchema.nullable().default(null).meta({ description: '点位类型的 key' }),
  name: i18nTextSchema,
  intro: i18nTextSchema.nullable().default(null),
  pixel: pixelPointSchema,
  floor: z.int().default(0),
  geo: lngLatSchema.nullable().default(null).meta({ description: '实测经纬度；没有时留空' }),
  icon: fileRefSchema.nullable().default(null),
})

export const datasetRouteSchema = z.object({
  key: keySchema,
  space: keySchema,
  kind: routeKindSchema.default('road'),
  name: i18nTextSchema.nullable().default(null),
  points: z.array(pixelVertexSchema).min(2),
})

export const datasetDeviceSchema = z.object({
  key: keySchema,
  name: z.string().min(1).max(100),
  model: z.string().max(100).nullable().default(null),
  serialNumber: z.string().max(100).nullable().default(null),
  assetTag: z.string().max(100).nullable().default(null),
  space: keySchema.nullable().default(null),
  pixel: pixelPointSchema.nullable().default(null),
  floor: z.int().default(0),
  geo: lngLatSchema.nullable().default(null),
  lastSeenAt: timestampSchema.nullable().default(null),
  softwareVersion: z.string().max(64).nullable().default(null),
  contentVersion: z.string().max(64).nullable().default(null),
  ipAddress: z.string().max(64).nullable().default(null),
  os: z.string().max(200).nullable().default(null),
})

export const datasetSchema = z
  .object({
    format: z.literal(DATASET_FORMAT),
    version: z.literal(DATASET_VERSION),
    crs: z
      .enum(['wgs84', 'gcj02', 'bd09'])
      .meta({ description: '本文件里所有经纬度的坐标系；导入时统一转成 WGS-84' }),
    exportedAt: timestampSchema.optional(),
    project: z.object({
      code: z.string().regex(/^[A-Z0-9-]{2,32}$/),
      name: z.string().min(1).max(100),
      kind: projectKindSchema,
      status: z.enum(['draft', 'active', 'archived']).default('active'),
      address: z.string().max(200).nullable().default(null),
      timeZone: timeZoneSchema.default('Asia/Shanghai'),
      languages: z
        .preprocess(
          // M0 数据集写的是 zh：按多语言与语音 §2.1 规范成 zh-Hans
          (v) => (Array.isArray(v) ? v.map((l) => (l === 'zh' ? 'zh-Hans' : l)) : v),
          z.array(languageSchema).min(1),
        )
        .default(['zh-Hans']),
      center: lngLatSchema.nullable().default(null),
    }),
    spaces: z.array(datasetSpaceSchema).min(1),
    poiTypes: z.array(datasetPoiTypeSchema).default([]),
    pois: z.array(datasetPoiSchema).default([]),
    routes: z.array(datasetRouteSchema).default([]),
    devices: z.array(datasetDeviceSchema).default([]),
  })
  .meta({ id: 'Dataset', title: '知径数据集 v1' })

export type Dataset = z.infer<typeof datasetSchema>
export type DatasetInput = z.input<typeof datasetSchema>

/** 对外导出 JSON Schema 的数据集格式清单（codegen 读取，写到 sdk/json-schema/dataset.*.json）。 */
export const datasetSchemas = { Dataset: datasetSchema } as const

/** 结构之外的一致性检查：key 唯一、引用存在。返回问题列表，空数组表示通过。 */
export function checkDatasetReferences(dataset: Dataset): string[] {
  const issues: string[] = []
  const unique = (label: string, keys: string[]) => {
    const seen = new Set<string>()
    for (const key of keys) {
      if (seen.has(key)) issues.push(`${label} 的 key 重复：${key}`)
      seen.add(key)
    }
    return seen
  }
  const spaces = unique(
    'spaces',
    dataset.spaces.map((s) => s.key),
  )
  const types = unique(
    'poiTypes',
    dataset.poiTypes.map((t) => t.key),
  )
  unique(
    'pois',
    dataset.pois.map((p) => p.key),
  )
  unique(
    'routes',
    dataset.routes.map((r) => r.key),
  )
  unique(
    'devices',
    dataset.devices.map((d) => d.key),
  )
  for (const p of dataset.pois) {
    if (!spaces.has(p.space)) issues.push(`点位 ${p.key} 引用了不存在的空间 ${p.space}`)
    if (p.type && !types.has(p.type)) issues.push(`点位 ${p.key} 引用了不存在的类型 ${p.type}`)
  }
  for (const r of dataset.routes) {
    if (!spaces.has(r.space)) issues.push(`路线 ${r.key} 引用了不存在的空间 ${r.space}`)
  }
  for (const d of dataset.devices) {
    if (d.space && !spaces.has(d.space)) issues.push(`设备 ${d.key} 引用了不存在的空间 ${d.space}`)
  }
  return issues
}
