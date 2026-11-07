import { Link } from '@tanstack/react-router'
import { cx, focusRing } from '@zhijing/ui'
import type { ReactNode } from 'react'
import { can, useSession } from '../../auth/session.tsx'
import { PreviewShell } from '../shell.tsx'

export type SettingsTab = 'members' | 'roles' | 'audit'

const TABS = [
  {
    id: 'members',
    label: '成员',
    to: '/_preview/settings/members',
    permission: 'identity.member.read',
  },
  {
    id: 'roles',
    label: '角色与权限',
    to: '/_preview/settings/roles',
    permission: 'identity.role.read',
  },
  {
    id: 'audit',
    label: '审计日志',
    to: '/_preview/settings/audit',
    permission: 'identity.audit.read',
  },
] as const

/** 「设置」下的页面：标题 + 分节导航（按权限点隐藏没有权限的分节） */
export function SettingsPage({
  tab,
  title,
  description,
  actions,
  children,
}: {
  tab: SettingsTab
  title: string
  description: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  const session = useSession()
  const tabs = TABS.filter((t) => can(session, t.permission))
  return (
    <PreviewShell current="settings">
      <main className="mx-auto flex max-w-(--zj-layout-content) flex-col gap-6 p-4 tablet:p-6 desktop:px-8">
        <nav aria-label="设置分节" className="flex gap-6 border-b border-line-hairline">
          {tabs.map((t) => (
            <Link
              key={t.id}
              // 开发期路由是条件注册的，不在类型化路由树里，这里按 '/' 收窄类型
              to={t.to as '/'}
              aria-current={t.id === tab ? 'page' : undefined}
              className={cx(
                focusRing,
                '-mb-px border-b-2 py-3 text-body transition-colors',
                t.id === tab
                  ? 'border-accent-primary text-text-primary'
                  : 'border-transparent text-text-secondary hover:text-text-primary',
              )}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <div className="flex flex-col gap-4 tablet:flex-row tablet:items-end tablet:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-headline text-text-primary">{title}</h1>
            <p className="text-small text-text-muted">{description}</p>
          </div>
          {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
        </div>
        {children}
      </main>
    </PreviewShell>
  )
}

/** 没有这一页权限时（直接输入地址进来） */
export function NoAccess() {
  return <p className="text-body text-text-secondary">当前角色没有查看这一页的权限。</p>
}
