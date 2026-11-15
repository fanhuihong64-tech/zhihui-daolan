import { implement } from '@orpc/server'
import { AUTH_POLICY, contract, type ProcedureMeta, permissionFeature } from '@zhijing/contract'
import { contractError } from '../auth/errors.js'
import type { RequestContext } from '../context.js'
import { runIdempotent } from '../idempotency/middleware.js'

/** 按契约实现：缺实现、入参出参类型不符都会在编译期报错。 */
export const os = implement(contract).$context<RequestContext>()

/**
 * 幂等表只保存可重放的结果，不保存一次性明文：只有「开通客户 / 添加管理员」两个接口的出参带
 * generatedPassword。按契约过程名显式列出，别的接口出参即使也叫这个字段也不会被抹。
 */
const PASSWORD_REDACTING_PROCEDURES = new Set([
  'platform.createCustomer',
  'platform.createCustomerAdmin',
])

/** 存进幂等表前把一次性密码抹成 null；不在白名单里的过程原样返回 */
export function storableOutput(path: readonly string[], output: unknown): unknown {
  if (!PASSWORD_REDACTING_PROCEDURES.has(path.join('.'))) return output
  if (output && typeof output === 'object' && 'generatedPassword' in output) {
    return { ...(output as Record<string, unknown>), generatedPassword: null }
  }
  return output
}

/**
 * 统一权限中间件。读取契约里每个过程声明的 meta，三道闸同时通过才放行（M0 实施计划 §6.2）：
 * - public：直接放行
 * - 否则必须已登录（UNAUTHENTICATED）
 * - 角色视角预览中：除 allowInPreview 外所有写接口拒绝（READ_ONLY_PREVIEW）
 * - permission：① 套餐功能包已开通（FEATURE_NOT_ENABLED）② 角色拥有该权限点（PERMISSION_DENIED）
 *   ③ 数据范围由仓储按 principal.dataScope 过滤。权限点分系统级/项目级（二期 2B），
 *   系统级路由要求的是系统级权限点，只有项目级权限的账号一律没有
 * - session：只需登录（操作自己的账号与会话）
 * - stepUp：会话在有效期内完成过二次验证（STEP_UP_REQUIRED）
 * 随后是幂等中间件（见 idempotency/middleware.ts）。
 */
export const guarded = os
  .use(({ context, procedure, next }) => {
    const def = procedure['~orpc']
    const meta = def.meta as ProcedureMeta
    if (meta.public) return next()

    const { principal } = context
    if (!principal) throw contractError('UNAUTHENTICATED')

    const method = def.route.method ?? 'POST'
    if (principal.previewRoleKey && method !== 'GET' && !meta.allowInPreview) {
      throw contractError('READ_ONLY_PREVIEW')
    }

    if (meta.permission) {
      // 系统级与项目级权限点都走同一道权限闸：系统级路由要求的是系统级权限点，
      // 只有项目级权限的账号（项目管理员）天然没有，一律 PERMISSION_DENIED（二期 2B）。
      const feature = permissionFeature(meta.permission)
      if (!feature || (feature !== 'core' && !principal.features.has(feature))) {
        throw contractError('FEATURE_NOT_ENABLED', { feature: feature ?? 'unknown' })
      }
      if (!principal.permissions.has(meta.permission)) {
        throw contractError('PERMISSION_DENIED', { permission: meta.permission })
      }
    } else if (!meta.session) {
      throw contractError('PERMISSION_DENIED', { permission: 'unknown' })
    }

    if (meta.stepUp) {
      const at = principal.stepUpAt?.getTime() ?? 0
      if (Date.now() - at > AUTH_POLICY.stepUpSeconds * 1000)
        throw contractError('STEP_UP_REQUIRED')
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
      outputOf: (result) => storableOutput(path, result.output),
      replay: (value) => output(value as never),
    }),
  )
