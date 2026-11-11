/**
 * 前端错误上报：直接 POST /v1/system/client-errors，不经类型化客户端。
 * 入口（main.tsx）在页面最早阶段就装它；若它 import 客户端，SDK + 契约 +
 * zod（约 440KB 原始体积）会被拖进入口包，每个首屏都要下载——上报是
 * 低频的旁路，改走裸 fetch 后入口包只留路由与 React（B2-3 实测对比）。
 * 载荷字段与契约 reportClientError 的入参保持一致，服务端校验不变。
 */
const baseUrl = import.meta.env.VITE_API_URL || window.location.origin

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
  const body = {
    kind,
    message: err.message.slice(0, 1_000) || '(空消息)',
    ...(err.stack ? { stack: err.stack.slice(0, 8_000) } : {}),
    ...(componentStack ? { componentStack: componentStack.slice(0, 4_000) } : {}),
    // 只报路径：查询串和 hash 里可能有令牌
    path: window.location.pathname.slice(0, 512),
    ...(release ? { release: String(release).slice(0, 64) } : {}),
    occurredAt: new Date().toISOString(),
  }
  void fetch(new URL('/v1/system/client-errors', baseUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    // 页面正在关闭/刷新时也尽量送达
    keepalive: true,
  }).catch(() => {})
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
