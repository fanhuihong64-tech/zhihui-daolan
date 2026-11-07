/**
 * 错误目录（M0 实施计划 §4.2）：每个错误 = 唯一 key + 中文原因 + 建议操作 + HTTP 状态。
 * 响应只带 key（oRPC 的 code）与参数（data）；前端按目录渲染"原因 + 下一步"，界面上不出现错误码。
 */

import type { ErrorMap } from '@orpc/contract'
import { z } from 'zod'

export interface ErrorDefinition {
  /** HTTP 状态码 */
  status: number
  /** 给用户看的原因（中文） */
  reason: string
  /** 建议的下一步操作（中文） */
  action: string
  /** 错误参数的结构，前端可用来拼更具体的提示 */
  data?: z.ZodType
}

export const errorCatalog = {
  VALIDATION_FAILED: {
    status: 400,
    reason: '提交的内容不符合要求',
    action: '按提示修改标出的字段后重新提交',
    data: z.object({
      issues: z.array(
        z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() }),
      ),
    }),
  },
  INVALID_CURSOR: {
    status: 400,
    reason: '翻页位置已失效',
    action: '回到第一页重新加载列表',
  },
  UNAUTHENTICATED: {
    status: 401,
    reason: '登录已过期或尚未登录',
    action: '重新登录后再试',
  },
  PERMISSION_DENIED: {
    status: 403,
    reason: '当前账号没有这项操作的权限',
    action: '联系管理员为你的角色开通相应权限',
    data: z.object({ permission: z.string() }),
  },
  FEATURE_NOT_ENABLED: {
    status: 403,
    reason: '当前套餐未开通这项功能',
    action: '联系管理员开通对应功能包',
    data: z.object({ feature: z.string() }),
  },
  NOT_FOUND: {
    status: 404,
    reason: '要找的内容不存在或已被删除',
    action: '刷新页面确认，或到回收站查看',
  },
  PROJECT_NOT_FOUND: {
    status: 404,
    reason: '项目不存在或已被删除',
    action: '返回项目列表重新选择',
    data: z.object({ projectId: z.string() }),
  },
  SPACE_NOT_FOUND: {
    status: 404,
    reason: '空间不存在或已被删除',
    action: '返回空间列表重新选择',
    data: z.object({ spaceId: z.string() }),
  },
  DEVICE_NOT_FOUND: {
    status: 404,
    reason: '设备不存在或已被删除',
    action: '返回设备列表重新选择',
    data: z.object({ deviceId: z.string() }),
  },
  ASSET_NOT_FOUND: {
    status: 404,
    reason: '文件不存在或已被删除',
    action: '刷新页面；如果仍然缺失，重新上传该文件',
    data: z.object({ assetId: z.string() }),
  },
  VERSION_CONFLICT: {
    status: 409,
    reason: '内容已被他人修改',
    action: '查看最新版本，合并你的修改后再保存',
    data: z.object({
      currentVersion: z.int().nonnegative(),
      updatedAt: z.string(),
      updatedBy: z.string().nullable(),
    }),
  },
  IDEMPOTENCY_KEY_REUSED: {
    status: 422,
    reason: '同一个操作标识被用于不同的提交内容',
    action: '刷新页面后重新发起操作',
  },
  IDEMPOTENCY_IN_PROGRESS: {
    status: 409,
    reason: '同一个操作正在处理中',
    action: '稍等几秒再刷新查看结果，不要重复提交',
  },
  RATE_LIMITED: {
    status: 429,
    reason: '操作太频繁了',
    action: '稍等片刻再试',
    data: z.object({ retryAfterSeconds: z.int().nonnegative() }),
  },
  INTERNAL_ERROR: {
    status: 500,
    reason: '服务器出了点问题',
    action: '稍后重试；如果一直出现，把页面右下角的追踪号发给技术支持',
  },
  SERVICE_UNAVAILABLE: {
    status: 503,
    reason: '服务正在维护或暂时不可用',
    action: '稍后重试',
  },
} as const satisfies Record<string, ErrorDefinition>

export type ErrorKey = keyof typeof errorCatalog

export const ERROR_KEYS = Object.keys(errorCatalog) as ErrorKey[]

type ErrorMapFor<K extends ErrorKey> = {
  [P in K]: (typeof errorCatalog)[P] extends { data: infer D extends z.ZodType }
    ? { status: number; message: string; data: D }
    : { status: number; message: string }
}

/** 从错误目录挑出若干 key，转成 oRPC 的 errorMap（message 用中文原因）。 */
export function errorsFor<const K extends ErrorKey>(...keys: K[]): ErrorMapFor<K> {
  const map: Record<string, { status: number; message: string; data?: z.ZodType }> = {}
  for (const key of keys) {
    const def: ErrorDefinition = errorCatalog[key]
    map[key] = def.data
      ? { status: def.status, message: def.reason, data: def.data }
      : { status: def.status, message: def.reason }
  }
  return map as ErrorMapFor<K> & ErrorMap
}

/** 每个接口都可能返回的通用错误。 */
export const commonErrors = errorsFor(
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'FEATURE_NOT_ENABLED',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'SERVICE_UNAVAILABLE',
)

/** 前端渲染错误时取用：key → 原因 + 下一步。未知 key 回落到 INTERNAL_ERROR。 */
export function describeError(key: string): { reason: string; action: string } {
  const def: ErrorDefinition =
    key in errorCatalog ? errorCatalog[key as ErrorKey] : errorCatalog.INTERNAL_ERROR
  return { reason: def.reason, action: def.action }
}
