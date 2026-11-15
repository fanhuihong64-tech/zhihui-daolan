import { useNavigate } from '@tanstack/react-router'
import { levelTarget } from '../auth/access.ts'
import { useLogout, useSession } from '../auth/session.tsx'
import { EmptySlot, ObjButton } from '../objects/components.tsx'
import { LogoMark } from '../objects/logo-mark.tsx'

/**
 * 没有任何可进入的项目（access.landing === null）：一句话说清下一步，
 * 只留「退出登录」一个按钮——这时进哪个页面都没有意义。
 */
export function NoProjectLanding() {
  const logout = useLogout()
  return (
    <div className="zj-objects flex min-h-dvh items-center justify-center bg-surface-page p-6">
      <div className="flex w-full max-w-(--zj-layout-dialog) flex-col items-start gap-6">
        <LogoMark className="zj-topbar__logo" />
        <EmptySlot title="还没有可进入的项目" className="w-full">
          请管理员给你分配项目
        </EmptySlot>
        <ObjButton variant="secondary" onPress={() => logout.mutate()}>
          退出登录
        </ObjButton>
      </div>
    </div>
  )
}

/**
 * 项目管理员直接敲了系统层网址（/projects、/settings/*、/platform/*）：
 * 落在「没有这一页的权限」，给一个回项目的按钮，不白屏、不静默重定向。
 */
export function NoSystemAccess() {
  const session = useSession()
  const navigate = useNavigate()
  const target = levelTarget(session)
  return (
    <main className="zj-page">
      <EmptySlot title="没有这一页的权限" className="w-full max-w-(--zj-layout-dialog)">
        当前账号只能在自己负责的项目里工作
      </EmptySlot>
      <div>
        <ObjButton
          variant="primary"
          onPress={() =>
            void navigate(
              (target.kind === 'project'
                ? { to: target.to, search: target.search }
                : { to: '/' }) as never,
            )
          }
        >
          回到我的项目
        </ObjButton>
      </div>
    </main>
  )
}
