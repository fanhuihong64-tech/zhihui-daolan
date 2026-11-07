import { Link } from '@tanstack/react-router'
import { buttonClass, EmptyState, icon } from '@zhijing/ui'
import { Compass } from 'lucide-react'

export function NotFoundPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-(--zj-layout-content) items-center justify-center p-6">
      <EmptyState
        icon={<Compass {...icon} aria-hidden />}
        title="没有这个页面"
        description="地址可能输错了，或这一页已经搬了家"
        action={
          <Link to="/" className={buttonClass('secondary', 'sm')}>
            回到工作台
          </Link>
        }
      />
    </main>
  )
}
