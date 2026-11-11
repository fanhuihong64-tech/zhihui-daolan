import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Permission, Session } from '@zhijing/contract'
import { Skeleton } from '@zhijing/ui'
import { createContext, type ReactNode, useContext, useEffect } from 'react'
import { toUserFacingError } from '@zhijing/sdk'
import { api } from '../api/client.ts'
import { applySession, sessionKey } from './apply-session.ts'

export { sessionKey }

/** 当前会话；未登录（401）时为 null，其他错误照常抛出。 */
export function useSessionQuery() {
  return useQuery({
    queryKey: sessionKey,
    queryFn: async (): Promise<Session | null> => {
      try {
        return await api.auth.session()
      } catch (error) {
        if (toUserFacingError(error).key === 'UNAUTHENTICATED') return null
        throw error
      }
    },
    retry: false,
    staleTime: 60_000,
  })
}

const SessionContext = createContext<Session | null>(null)

/** 已登录页面里取会话（必须在 RequireSession 之内）。 */
export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession 必须在 RequireSession 内使用')
  return session
}

/** 菜单与按钮按权限点隐藏；后端每个接口仍会强制校验，这里只是体验。 */
export function can(session: Session, permission: Permission): boolean {
  return session.permissions.includes(permission)
}

/** 会话确认中的整页骨架（外壳包还没下载时也用它，见 shell/session-gate）。 */
export function SessionSkeleton() {
  return (
    <div aria-busy className="flex h-dvh flex-col gap-3 p-6">
      <Skeleton className="w-1/3" />
      <Skeleton className="w-1/2" />
    </div>
  )
}

/** 需要登录的页面：未登录跳到登录页，登录后回到原页面。 */
export function RequireSession({ children }: { children: ReactNode }) {
  const { data, isPending, isError } = useSessionQuery()
  const signedOut = !isPending && !isError && data === null

  useEffect(() => {
    if (signedOut) {
      const next = `${window.location.pathname}${window.location.search}`
      window.location.replace(`/login?next=${encodeURIComponent(next)}`)
    }
  }, [signedOut])

  if (!data) return <SessionSkeleton />
  return <SessionContext.Provider value={data}>{children}</SessionContext.Provider>
}

/** 会话变化（切换租户、预览、登出）后：写入新会话并让其余查询重新拉取（规则见 applySession）。 */
function useApplySession() {
  const client = useQueryClient()
  return (session: Session | null) => void applySession(client, session)
}

export function useSwitchTenant() {
  const apply = useApplySession()
  return useMutation({
    mutationFn: (tenantId: string) => api.auth.switchTenant({ tenantId }),
    onSuccess: apply,
  })
}

export function usePreview() {
  const apply = useApplySession()
  const start = useMutation({
    mutationFn: (roleKey: string) => api.auth.preview.start({ roleKey }),
    onSuccess: apply,
  })
  const stop = useMutation({ mutationFn: () => api.auth.preview.stop(), onSuccess: apply })
  return { start, stop }
}

export function useLogout() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.auth.logout({}),
    onSettled: () => {
      client.clear()
      window.location.assign('/login')
    },
  })
}
