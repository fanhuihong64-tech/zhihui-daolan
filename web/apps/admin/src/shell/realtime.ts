import { useQueryClient } from '@tanstack/react-query'
import type { RealtimeMessage } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { useEffect, useState } from 'react'
import { api } from '../api/client.ts'
import { receiveAssistSignal } from './assist-call-bus.ts'
import { notificationKeys } from './notifications.tsx'
import { backoffMs, keysForEvent } from './realtime-policy.ts'

export { backoffMs, keysForEvent }

export type RealtimeStatus = 'connecting' | 'live' | 'retrying' | 'paused'

/**
 * 实时通道（SSE，见 ADR-006）：
 * - 收到事件按类型精确失效缓存；收到通知刷新铃铛与抽屉；收到通话信令交给通话模块；
 * - 连上（含重连）时全量失效一次，补上断线期间错过的变化；
 * - 页面隐藏时断开，改为每 60 秒拉一次未读数（降频），回到前台立即重连；
 * - 会话失效（被踢、登出）不重连，回登录页；
 * - 通道按会话所在单位订阅，切换单位（tenantKey 变化）时断开旧通道、按新会话重连。
 */
export function useRealtime(enabled = true, tenantKey?: string): RealtimeStatus {
  const client = useQueryClient()
  const [status, setStatus] = useState<RealtimeStatus>('connecting')

  useEffect(() => {
    if (!enabled) return
    let stopped = false
    let controller: AbortController | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let poll: ReturnType<typeof setInterval> | undefined
    let attempt = 0

    const handle = (m: RealtimeMessage) => {
      if (m.kind === 'ready') {
        attempt = 0
        setStatus('live')
        void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'auth' })
      } else if (m.kind === 'notification') {
        void client.invalidateQueries({ queryKey: notificationKeys.all })
      } else if (m.kind === 'event') {
        for (const key of keysForEvent(m.type)) void client.invalidateQueries({ queryKey: key })
      } else if (m.kind === 'signal') {
        // 现场求助通话信令：交给通话模块（assist-call.ts），这里不做别的
        receiveAssistSignal(m.signal, m.deviceId)
      }
    }

    const connect = async () => {
      if (stopped || document.visibilityState === 'hidden') return
      controller = new AbortController()
      setStatus(attempt === 0 ? 'connecting' : 'retrying')
      try {
        const stream = await api.realtime.stream(undefined, { signal: controller.signal })
        for await (const message of stream) handle(message)
      } catch (error) {
        if (controller.signal.aborted || stopped) return
        if (toUserFacingError(error).key === 'UNAUTHENTICATED') {
          const next = `${window.location.pathname}${window.location.search}`
          window.location.replace(`/login?next=${encodeURIComponent(next)}`)
          return
        }
      }
      if (stopped || controller.signal.aborted) return
      setStatus('retrying')
      timer = setTimeout(() => void connect(), backoffMs(attempt))
      attempt += 1
    }

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        controller?.abort()
        if (timer) clearTimeout(timer)
        setStatus('paused')
        poll ??= setInterval(
          () => void client.invalidateQueries({ queryKey: notificationKeys.count }),
          60_000,
        )
      } else {
        if (poll) clearInterval(poll)
        poll = undefined
        attempt = 0
        void connect()
      }
    }

    document.addEventListener('visibilitychange', onVisibility)
    void connect()
    return () => {
      stopped = true
      controller?.abort()
      if (timer) clearTimeout(timer)
      if (poll) clearInterval(poll)
      document.removeEventListener('visibilitychange', onVisibility)
    }
    // tenantKey 只用来在切换单位时重建通道
  }, [client, enabled, tenantKey])

  return status
}
