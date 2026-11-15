import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Permission, Session } from '@zhijing/contract'
import { Skeleton } from '@zhijing/ui'
import { createContext, type ReactNode, useContext, useEffect } from 'react'
import { authApi, toFacingError } from '../api/auth-client.ts'
import { applySession, sessionKey } from './apply-session.ts'
import { noteSession } from './session-check.ts'

export { sessionKey }

/** 当前会话；未登录（401）时为 null，其他错误照常抛出。 */
export function useSessionQuery() {
  return useQuery({
    queryKey: sessionKey,
    queryFn: async (): Promise<Session | null> => {
      try {
        return await authApi.session()
      } catch (error) {
        if (toFacingError(error).key === 'UNAUTHENTICATED') return null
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

  // 冷开确认到的会话同步给路由门与登录痕迹（返工二 P2-2）：下次冷开时门
  // 能据痕迹并行预热分包；确认未登录则同步清痕。
  useEffect(() => {
    if (data) noteSession(data)
    else if (signedOut) noteSession(null)
  }, [data, signedOut])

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
    mutationFn: (tenantId: string) => authApi.switchTenant({ tenantId }),
    onSuccess: apply,
  })
}

/** 进入项目与返回系统走 auth/access-switch 的流程（会话整体替换 + 错误目录），这里不另设 hook。 */

export function usePreview() {
  const apply = useApplySession()
  const start = useMutation({
    mutationFn: (roleKey: string) => authApi.preview.start({ roleKey }),
    onSuccess: apply,
  })
  const stop = useMutation({ mutationFn: () => authApi.preview.stop(), onSuccess: apply })
  return { start, stop }
}

export function useLogout() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => authApi.logout(),
    onSettled: () => {
      noteSession(null) // 门的结论与登录痕迹一并清掉，下次打开回到保守路径
      client.clear()
      window.location.assign('/login')
    },
  })
}
