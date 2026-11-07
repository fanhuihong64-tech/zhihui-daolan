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
}
