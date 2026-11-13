import { z } from 'zod'
import { API_PREFIX, timestampSchema } from '../conventions/index.js'
import { base } from './base.js'

/**
 * 知径智慧导览大脑（B3-4 一期）：后台任务登记、健康巡检与运行状态。
 * 只给后台用，不改终端协议；巡检结果只存平台级，租户相关项按租户会话现算。
 */

export const brainCheckStatusSchema = z
  .enum(['ok', 'warn', 'error'])
  .meta({ id: 'BrainCheckStatus', title: '检查状态' })

export const brainCheckSchema = z
  .object({
    key: z.string(),
    name: z.string(),
    status: brainCheckStatusSchema,
    message: z.string(),
    checkedAt: timestampSchema,
    /** 最近 24 小时的状态（旧 → 新），后台画状态条 */
    history: z.array(z.object({ at: timestampSchema, status: brainCheckStatusSchema })),
  })
  .meta({ id: 'BrainCheck', title: '巡检项' })

export const brainTaskKindSchema = z
  .enum(['queue', 'cron', 'loop'])
  .meta({ id: 'BrainTaskKind', title: '任务类型' })

export const brainTaskSchema = z
  .object({
    key: z.string(),
    name: z.string(),
    kind: brainTaskKindSchema,
    description: z.string(),
    cpuHeavy: z.boolean(),
    expectedEverySeconds: z.int(),
    timeoutSeconds: z.int(),
    retry: z.string(),
    lastRunAt: timestampSchema.nullable(),
    lastStatus: z.enum(['ok', 'failed']).nullable(),
    lastDurationMs: z.int().nullable(),
    lastError: z.string().nullable(),
    runs: z.int().meta({ description: '最近保留的运行次数（最多 20）' }),
    successRate: z.number().min(0).max(1).nullable(),
    backlog: z.int().meta({ description: '该队列当前排队任务数' }),
    oldestWaitSeconds: z.number().nullable().meta({ description: '最老排队任务已等待秒数' }),
  })
  .meta({ id: 'BrainTask', title: '后台任务' })

export const brainDeadLetterSchema = z
  .object({
    queue: z.string(),
    label: z.string(),
    count: z.int(),
  })
  .meta({ id: 'BrainDeadLetter', title: '死信队列' })

export const brainOverviewSchema = z
  .object({
    status: brainCheckStatusSchema,
    checkedAt: timestampSchema.nullable(),
    durationMs: z.int().nullable(),
    counts: z.object({ ok: z.int(), warn: z.int(), error: z.int() }),
    checks: z.array(brainCheckSchema),
    tasks: z.array(brainTaskSchema),
    deadLetters: z.array(brainDeadLetterSchema),
    queueBacklog: z.object({ queued: z.int(), oldestWaitSeconds: z.number().nullable() }),
    version: z.string(),
    nodeVersion: z.string(),
    instance: z.string(),
    uptimeSeconds: z.int(),
  })
  .meta({ id: 'BrainOverview', title: '运行状态' })

export const brainRedriveInputSchema = z
  .object({
    queue: z
      .enum(['domain-events-dead', 'tts-synthesize-dead', 'phrase-synthesize-dead'])
      .meta({ description: '死信队列名' }),
    limit: z.int().min(1).max(500).default(100),
  })
  .meta({ id: 'BrainRedriveInput', title: '死信重新入队' })

export const brainRedriveOutputSchema = z
  .object({
    moved: z.int(),
    queue: z.string(),
    destination: z.string().nullable(),
  })
  .meta({ id: 'BrainRedriveResult', title: '死信重新入队结果' })

export const tenantHealthItemSchema = z
  .object({
    key: z.string(),
    name: z.string(),
    status: brainCheckStatusSchema,
    message: z.string(),
    count: z.int(),
    link: z.string(),
  })
  .meta({ id: 'TenantHealthItem', title: '项目运行提醒' })

export const tenantHealthSchema = z
  .object({
    status: brainCheckStatusSchema,
    checkedAt: timestampSchema,
    items: z.array(tenantHealthItemSchema),
  })
  .meta({ id: 'TenantHealth', title: '项目运行状态' })

const tags = ['brain']

export const brain = {
  overview: base
    .meta({ permission: 'platform.tenant.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/brain/overview`,
      summary: '运行状态（平台）',
      description:
        '知径智慧导览大脑：最近 24 小时各巡检项、后台任务运行情况、死信与队列积压。只返回平台级结果。',
      tags,
    })
    .output(brainOverviewSchema),

  patrol: base
    .meta({ permission: 'platform.tenant.read', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/brain/patrol`,
      summary: '立即巡检（平台）',
      description: '马上跑一遍全部检查项（只读查询，单次通常不超过 2 秒），返回最新运行状态。',
      tags,
    })
    .output(brainOverviewSchema),

  redrive: base
    .meta({ permission: 'platform.tenant.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/brain/dead-letters/redrive`,
      summary: '死信重新入队（平台）',
      description: '把死信队列里的任务按原队列重新入队（最多 500 条），写审计。',
      tags,
    })
    .input(brainRedriveInputSchema)
    .output(brainRedriveOutputSchema),

  tenantHealth: base
    .meta({ permission: 'project.project.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/brain/tenant-health`,
      summary: '项目运行提醒',
      description:
        '租户管理员在概览页看到的、与自己项目有关的两项：卡住 / 连续失败的下发、路网重算失败。' +
        '不看平台级检查，也不跨租户。',
      tags,
    })
    .output(tenantHealthSchema),
}

export type BrainCheckStatus = z.infer<typeof brainCheckStatusSchema>
export type BrainCheck = z.infer<typeof brainCheckSchema>
export type BrainTaskView = z.infer<typeof brainTaskSchema>
export type BrainDeadLetter = z.infer<typeof brainDeadLetterSchema>
export type BrainOverview = z.infer<typeof brainOverviewSchema>
export type BrainRedriveInput = z.infer<typeof brainRedriveInputSchema>
export type BrainRedriveOutput = z.infer<typeof brainRedriveOutputSchema>
export type TenantHealth = z.infer<typeof tenantHealthSchema>
export type TenantHealthItem = z.infer<typeof tenantHealthItemSchema>
