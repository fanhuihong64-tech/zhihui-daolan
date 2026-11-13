/**
 * 登录后首屏预取（R10-2）：登录表单出现后，趁用户输入账号密码的空闲，
 * 把外壳、会话门、概览分包与契约客户端先下好——点登录后进概览时不再
 * 现下这几百 KB。只做模块预取（浏览器缓存＋模块图预热），不发业务请求、
 * 不碰会话状态；失败静默（正式登录流程自己会再加载）。
 * 时机：挂载后先等 0.9 秒（避开登录页自身的首屏测量窗口），
 * 再等一次 requestIdleCallback（无此 API 时直接执行）。
 */
const MODULES: Array<() => Promise<unknown>> = [
  () => import('../shell/session-gate.tsx'),
  () => import('../shell/app-shell.tsx'),
  () => import('../pages/overview/project-overview.tsx'),
  () => import('../api/client.ts'),
]

export function scheduleShellPrefetch(): () => void {
  let cancelled = false
  const kick = () => {
    if (cancelled) return
    for (const load of MODULES) void load().catch(() => {})
  }
  const timer = setTimeout(() => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(kick, { timeout: 2500 })
    } else {
      kick()
    }
  }, 900)
  return () => {
    cancelled = true
    clearTimeout(timer)
  }
}
