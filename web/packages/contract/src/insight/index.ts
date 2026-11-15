/**
 * 数据统计（insight）：终端匿名互动事件经网关批量上报（见 device 域 DeviceUsageBatch），
 * 服务端写入原始表并按项目时区切日汇总，后台「数据」页只读汇总结果。
 * 口径：使用次数 = 会话数（session.started）；平均停留只算有 session.ended 的会话，
 * 单次时长封顶 2 小时；讲解听完率 = 听完数 / 播放数。原始事件保留 90 天。
 */

import { z } from 'zod'
import { base } from '../api/base.js'
import { API_PREFIX, idSchema } from '../conventions/index.js'
import { errorsFor } from '../errors/index.js'

const daySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式为 yyyy-mm-dd')
  .meta({ description: '项目时区下的日期（yyyy-mm-dd）' })

const rangeInput = z.object({
  projectId: idSchema,
  from: daySchema,
  to: daySchema,
  slotId: idSchema.nullable().default(null),
})

export const insightOverviewSchema = z
  .object({
    sessions: z.int().nonnegative().meta({ description: '使用次数（会话数）' }),
    endedSessions: z
      .int()
      .nonnegative()
      .meta({ description: '有结束事件的会话数（平均停留的分母）' }),
    avgSessionMs: z
      .number()
      .nonnegative()
      .meta({ description: '平均停留（毫秒，单次封顶 2 小时）' }),
    poiOpens: z.int().nonnegative(),
    narrationPlays: z.int().nonnegative(),
    narrationCompleted: z.int().nonnegative(),
    completionRate: z.number().min(0).max(1).meta({ description: '讲解听完率（播放为 0 时为 0）' }),
    routes: z.int().nonnegative(),
    qrHandoffs: z.int().nonnegative(),
    assistRequests: z.int().nonnegative(),
    noticeOpens: z.int().nonnegative(),
    languages: z.array(z.object({ lang: z.string(), sessions: z.int().nonnegative() })),
  })
  .meta({ id: 'InsightOverview', title: '数据概览' })

export const insightTrendSchema = z
  .object({
    granularity: z.enum(['day', 'hour']),
    buckets: z.array(
      z.object({
        bucket: z.string().meta({ description: '按天时为 yyyy-mm-dd，按小时时为 00–23' }),
        sessions: z.int().nonnegative(),
        avgSessionMs: z.number().nonnegative(),
        poiOpens: z.int().nonnegative(),
        routes: z.int().nonnegative(),
      }),
    ),
  })
  .meta({ id: 'InsightTrend', title: '数据趋势' })

export const insightTopPoisSchema = z
  .object({
    items: z.array(
      z.object({
        poiId: z.string(),
        name: z
          .string()
          .nullable()
          .meta({ description: '点位名（项目默认语言；点位已删时为 null）' }),
        opens: z.int().nonnegative(),
        narrationPlays: z.int().nonnegative(),
        narrationCompleted: z.int().nonnegative(),
        routes: z.int().nonnegative(),
      }),
    ),
  })
  .meta({ id: 'InsightTopPois', title: '热门点位' })

export const insightSlotsSchema = z
  .object({
    items: z.array(
      z.object({
        slotId: idSchema,
        label: z.string().meta({ description: '设备位名称' }),
        sessions: z.int().nonnegative(),
        avgSessionMs: z.number().nonnegative(),
        poiOpens: z.int().nonnegative(),
        routes: z.int().nonnegative(),
        assistRequests: z.int().nonnegative(),
      }),
    ),
  })
  .meta({ id: 'InsightSlots', title: '设备位对比' })

export const insight = {
  overview: base
    .meta({ permission: 'insight.stats.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/insight/overview`,
      summary: '数据概览（关键数字与语言分布）',
      tags: ['insight'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'INSIGHT_RANGE_INVALID'))
    .input(rangeInput)
    .output(insightOverviewSchema),

  trend: base
    .meta({ permission: 'insight.stats.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/insight/trend`,
      summary: '趋势（按天序列或按小时分布）',
      tags: ['insight'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'INSIGHT_RANGE_INVALID'))
    .input(rangeInput.extend({ granularity: z.enum(['day', 'hour']).default('day') }))
    .output(insightTrendSchema),

  topPois: base
    .meta({ permission: 'insight.stats.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/insight/top-pois`,
      summary: '热门点位前 10（按打开数）',
      tags: ['insight'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'INSIGHT_RANGE_INVALID'))
    .input(rangeInput)
    .output(insightTopPoisSchema),

  slots: base
    .meta({ permission: 'insight.stats.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/insight/slots`,
      summary: '设备位对比',
      tags: ['insight'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'INSIGHT_RANGE_INVALID'))
    .input(rangeInput.omit({ slotId: true }))
    .output(insightSlotsSchema),

  exportCsv: base
    .meta({ permission: 'insight.stats.export' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/insight/export`,
      summary: '导出 CSV（按天明细，记审计）',
      tags: ['insight'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'INSIGHT_RANGE_INVALID'))
    .input(rangeInput)
    .output(
      z
        .object({ filename: z.string(), csv: z.string() })
        .meta({ id: 'InsightExport', title: '数据导出' }),
    ),
}
