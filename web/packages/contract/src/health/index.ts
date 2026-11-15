/**
 * 项目健康检查（后台概览「健康」卡）：发布前还差什么，按项给出数量与对象。
 *
 * 六项检查覆盖内容、路网与终端三类：
 * - poi_info：点位缺名称或没落位 / 缺经纬度
 * - poi_media：点位没有图片或视频
 * - poi_english：项目启用英文时，点位没有英文讲解稿（script）
 * - poi_route：所在空间已有路网，但点位没连上
 * - device_offline：在役设备当前不在线（含从未上线）
 * - device_version：设备终端内容版本落后于它应当收到的版本
 *
 * 概览每项只带前几个对象（HEALTH_PREVIEW_LIMIT）与下一页游标；单项接口按游标翻页。
 */

import { z } from 'zod'
import { idSchema, timestampSchema } from '../conventions/index.js'

export const HEALTH_CHECK_KINDS = [
  'poi_info',
  'poi_media',
  'poi_english',
  'poi_route',
  'device_offline',
  'device_version',
] as const

export const healthCheckKindSchema = z
  .enum(HEALTH_CHECK_KINDS)
  .meta({ description: '检查项', id: 'HealthCheckKind' })

export type HealthCheckKind = z.infer<typeof healthCheckKindSchema>

/** 概览每项带的样例条数；抽屉里再用单项接口翻页。 */
export const HEALTH_PREVIEW_LIMIT = 5

export const healthIssueSchema = z
  .object({
    id: idSchema,
    label: z
      .string()
      .min(1)
      .max(200)
      .meta({ description: '点位或设备名称；点位没有名称时为「未命名点位」' }),
    detail: z.string().min(1).max(200).meta({ description: '一句话说清缺什么' }),
    spaceId: idSchema.nullable().meta({ description: '所在空间；设备没有空间时为 null' }),
    spaceName: z.string().max(200).nullable().meta({ description: '空间名；没有空间时为 null' }),
  })
  .meta({ id: 'HealthIssue', title: '健康检查问题对象' })

export const healthCheckSchema = z
  .object({
    kind: healthCheckKindSchema,
    count: z.int().nonnegative().meta({ description: '这一项的问题对象总数' }),
    items: z.array(healthIssueSchema).meta({ description: '前几条对象；翻页见单项接口' }),
    nextCursor: z.string().nullable().meta({ description: '下一页游标；没有下一页时为 null' }),
  })
  .meta({ id: 'HealthCheck', title: '一项健康检查' })

export const projectHealthSchema = z
  .object({
    projectId: idSchema,
    status: z
      .enum(['ready', 'issues'])
      .meta({ description: 'ready：六项全通过；issues：至少一项有对象' }),
    total: z.int().nonnegative().meta({ description: '六项问题对象数之和' }),
    checks: z.array(healthCheckSchema).meta({ description: '按固定顺序排列的六项检查' }),
    checkedAt: timestampSchema,
  })
  .meta({ id: 'ProjectHealth', title: '项目健康检查' })

export const healthCheckPageSchema = z
  .object({
    kind: healthCheckKindSchema,
    count: z.int().nonnegative(),
    items: z.array(healthIssueSchema),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: 'HealthCheckPage', title: '健康检查问题列表（一页）' })

export type HealthIssue = z.infer<typeof healthIssueSchema>
export type HealthCheck = z.infer<typeof healthCheckSchema>
export type ProjectHealth = z.infer<typeof projectHealthSchema>
export type HealthCheckPage = z.infer<typeof healthCheckPageSchema>
