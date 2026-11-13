import type { Session } from '@zhijing/contract'
import { authApi, toFacingError } from '../api/auth-client.ts'

/**
 * 路由层会话门（R10-1）：app 路由的 beforeLoad 先问这里，未登录直接在路由层
 * 跳登录页，不触发外壳与受保护页面分包的加载。此前靠 RequireSession 渲染后
 * 整页跳转——路由器在跳转前已经把概览等分包（含契约客户端 client-*.js）拉完，
 * 未登录打开「/」白白多下上百 KB。
 * 结论缓存 30 秒（与会话查询的 staleTime 同量级，连续切页不重复问）；
 * 会话一有变化，applySession 会调 noteSession 同步，登录/登出不吃旧结论。
 *
 * 返工二 P2-1：checkSession 返回会话对象本身，不再只回 true/false。路由层
 * 拿到后直接写进 react-query 的会话缓存，外壳的 useSessionQuery 在
 * staleTime 内用这份缓存、不再发第二次 /v1/auth/session（此前冷开已登录「/」
 * 时会话被串行问两遍，进概览白白多一个往返）。
 * 三种结论：Session＝已登录；null＝明确未登录（UNAUTHENTICATED）；
 * undefined＝网络/服务端异常、结论未知——放行且不缓存，交给外壳查询的错误态。
 */
let cachedAt = 0
let cached: Promise<Session | null | undefined> | null = null

/**
 * 登录痕迹（返工二 P2-2）：localStorage 里一个不含任何敏感信息的标记，
 * 只说明「这台设备近期成功登录过」。noteSession 随会话变化同步它：
 * 确认已登录就写、确认登出就清。路由门据此决定要不要在等会话结论时
 * 并行预热外壳与当前页分包（见 router 的 beforeLoad）。
 */
const TRACE_KEY = 'zj.signed-in'

export function hasSignInTrace(): boolean {
  try {
    return localStorage.getItem(TRACE_KEY) === '1'
  } catch {
    return false
  }
}

function syncSignInTrace(session: Session | null): void {
  try {
    if (session) localStorage.setItem(TRACE_KEY, '1')
    else localStorage.removeItem(TRACE_KEY)
  } catch {
    // 隐私模式等存不下时忽略：没有痕迹只是回到「先等会话」的保守路径
  }
}

/** applySession 在每次会话变化时调用：把路由门的结论与最新会话对齐。 */
export function noteSession(session: Session | null): void {
  cachedAt = Date.now()
  cached = Promise.resolve(session)
  syncSignInTrace(session)
}

export function checkSession(): Promise<Session | null | undefined> {
  if (cached && Date.now() - cachedAt < 30_000) return cached
  cachedAt = Date.now()
  cached = authApi.session().catch((e: unknown) => {
    // 只有明确的未登录才拦；网络/服务端异常放行，交给 RequireSession 的错误态
    if (toFacingError(e).key === 'UNAUTHENTICATED') return null
    cached = null // 异常结论不缓存，下次导航重新问
    return undefined
  })
  return cached
}
