import { useQueryClient } from '@tanstack/react-query'
import type { RealtimeMessage } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { useEffect, useState } from 'react'
import { api } from '../api/client.ts'
import { notificationKeys } from './notifications.tsx'

export type RealtimeStatus = 'connecting' | 'live' | 'retrying' | 'paused'

/** 断线重连：1s 起指数退避，上限 30s，带 ±20% 抖动，避免同时断线的页面一起重连 */
export function backoffMs(attempt: number, random = Math.random): number {
  const base = Math.min(30_000, 1000 * 2 ** attempt)
  return Math.round(base * (0.8 + random() * 0.4))
}

/** 领域事件 → 要失效的查询（精确失效，不整页刷新） */
export function keysForEvent(type: string): (readonly unknown[])[] {
  if (type.startsWith('identity.member.')) return [['member'], ['audit']]
  if (type.startsWith('identity.role.')) return [['role'], ['member'], ['audit']]
  if (type.startsWith('project.')) return [['project']]
  return []
}

/**
 * 实时通道（SSE，见 ADR-006）：
 * - 收到事件按类型精确失效缓存；收到通知刷新铃铛与抽屉；
 * - 连上（含重连）时全量失效一次，补上断线期间错过的变化；
 * - 页面隐藏时断开，改为每 60 秒拉一次未读数（降频），回到前台立即重连；
 * - 会话失效（被踢、登出）不重连，回登录页。
 */
export function useRealtime(enabled = true): RealtimeStatus {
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
      } else {
        for (const key of keysForEvent(m.type)) void client.invalidateQueries({ queryKey: key })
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
  }, [client, enabled])

  return status
}
