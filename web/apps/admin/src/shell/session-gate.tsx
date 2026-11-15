import { lazy, Suspense } from 'react'
import { RequireSession, SessionSkeleton } from '../auth/session.tsx'

/**
 * 登录门（B2-3）：外壳路由先过这道门，会话确认已登录才动态载入外壳包。
 * 此前 AppShell 包内才做会话检查——未登录访问 / 时，外壳与页面包先
 * 全部下载完才跳登录页（限速下多花约 3 秒与上百 KB）。现在未登录
 * 只下门这一小包；已登录也只是多一个小包，外壳随后并行载入。
 */
const AppShell = lazy(() => import('./app-shell.tsx').then((m) => ({ default: m.AppShell })))

export function SessionGate() {
  return (
    <RequireSession>
      <Suspense fallback={<SessionSkeleton />}>
        <AppShell />
      </Suspense>
    </RequireSession>
  )
}
