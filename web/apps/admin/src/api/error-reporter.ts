import { api } from './client.ts'

/** 每次打开页面最多上报几条，防止循环报错刷爆接口（服务端另有按 IP 限流） */
const MAX_REPORTS = 20

type Kind = 'error' | 'unhandledrejection' | 'react' | 'api'

let sent = 0
const seen = new Set<string>()

/** 上报一条前端错误。失败静默（上报本身不能再制造错误）。 */
export function reportClientError(kind: Kind, error: unknown, componentStack?: string) {
  const err = error instanceof Error ? error : new Error(String(error))
  const key = `${kind}:${err.message}:${err.stack?.split('\n')[1] ?? ''}`
  if (sent >= MAX_REPORTS || seen.has(key)) return
  seen.add(key)
  sent += 1
  const release = import.meta.env.VITE_APP_VERSION
  void api.system
    .reportClientError({
      kind,
      message: err.message.slice(0, 1_000) || '(空消息)',
      ...(err.stack ? { stack: err.stack.slice(0, 8_000) } : {}),
      ...(componentStack ? { componentStack: componentStack.slice(0, 4_000) } : {}),
      // 只报路径：查询串和 hash 里可能有令牌
      path: window.location.pathname.slice(0, 512),
      ...(release ? { release: String(release).slice(0, 64) } : {}),
      occurredAt: new Date().toISOString(),
    })
    .catch(() => {})
}

/** 挂全局监听：未捕获异常与未处理的 Promise 拒绝 */
export function installErrorReporter() {
  window.addEventListener('error', (event) =>
    reportClientError('error', event.error ?? event.message),
  )
  window.addEventListener('unhandledrejection', (event) =>
    reportClientError('unhandledrejection', event.reason),
  )
}
