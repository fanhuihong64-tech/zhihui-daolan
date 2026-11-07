import { implement, ORPCError } from '@orpc/server'
import { contract, errorCatalog, type ProcedureMeta } from '@zhijing/contract'
import type { RequestContext } from '../context.js'
import { runIdempotent } from '../idempotency/middleware.js'

/** 按契约实现：缺实现、入参出参类型不符都会在编译期报错。 */
export const os = implement(contract).$context<RequestContext>()

/**
 * 权限闸（第 2 道：角色权限点）。读取契约里每个过程声明的 meta：
 * - public：直接放行
 * - 否则必须已登录，且拥有 meta.permission
 * 套餐闸与数据范围闸在 D7 加入。随后是幂等中间件（见 idempotency/middleware.ts）。
 */
export const guarded = os
  .use(({ context, procedure, next }) => {
    const meta = procedure['~orpc'].meta as ProcedureMeta
    if (meta.public) return next()

    const { principal } = context
    if (!principal) {
      throw new ORPCError('UNAUTHENTICATED', {
        status: errorCatalog.UNAUTHENTICATED.status,
        message: errorCatalog.UNAUTHENTICATED.reason,
      })
    }
    if (!meta.permission || !principal.permissions.has(meta.permission)) {
      throw new ORPCError('PERMISSION_DENIED', {
        status: errorCatalog.PERMISSION_DENIED.status,
        message: errorCatalog.PERMISSION_DENIED.reason,
        data: { permission: meta.permission ?? 'unknown' },
      })
    }
    return next()
  })
  /** 写接口幂等（meta.idempotent），在权限闸之后：没权限的请求不占用幂等键。 */
  .use(({ context, path, procedure, next }, input, output) =>
    runIdempotent({
      context,
      path,
      meta: procedure['~orpc'].meta as ProcedureMeta,
      input,
      next: async () => next(),
      outputOf: (result) => result.output,
      replay: (value) => output(value as never),
    }),
  )
