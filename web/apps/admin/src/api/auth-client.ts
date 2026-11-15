import { ORPCError } from '@orpc/client'
import type { LoginResult, Session } from '@zhijing/contract'
import { describeError } from '@zhijing/contract/errors'

/**
 * 认证专用客户端（B2-3）：登录页与会话门只用这十个接口。走裸 fetch +
 * 错误目录子路径（@zhijing/contract/errors），不把类型化客户端的
 * 契约整包（全部域的 zod 结构，约 480KB 原始体积）拖进登录首屏；
 * 契约整包留给登录后的外壳按需加载。接口路径/入参/出参与契约一致，
 * 错误按 oRPC 的线上格式（{code,status,message,data}）还原成
 * ORPCError，toFacingError 的映射与 @zhijing/sdk 的
 * toUserFacingError 逐字段一致，界面文案不变。
 */
// typeof 守卫：让本模块在非浏览器环境（单测 Node 进程）导入时不因 window 缺失而崩
const baseUrl =
  import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : '')

async function call<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  input?: unknown,
): Promise<T> {
  const res = await fetch(new URL(path, baseUrl), {
    method,
    ...(input !== undefined
      ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }
      : {}),
  })
  const body: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    const e = (body ?? {}) as { code?: string; message?: string; data?: unknown }
    throw new ORPCError(e.code ?? 'INTERNAL_ERROR', {
      status: res.status,
      message: e.message,
      data: e.data,
    })
  }
  return body as T
}

/** 与 @zhijing/sdk 的 UserFacingError 同形：界面只展示原因与下一步 */
export interface UserFacingError {
  key: string
  reason: string
  action: string
  status: number
  data: unknown
}

/** 把任意异常转成"原因 + 下一步"（与 sdk 的 toUserFacingError 同口径）。 */
export function toFacingError(error: unknown): UserFacingError {
  if (error instanceof ORPCError) {
    const key = String(error.code)
    return { key, ...describeError(key), status: error.status, data: error.data }
  }
  return { key: 'INTERNAL_ERROR', ...describeError('INTERNAL_ERROR'), status: 0, data: undefined }
}

export const authApi = {
  login: (input: { identifier: string; password: string }) =>
    call<LoginResult>('POST', '/v1/auth/login', input),
  verifyTwoFactor: (input: { code: string } | { recoveryCode: string }) =>
    call<LoginResult>('POST', '/v1/auth/login/two-factor', input),
  logout: () => call<{ ok: true }>('POST', '/v1/auth/logout', {}),
  session: () => call<Session>('GET', '/v1/auth/session'),
  switchTenant: (input: { tenantId: string }) => call<Session>('POST', '/v1/auth/tenant', input),
  /** 进入项目：项目必须在数据范围内，返回的会话整体替换本地会话 */
  enterProject: (input: { projectId: string }) =>
    call<Session>('POST', '/v1/auth/enter-project', input),
  /** 返回系统层：只有拥有系统级权限点的账号可以 */
  enterSystem: () => call<Session>('POST', '/v1/auth/enter-system', {}),
  stepUp: (input: { code: string } | { password: string }) =>
    call<{ validUntil: string }>('POST', '/v1/auth/step-up', input),
  requestPasswordReset: (input: { identifier: string }) =>
    call<{ accepted: true }>('POST', '/v1/auth/password/reset-request', input),
  resetPassword: (input: { token: string; newPassword: string }) =>
    call<{ ok: true }>('POST', '/v1/auth/password/reset', input),
  preview: {
    start: (input: { roleKey: string }) => call<Session>('POST', '/v1/auth/preview', input),
    stop: () => call<Session>('DELETE', '/v1/auth/preview'),
  },
}
