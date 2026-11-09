import { Link } from '@tanstack/react-router'
import type { Permission } from '@zhijing/contract'
import { permissionCatalog } from '@zhijing/contract'
import { buttonClass, cx, EmptyState, icon } from '@zhijing/ui'
import { Lock } from 'lucide-react'
import type { ReactNode } from 'react'
import { can, useSession } from '../auth/session.tsx'

/** 页面框：标题、副标题（项目名等）、右侧操作；内容区宽度与外壳一致 */
export function Page({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <main
      className={cx(
        'mx-auto flex max-w-(--zj-layout-content) flex-col gap-4 p-4 tablet:gap-6 tablet:p-6 desktop:px-8',
        className,
      )}
    >
      <div className="flex flex-col gap-4 tablet:flex-row tablet:items-end tablet:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-headline text-text-primary">{title}</h1>
          {description && (
            <p className="text-small text-text-muted tablet:truncate">{description}</p>
          )}
        </div>
        {actions && (
          // 手机一行放不下时折行，按钮不再顶出右侧内边距（375 宽下「发布」曾贴右边缘）
          <div className="flex min-w-0 flex-wrap gap-2 tablet:shrink-0 tablet:flex-nowrap">
            {actions}
          </div>
        )}
      </div>
      {children}
    </main>
  )
}

/** 直接输入地址进到没有权限的页面：说明缺哪个权限点、找谁开 */
export function RequirePermission({
  permission,
  children,
}: {
  permission: Permission
  children: ReactNode
}) {
  const session = useSession()
  if (can(session, permission)) return children
  return (
    <EmptyState
      icon={<Lock {...icon} aria-hidden />}
      title="没有这一页的权限"
      description={`当前角色「${session.role.name}」没有「${permissionCatalog[permission]}」权限，请联系单位管理员开通`}
      action={
        <Link
          to="/"
          search={((prev: Record<string, unknown>) => ({ p: prev.p })) as never}
          className={buttonClass('secondary', 'sm')}
        >
          回到概览
        </Link>
      }
    />
  )
}
