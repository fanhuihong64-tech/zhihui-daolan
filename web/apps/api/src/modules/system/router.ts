import { contractError } from '../../auth/errors.js'
import { FixedWindowLimiter } from '../../auth/rate-limit.js'
import { os } from '../../orpc/implementer.js'

export interface SystemInfo {
  serviceName: string
  version: string
}

export interface SystemDeps {
  /** 前端错误计数（Prometheus zhijing_client_errors_total） */
  countClientError?: (kind: string) => void
  /** 每个 IP 每分钟最多收几条前端错误，默认 30 */
  clientErrorLimit?: number
}

export function createSystemRouter(info: SystemInfo, deps: SystemDeps = {}) {
  const limiter = new FixedWindowLimiter(deps.clientErrorLimit ?? 30, 60_000)
  return {
    health: os.system.health.handler(() => ({
      status: 'ok' as const,
      service: info.serviceName,
      version: info.version,
      time: new Date().toISOString(),
    })),
    /**
     * 前端错误：写一条 warn 日志（带本次请求的 trace_id；已登录时 app.ts 已给日志器补上 tenant_id、user_id），
     * 并计数。前端报来的 traceId 记为 client_trace_id，指向出错前那次 API 请求。
     */
    reportClientError: os.system.reportClientError.handler(({ input, context }) => {
      const wait = limiter.hit(context.ip ?? 'unknown')
      if (wait > 0) throw contractError('RATE_LIMITED', { retryAfterSeconds: wait })
      deps.countClientError?.(input.kind)
      context.logger.warn(
        {
          client_error: {
            kind: input.kind,
            message: input.message,
            stack: input.stack,
            componentStack: input.componentStack,
            path: input.path.split(/[?#]/)[0],
            release: input.release,
            occurredAt: input.occurredAt,
          },
          client_trace_id: input.traceId,
          userAgent: context.userAgent,
        },
        '前端错误',
      )
      return { accepted: true as const }
    }),
  }
}
