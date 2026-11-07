import { oc } from '@orpc/contract'
import { commonErrors } from '../errors/index.js'
import type { Permission } from '../permissions/index.js'

/**
 * 每个接口的元信息。三者至少满足其一，契约测试强制检查（"预埋"）：
 * - `public: true`：无需登录（如健康检查）
 * - `permission`：所需权限点（必须已在 permissions 登记）
 */
export interface ProcedureMeta {
  /** 所需权限点 */
  permission?: Permission
  /** 无需登录即可调用 */
  public?: boolean
  /** 写接口：接受 Idempotency-Key 请求头，24h 内同键重复提交返回同一结果 */
  idempotent?: boolean
}

/** 所有接口的起点：带上元信息类型与通用错误。 */
export const base = oc.$meta<ProcedureMeta>({}).errors(commonErrors)
