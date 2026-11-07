import { Link } from '@tanstack/react-router'
import { buttonClass, EmptyState, icon } from '@zhijing/ui'
import { FileText } from 'lucide-react'
import { useCurrentProject } from '../shell/project.ts'
import { Page, RequirePermission } from './page.tsx'

export function ContentPage() {
  const { project } = useCurrentProject()
  return (
    <Page title="内容" description={project?.name ?? '—'}>
      <RequirePermission permission="content.asset.read">
        <EmptyState
          icon={<FileText {...icon} aria-hidden />}
          title="还没有内容"
          description="点位介绍、语音讲解、图片与视频在内容模块（M3）里编辑；现在可以先在底图上规划点位"
          action={
            <Link
              to="/space"
              search={((prev: Record<string, unknown>) => ({ p: prev.p })) as never}
              className={buttonClass('secondary', 'sm')}
            >
              去空间与点位
            </Link>
          }
        />
      </RequirePermission>
    </Page>
  )
}
