import { Link, useSearch } from '@tanstack/react-router'
import { buttonClass, EmptyState, icon, Tag } from '@zhijing/ui'
import { Send } from 'lucide-react'
import { useCurrentProject } from '../shell/project.ts'
import { Page, RequirePermission } from './page.tsx'

export function ReleasePage() {
  const { project } = useCurrentProject()
  const search = useSearch({ strict: false }) as { range?: string }
  return (
    <Page title="发布" description={project?.name ?? '—'}>
      <RequirePermission permission="release.version.read">
        {search.range && (
          <div className="flex items-center gap-2 text-small text-text-muted">
            时间范围 <Tag>{search.range}</Tag>
          </div>
        )}
        <EmptyState
          icon={<Send {...icon} aria-hidden />}
          title={search.range ? '这段时间没有发布记录' : '还没有发布记录'}
          description="内容改好后在这里提交发布、审批并下发到终端；发布流程随发布模块（M3）上线"
          action={
            <Link
              to="/content"
              search={((prev: Record<string, unknown>) => ({ p: prev.p })) as never}
              className={buttonClass('secondary', 'sm')}
            >
              去准备内容
            </Link>
          }
        />
      </RequirePermission>
    </Page>
  )
}
