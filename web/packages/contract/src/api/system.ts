import { z } from 'zod'
import { API_PREFIX, timestampSchema } from '../conventions/index.js'
import { base } from './base.js'

export const healthOutputSchema = z
  .object({
    status: z.literal('ok'),
    service: z.string(),
    version: z.string(),
    time: timestampSchema,
  })
  .meta({ id: 'SystemHealth', title: '服务健康状态' })

/**
 * 后台前端错误上报（D9）。只收诊断需要的字段，长度全部封顶；服务端写结构化日志并计数，不落库。
 * 不带用户输入的表单值、Cookie 或令牌：前端只上报错误本身与发生位置。
 */
export const clientErrorInputSchema = z
  .object({
    kind: z.enum(['error', 'unhandledrejection', 'react', 'api']).meta({ description: '错误来源' }),
    message: z.string().min(1).max(1_000),
    stack: z.string().max(8_000).optional(),
    componentStack: z.string().max(4_000).optional(),
    /** 出错页面的路径（不含查询串与 hash，前端上报前裁掉） */
    path: z.string().max(512),
    /** 前端构建版本（VITE_APP_VERSION） */
    release: z.string().max(64).optional(),
    /** 出错前最后一次 API 响应带回的 x-trace-id，便于把前端错误和后端日志串起来 */
    traceId: z
      .string()
      .regex(/^[A-Za-z0-9-]{8,64}$/)
      .optional(),
    occurredAt: timestampSchema,
  })
  .meta({ id: 'ClientErrorReport', title: '前端错误上报' })

export const clientErrorOutputSchema = z
  .object({ accepted: z.literal(true) })
  .meta({ id: 'ClientErrorAccepted', title: '前端错误上报回执' })

export const system = {
  health: base
    .meta({ public: true })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/system/health`,
      summary: '服务健康状态',
      description: '无需登录。返回服务名、版本与服务器当前时间，用于客户端连通性检查。',
      tags: ['system'],
    })
    .output(healthOutputSchema),
  reportClientError: base
    .meta({ public: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/system/client-errors`,
      summary: '上报前端错误',
      description:
        '无需登录（登录页也会出错）。按来源 IP 限流（每分钟 30 条，超出返回 RATE_LIMITED）；' +
        '已登录时服务端从会话补上租户与用户，日志与请求同一个 trace_id。只写日志与指标，不落库。',
      tags: ['system'],
    })
    .input(clientErrorInputSchema)
    .output(clientErrorOutputSchema),
}
