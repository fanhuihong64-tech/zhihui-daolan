import { buttonClass } from '@zhijing/ui'
import { ArrowRight } from 'lucide-react'
import { DESIGN_ENABLED } from '../router.tsx'

/** M0 占位首页：后台外壳（导航、项目切换、⌘K）在 D8 接入 */
export function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-(--zj-layout-dialog-wide) flex-col justify-center gap-6 px-6">
      <p className="text-body-large font-medium text-text-primary">知径</p>
      <div className="flex flex-col gap-2">
        <h1 className="text-display font-regular text-text-primary">导览系统后台</h1>
        <p className="text-body-large text-text-secondary">
          后台外壳在接下来的工作日接入，登录与权限已可用
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <a href="/login" className={buttonClass('primary')}>
          登录
        </a>
      </div>
      {DESIGN_ENABLED && (
        <div className="flex flex-wrap gap-3">
          <a href="/_preview" className={buttonClass('secondary')}>
            <span className="inline-flex items-center gap-2">
              查看后台样张
              <ArrowRight size={16} strokeWidth={1.5} aria-hidden />
            </span>
          </a>
          <a href="/_design" className={buttonClass('secondary')}>
            查看设计系统
          </a>
        </div>
      )}
    </main>
  )
}
