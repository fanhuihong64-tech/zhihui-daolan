import { SmartCoercionPlugin } from '@orpc/json-schema'
import { OpenAPIHandler } from '@orpc/openapi/fastify'
import { ORPCError, onError, ValidationError } from '@orpc/server'
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4'
import { errorCatalog } from '@zhijing/contract'
import type { RequestContext } from '../context.js'
import type { AppRouter } from '../router.js'

function toIssues(error: ValidationError) {
  return error.issues.map((issue) => ({
    path: (issue.path ?? []).map((segment) =>
      typeof segment === 'object' ? String(segment.key) : (segment as string | number),
    ),
    message: issue.message,
  }))
}

/**
 * OpenAPI（REST）处理器：
 * - SmartCoercion 按契约 schema 把查询参数字符串转成数字等类型
 * - 入参校验失败统一转成错误目录里的 VALIDATION_FAILED（带字段级 issues）
 * - 未登记的异常统一转成 INTERNAL_ERROR，详情只进日志（带 trace_id），不暴露给客户端
 */
export function createOpenApiHandler(router: AppRouter) {
  return new OpenAPIHandler<RequestContext>(router, {
    plugins: [new SmartCoercionPlugin({ schemaConverters: [new ZodToJsonSchemaConverter()] })],
    clientInterceptors: [
      onError((error, { context }) => {
        if (
          error instanceof ORPCError &&
          error.code === 'BAD_REQUEST' &&
          error.cause instanceof ValidationError
        ) {
          throw new ORPCError('VALIDATION_FAILED', {
            status: errorCatalog.VALIDATION_FAILED.status,
            message: errorCatalog.VALIDATION_FAILED.reason,
            data: { issues: toIssues(error.cause) },
            cause: error.cause,
          })
        }
        if (!(error instanceof ORPCError) || error.status >= 500) {
          context.logger.error({ err: error }, '接口内部错误')
          if (error instanceof ORPCError && error.code in errorCatalog) throw error
          throw new ORPCError('INTERNAL_ERROR', {
            status: errorCatalog.INTERNAL_ERROR.status,
            message: errorCatalog.INTERNAL_ERROR.reason,
            cause: error,
          })
        }
      }),
    ],
  })
}
