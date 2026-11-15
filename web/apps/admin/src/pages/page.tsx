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
    <main className={cx('zj-page', className)}>
      <div className="zj-page__head">
        <div className="zj-page__titles">
          <h1 className="zj-page__title">{title}</h1>
          {description && <p className="zj-page__meta">{description}</p>}
        </div>
        {actions && <div className="zj-page__actions">{actions}</div>}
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
