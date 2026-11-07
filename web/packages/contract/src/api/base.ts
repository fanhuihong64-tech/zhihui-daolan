import { oc } from '@orpc/contract'
import { commonErrors } from '../errors/index.js'
import type { Permission } from '../permissions/index.js'

/**
 * 每个接口的元信息。public、session、permission 三者恰好其一，契约测试强制检查（"预埋"）：
 * - `public: true`：无需登录（如健康检查、登录本身）
 * - `session: true`：只需登录，操作的是自己的账号与会话（登出、2FA、切换租户）
 * - `permission`：所需权限点（必须已在 permissions 登记），服务端三道闸统一校验
 */
export interface ProcedureMeta {
  /** 所需权限点 */
  permission?: Permission
  /** 无需登录即可调用 */
  public?: boolean
  /** 只需登录，不需要权限点（仅限操作自己的账号与会话） */
  session?: boolean
  /** 敏感操作：要求会话在有效期内完成过二次验证（密码或 TOTP），否则 STEP_UP_REQUIRED */
  stepUp?: boolean
  /** 角色视角预览（只读）期间仍可调用的写接口：仅退出预览、登出 */
  allowInPreview?: boolean
  /** 写接口：接受 Idempotency-Key 请求头，24h 内同键重复提交返回同一结果 */
  idempotent?: boolean
}

/** 所有接口的起点：带上元信息类型与通用错误。 */
export const base = oc.$meta<ProcedureMeta>({}).errors(commonErrors)
