import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { Project } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import {
  Badge,
  Button,
  Checkbox,
  type Column,
  DataTable,
  EmptyState,
  Field,
  Input,
  icon,
  Sheet,
  textLink,
  useToast,
} from '@zhijing/ui'
import { FolderKanban } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { api } from '../api/client.ts'
import { useDeviceTypes } from '../api/queries.ts'
import { can, useSession } from '../auth/session.tsx'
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
  const [editing, setEditing] = useState<Project | null>(null)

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
      key: 'short',
      header: '简称',
      mobile: 'meta',
      cell: (p) => p.shortName ?? <span className="text-text-muted">未设置</span>,
    },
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
        description="项目由平台开通客户时一起建，或用数据集导入工具导入"
      />
    )
  return (
    <>
      <DataTable
        aria-label="项目"
        rows={rows}
        columns={columns}
        getRowId={(p) => p.id}
        {...(can(session, 'project.project.update') ? { onRowOpen: setEditing } : {})}
      />
      {editing && (
        <ProjectSheet
          project={editing}
          onClose={() => setEditing(null)}
          onSaved={() => current.refetch()}
        />
      )}
    </>
  )
}

/** 项目设置：名称、简称（设备自动命名用）、本项目用哪些设备类型 */
function ProjectSheet({
  project,
  onClose,
  onSaved,
}: {
  project: Project
  onClose: () => void
  onSaved: () => void
}) {
  const client = useQueryClient()
  const { toast } = useToast()
  const types = useDeviceTypes(project.id)
  const [name, setName] = useState(project.name)
  const [shortName, setShortName] = useState(project.shortName ?? '')
  const [hidden, setHidden] = useState<Set<string>>(new Set(project.hiddenDeviceTypes))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return setError('填写项目名称')
    setBusy(true)
    setError(null)
    try {
      await api.project.update(
        {
          id: project.id,
          expectedVersion: project.version,
          name: name.trim(),
          shortName: shortName.trim() || null,
          hiddenDeviceTypes: [...hidden],
        },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
      await client.invalidateQueries({ queryKey: ['project'] })
      await client.invalidateQueries({ queryKey: ['deviceType'] })
      onSaved()
      toast({ title: '项目已保存', tone: 'success' })
      onClose()
    } catch (err) {
      const u = toUserFacingError(err)
      setError(`${u.reason}。${u.action}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={`项目设置 · ${project.name}`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="zj-project-settings" loading={busy}>
            保存
          </Button>
        </div>
      }
    >
      <form id="zj-project-settings" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {error && (
          <p role="alert" className="text-small text-status-danger">
            {error}
          </p>
        )}
        <Field label="项目名称">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
        </Field>
        <Field label="项目简称" hint={`设备自动命名用；不填时用项目代码 ${project.code}`} optional>
          <Input value={shortName} onChange={(e) => setShortName(e.target.value)} maxLength={12} />
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-small font-medium text-text-primary">
            本项目用的设备类型
          </legend>
          <p className="text-small text-text-muted">类型由平台维护；不用的可以在这里隐藏</p>
          {(types.data?.items ?? []).map((t) => (
            <Checkbox
              key={t.id}
              label={t.name}
              checked={!hidden.has(t.id)}
              disabled={t.key === 'guide'}
              onCheckedChange={(v) =>
                setHidden((h) => {
                  const next = new Set(h)
                  if (v) next.delete(t.id)
                  else next.add(t.id)
                  return next
                })
              }
            />
          ))}
        </fieldset>
      </form>
    </Sheet>
  )
}

export function ProjectsPage() {
  const session = useSession()
  return (
    <Page
      title="项目"
      description={`${session.tenant.name} · 点名称进入工作台，点行修改简称与设备类型`}
    >
      <RequirePermission permission="project.project.read">
        <ProjectList />
      </RequirePermission>
    </Page>
  )
}
