import type { QueryClient } from '@tanstack/react-query'
import type { Session } from '@zhijing/contract'
import { noteSession } from './session-check.ts'

export const sessionKey = ['auth', 'session'] as const

/** 平台总控页的跨客户查询（/v1/platform/*）都挂在这个键下（api/queries.ts 的 platformKeys） */
const isPlatformQuery = (key: readonly unknown[]) => key[0] === 'platform'

/**
 * 会话变化（切换单位、预览、登出）后写入新会话并刷新其余查询。
 * 换了单位时，先取消并清掉平台总控的查询：这些接口只对平台方会话开放，
 * 若跟着其余查询一起重拉，会用刚切到的客户会话打出 403（/v1/platform/customers、/v1/platform/projects）。
 * 回到总控时平台页重新挂载、按新会话重新拉取。
 */
export function applySession(client: QueryClient, session: Session | null) {
  // 路由层会话门（session-check）的结论跟着会话一起更新，登录/登出不吃旧缓存
  noteSession(session !== null)
  const previous = client.getQueryData<Session | null>(sessionKey)
  if (previous?.tenant.id !== session?.tenant.id) {
    void client.cancelQueries({ predicate: (q) => isPlatformQuery(q.queryKey) })
    client.removeQueries({ predicate: (q) => isPlatformQuery(q.queryKey) })
  }
  client.setQueryData(sessionKey, session)
  return client.invalidateQueries({
    predicate: (q) => q.queryKey[0] !== 'auth' && !isPlatformQuery(q.queryKey),
  })
}

/**
 * 平台总控查询的 enabled 回调：在「要不要拉」的那一刻读缓存里的会话，只在平台方会话里发。
 * 不用渲染时的会话上下文：切到客户单位后路由先跳转、旧页面还会再渲染一次，那时上下文里还是平台会话。
 */
export function platformOnly(client: QueryClient) {
  return () => client.getQueryData<Session | null>(sessionKey)?.tenant.kind === 'platform'
}
