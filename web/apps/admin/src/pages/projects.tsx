import { useQueryClient } from '@tanstack/react-query'
import type { Project } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import {
  Button,
  Checkbox,
  EmptyState,
  Field,
  IconButton,
  Input,
  icon,
  Sheet,
  useToast,
} from '@zhijing/ui'
import { LayoutGrid, Settings2 } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { api } from '../api/client.ts'
import { useDeviceTypes, useProjectSummaries } from '../api/queries.ts'
import { can, useSession } from '../auth/session.tsx'
import { useCurrentProject, useRecentProjects, useSwitchProject } from '../shell/project.ts'
import {
  ProjectCard,
  ProjectGrid,
  ProjectGridSkeleton,
  SummaryStrip,
} from './overview/project-card.tsx'
import { Page, RequirePermission } from './page.tsx'
import { LoadError } from './states.tsx'

function ProjectList() {
  const session = useSession()
  const scope = `${session.user.id}.${session.tenant.id}`
  const current = useCurrentProject(scope)
  const recent = useRecentProjects(scope)
  const switchProject = useSwitchProject(scope)
  const summaries = useProjectSummaries()
  const [editing, setEditing] = useState<Project | null>(null)
  const canEdit = can(session, 'project.project.update')
  const now = new Date()

  if (summaries.error)
    return <LoadError error={summaries.error} onRetry={() => void summaries.refetch()} />
  if (!summaries.data) return <ProjectGridSkeleton count={2} />
  // 最近用过的在前，其余按名称
  const rank = (id: string) => {
    const i = recent.indexOf(id)
    return i === -1 ? Number.POSITIVE_INFINITY : i
  }
  const items = [...summaries.data.items].sort(
    (a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name, 'zh-CN'),
  )
  if (items.length === 0)
    return (
      <EmptyState
        icon={<LayoutGrid {...icon} aria-hidden />}
        title="这个单位还没有项目"
        description="项目由平台开通客户时一起建；建好后会以卡片出现在这里，点卡片进入项目"
      />
    )
  return (
    <>
      <SummaryStrip items={items} />
      <ProjectGrid label="本单位的项目">
        {items.map((p) => {
          const full = current.projects.find((x) => x.id === p.id)
          return (
            <ProjectCard
              key={p.id}
              project={p}
              now={now}
              onOpen={() => switchProject(p.id)}
              action={
                canEdit && full ? (
                  <IconButton
                    label={`项目设置：${p.name}`}
                    size="sm"
                    variant="ghost"
                    onClick={() => setEditing(full)}
                  >
                    <Settings2 {...icon} aria-hidden />
                  </IconButton>
                ) : undefined
              }
            />
          )
        })}
      </ProjectGrid>
      {editing && (
        <ProjectSheet
          project={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            current.refetch()
            void summaries.refetch()
          }}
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
      title="项目一览"
      description={`${session.tenant.name} · 点卡片进入项目，右下角齿轮改名称、简称与设备类型`}
    >
      <RequirePermission permission="project.project.read">
        <ProjectList />
      </RequirePermission>
    </Page>
  )
}
