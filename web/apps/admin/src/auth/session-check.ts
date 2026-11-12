import { authApi, toFacingError } from '../api/auth-client.ts'

/**
 * 路由层会话门（R10-1）：app 路由的 beforeLoad 先问这里，未登录直接在路由层
 * 跳登录页，不触发外壳与受保护页面分包的加载。此前靠 RequireSession 渲染后
 * 整页跳转——路由器在跳转前已经把概览等分包（含契约客户端 client-*.js）拉完，
 * 未登录打开「/」白白多下上百 KB。
 * 结论缓存 30 秒（与会话查询的 staleTime 同量级，连续切页不重复问）；
 * 会话一有变化，applySession 会调 noteSession 同步，登录/登出不吃旧结论。
 */
let cachedAt = 0
let cached: Promise<boolean> | null = null

/** applySession 在每次会话变化时调用：把路由门的结论与最新会话对齐。 */
export function noteSession(known: boolean): void {
  cachedAt = Date.now()
  cached = Promise.resolve(known)
}

export function hasSession(): Promise<boolean> {
  if (cached && Date.now() - cachedAt < 30_000) return cached
  cachedAt = Date.now()
  cached = authApi
    .session()
    .then(() => true)
    .catch((e: unknown) => {
      // 只有明确的未登录才拦；网络/服务端异常放行，交给 RequireSession 的错误态
      if (toFacingError(e).key === 'UNAUTHENTICATED') return false
      cached = null // 异常结论不缓存，下次导航重新问
      return true
    })
  return cached
}
