import { Link, useSearch } from '@tanstack/react-router'
import { buttonClass, EmptyState, icon, Tag } from '@zhijing/ui'
import { ChartLine } from 'lucide-react'
import { useCurrentProject } from '../shell/project.ts'
import { Page } from './page.tsx'

export function InsightPage() {
  const { project } = useCurrentProject()
  const search = useSearch({ strict: false }) as { range?: string }
  return (
    <Page title="数据" description={project?.name ?? '—'}>
      {search.range && (
        <div className="flex items-center gap-2 text-small text-text-muted">
          时间范围 <Tag>{search.range}</Tag>
        </div>
      )}
      <EmptyState
        icon={<ChartLine {...icon} aria-hidden />}
        title="还没有数据"
        description="终端接入后，这里按天统计客流、互动与热门点位；设备接入随 M1 上线"
        action={
          <Link
            to="/devices"
            search={((prev: Record<string, unknown>) => ({ p: prev.p })) as never}
            className={buttonClass('secondary', 'sm')}
          >
            查看设备
          </Link>
        }
      />
    </Page>
  )
}
