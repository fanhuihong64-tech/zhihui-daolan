import { eventReadPermission, type Permission, type RealtimeMessage } from '@zhijing/contract'
import { contractError } from '../auth/errors.js'
import type { Principal } from '../context.js'
import { guarded } from '../orpc/implementer.js'
import type { HubMessage, RealtimeHub } from './hub.js'

export interface RealtimeOptions {
  /** 多久复核一次会话（毫秒），默认 30 秒 */
  revalidateMs?: number
  /** 复核会话：仍有效且仍在同一租户 */
  isSessionActive?: (principal: Principal) => Promise<boolean>
  /** 正在推送的连接：进程退出前（Fastify preClose）逐个结束，避免长连接挡住关闭 */
  open?: Set<() => void>
}

/** 一个订阅者能收到哪些消息：领域事件看读权限点，通知只给收件人，通话信令只给接单人 */
export function forSubscriber(principal: Principal, message: HubMessage): RealtimeMessage[] {
  if (message.kind === 'event') {
    const { event } = message
    if (event.tenantId !== principal.tenantId) return []
    const need = (eventReadPermission as Record<string, string | undefined>)[event.type]
    if (!need || !principal.permissions.has(need as Permission)) return []
    // 现场求助按项目推：数据范围是「指定项目」的人只收自己项目的告警（其余范围只推 ID，弹窗内容由接口按范围再查）
    if (event.type.startsWith('assist.') && principal.dataScope.kind === 'projects') {
      const projectId = (event.payload as { projectId?: string } | null)?.projectId
      if (!projectId || !principal.dataScope.projectIds.includes(projectId)) return []
    }
    return [
      {
        kind: 'event',
        id: event.id,
        type: event.type,
        occurredAt: event.occurredAt,
        payload: (event.payload ?? {}) as Record<string, unknown>,
      },
    ]
  }
  if (message.kind === 'signal') {
    // 通话信令只给接单人本人（同租户、仍有处理权限）；callId、SDP 不落库
    if (
      message.tenantId !== principal.tenantId ||
      message.userId !== principal.userId ||
      !principal.permissions.has('assist.request.handle')
    )
      return []
    return [{ kind: 'signal', deviceId: message.deviceId, signal: message.signal }]
  }
  return message.rows
    .filter((r) => r.userId === principal.userId)
    .map((r) => ({ kind: 'notification' as const, id: r.id, category: r.category }))
}

/** 极简异步队列：订阅回调往里推，生成器往外取；关闭后取到 undefined */
class Queue<T> {
  #items: T[] = []
  #waiters: ((v: T | undefined) => void)[] = []
  #closed = false

  push(item: T) {
    if (this.#closed) return
    const w = this.#waiters.shift()
    if (w) w(item)
    else if (this.#items.length < 500) this.#items.push(item)
  }

  close() {
    this.#closed = true
    for (const w of this.#waiters.splice(0)) w(undefined)
  }

  next(): Promise<T | undefined> {
    const item = this.#items.shift()
    if (item !== undefined) return Promise.resolve(item)
    if (this.#closed) return Promise.resolve(undefined)
    return new Promise((resolve) => this.#waiters.push(resolve))
  }
}

/** realtime.stream：SSE 事件流（oRPC 事件迭代器 → text/event-stream，保活心跳由处理器发） */
export function createRealtimeRouter(hub: RealtimeHub | undefined, options: RealtimeOptions = {}) {
  const revalidateMs = options.revalidateMs ?? 30_000
  return {
    stream: guarded.realtime.stream.handler(async function* ({ context, signal }) {
      if (!hub) throw contractError('SERVICE_UNAVAILABLE')
      const principal = context.principal
      if (!principal) throw contractError('UNAUTHENTICATED')
      const queue = new Queue<RealtimeMessage>()
      let revoked = false
      const unsubscribe = await hub.subscribe(principal.tenantId, (m) => {
        for (const out of forSubscriber(principal, m)) queue.push(out)
      })
      const timer = setInterval(() => {
        void (async () => {
          const active = options.isSessionActive
            ? await options.isSessionActive(principal).catch(() => true)
            : true
          if (!active) {
            revoked = true
            queue.close()
          }
        })()
      }, revalidateMs)
      // 清理不依赖生成器走到 finally：客户端断开时生成器可能停在 yield 上永远不再被取值，
      // 那样复核定时器会一直跑（每个周期查一次库）、订阅也不释放
      let cleaned = false
      const cleanup = async () => {
        if (cleaned) return
        cleaned = true
        clearInterval(timer)
        signal?.removeEventListener('abort', onAbort)
        options.open?.delete(onAbort)
        await unsubscribe()
      }
      const onAbort = () => {
        queue.close()
        void cleanup()
      }
      signal?.addEventListener('abort', onAbort)
      options.open?.add(onAbort)
      try {
        yield { kind: 'ready', at: new Date().toISOString() }
        for (;;) {
          const message = await queue.next()
          if (message === undefined) break
          yield message
        }
        // 会话失效：以错误结束，客户端据此跳登录页而不是重连
        if (revoked) throw contractError('UNAUTHENTICATED')
      } finally {
        await cleanup()
      }
    }),
  }
}
