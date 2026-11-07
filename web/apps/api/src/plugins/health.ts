import type { FastifyInstance } from 'fastify'

/** 就绪检查项：D3 起注册数据库、Redis、对象存储。 */
export interface ReadinessCheck {
  name: string
  check: () => Promise<void>
}

/**
 * /healthz：存活探针，进程能响应即 200，不查依赖（避免依赖抖动导致容器被反复重启）。
 * /readyz：就绪探针，所有依赖可用才 200，否则 503 并列出失败项；负载均衡据此摘流量。
 */
export async function healthRoutes(app: FastifyInstance, checks: readonly ReadinessCheck[]) {
  app.get('/healthz', { logLevel: 'warn' }, async () => ({ status: 'ok' }))

  app.get('/readyz', { logLevel: 'warn' }, async (request, reply) => {
    const results = await Promise.all(
      checks.map(async ({ name, check }) => {
        try {
          await check()
          return { name, ok: true as const }
        } catch (error) {
          request.log.warn({ err: error, check: name }, '就绪检查失败')
          return { name, ok: false as const }
        }
      }),
    )
    const ready = results.every((result) => result.ok)
    return reply
      .code(ready ? 200 : 503)
      .send({ status: ready ? 'ready' : 'not_ready', checks: results })
  })
}
