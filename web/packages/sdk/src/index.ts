/**
 * 知径 API 客户端：类型完全从 @zhijing/contract 推导，字段改名在编译期就会报错。
 * 走 OpenAPI（REST）协议，与 packages/sdk/openapi.json 描述的接口一致。
 */

import { createORPCClient, isDefinedError, ORPCError } from '@orpc/client'
import type { ContractRouterClient } from '@orpc/contract'
import { OpenAPILink } from '@orpc/openapi-client/fetch'
import { type Contract, contract, describeError, IDEMPOTENCY } from '@zhijing/contract'

/** 每次调用可附带的上下文。 */
export interface ZhijingClientContext {
  /** 写接口的幂等键；同一个操作重试时传同一个值（可用 @zhijing/core 的 generateIdempotencyKey 生成）。 */
  idempotencyKey?: string
}

export type ZhijingClient = ContractRouterClient<Contract, ZhijingClientContext>

export interface CreateZhijingClientOptions {
  /** API 根地址，如 https://api.example.com 或同源 `${location.origin}` */
  baseUrl: string | URL
  /** 每次请求附加的请求头（如登录令牌），可以是异步函数 */
  headers?:
    | Record<string, string>
    | (() => Record<string, string> | Promise<Record<string, string>>)
  /** 自定义 fetch（测试、SSR 或加超时用） */
  fetch?: typeof globalThis.fetch
}

export function createZhijingClient(options: CreateZhijingClientOptions): ZhijingClient {
  const customFetch = options.fetch
  const link = new OpenAPILink<ZhijingClientContext>(contract, {
    url: options.baseUrl,
    headers: async ({ context }) => {
      const base =
        typeof options.headers === 'function' ? await options.headers() : (options.headers ?? {})
      return context.idempotencyKey
        ? { ...base, [IDEMPOTENCY.header]: context.idempotencyKey }
        : { ...base }
    },
    ...(customFetch ? { fetch: (request, init) => customFetch(request, init) } : {}),
  })
  return createORPCClient(link)
}

/** 前端渲染错误所需的全部信息：界面只展示原因与下一步，不展示错误码。 */
export interface UserFacingError {
  key: string
  reason: string
  action: string
  status: number
  data: unknown
}

/** 把任意异常转成"原因 + 下一步"。网络错误等非契约错误归为 INTERNAL_ERROR。 */
export function toUserFacingError(error: unknown): UserFacingError {
  if (error instanceof ORPCError) {
    const key = String(error.code)
    return { key, ...describeError(key), status: error.status, data: error.data }
  }
  return { key: 'INTERNAL_ERROR', ...describeError('INTERNAL_ERROR'), status: 0, data: undefined }
}

export type { Contract }
export { isDefinedError, ORPCError }
