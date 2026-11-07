import { Link } from '@tanstack/react-router'
import type { Project } from '@zhijing/contract'
import { Badge, type Column, DataTable, EmptyState, icon, textLink } from '@zhijing/ui'
import { FolderKanban } from 'lucide-react'
import { useSession } from '../auth/session.tsx'
import { orderProjects, useCurrentProject, useRecentProjects } from '../shell/project.ts'
import { Page, RequirePermission } from './page.tsx'
import { LoadError, RowsSkeleton } from './states.tsx'

const STATUS: Record<string, string> = { active: '进行中', archived: '已归档', draft: '筹备中' }

function ProjectList() {
  const session = useSession()
  const scope = `${session.user.id}.${session.tenant.id}`
  const current = useCurrentProject(scope)
  const recent = useRecentProjects(scope)
  const rows = orderProjects(current.projects, recent)

  const columns: Column<Project>[] = [
    {
      key: 'name',
      header: '项目',
      grow: 2,
      mobile: 'title',
      cell: (p) => (
        <Link
          to="/"
          search={{ p: p.id } as never}
          className={textLink}
          aria-current={p.id === current.project?.id ? 'true' : undefined}
        >
          {p.name}
        </Link>
      ),
    },
    { key: 'code', header: '代码', mono: true, mobile: 'meta', cell: (p) => p.code },
    {
      key: 'status',
      header: '状态',
      mobile: 'trailing',
      cell: (p) => <Badge>{STATUS[p.status] ?? p.status}</Badge>,
    },
  ]

  if (current.isPending) return <RowsSkeleton rows={2} />
  if (current.error) return <LoadError error={current.error} onRetry={current.refetch} />
  if (rows.length === 0)
    return (
      <EmptyState
        icon={<FolderKanban {...icon} aria-hidden />}
        title="这个单位还没有项目"
        description="新建项目随项目模块上线；研发期可用数据集导入工具把现场项目导进来（pnpm dataset:import）"
      />
    )
  return <DataTable aria-label="项目" rows={rows} columns={columns} getRowId={(p) => p.id} />
}

export function ProjectsPage() {
  const session = useSession()
  return (
    <Page
      title="项目"
      description={`${session.tenant.name} · 最近使用的排在前面，点名称进入该项目的工作台`}
    >
      <RequirePermission permission="project.project.read">
        <ProjectList />
      </RequirePermission>
    </Page>
  )
}
