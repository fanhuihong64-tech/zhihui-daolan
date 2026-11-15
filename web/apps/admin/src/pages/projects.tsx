import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { Project } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import {
  Button,
  Checkbox,
  Field,
  IconButton,
  Input,
  icon,
  Sheet,
  useBreakpoint,
  useToast,
} from '@zhijing/ui'
import { Copy, Settings2 } from 'lucide-react'
import { type FormEvent, useRef, useState } from 'react'
import { api } from '../api/client.ts'
import { useDeviceTypes, useProjectSummaries } from '../api/queries.ts'
import { can, useSession } from '../auth/session.tsx'
import { EmptySlot, ObjButton, objButtonAttrs } from '../objects/components.tsx'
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
  const isPlatform = session.tenant.kind === 'platform'
  const scope = `${session.user.id}.${session.tenant.id}`
  const current = useCurrentProject(scope)
  const recent = useRecentProjects(scope)
  const switchProject = useSwitchProject(scope)
  const summaries = useProjectSummaries()
  const [editing, setEditing] = useState<Project | null>(null)
  const [copying, setCopying] = useState<{ id: string; name: string } | null>(null)
  const canEdit = can(session, 'project.project.update')
  const canCopy = can(session, 'project.project.create')
  // 手机档触控面积：ObjButton 的 md 是 44px；ui 按钮的 md 只有 36px，lg 才是 44px，
  // 所以齿轮在手机上放大到 lg，平板与电脑保持行内的小号，外观不变
  const mobile = useBreakpoint() === 'mobile'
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
      <EmptySlot title="项目">
        <span>这个单位还没有项目</span>
        {!isPlatform && can(session, 'project.project.create') && (
          <Link {...objButtonAttrs('primary')} to="/projects/new">
            新建项目
          </Link>
        )}
      </EmptySlot>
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
                canEdit || canCopy ? (
                  <div className="flex items-center gap-2">
                    {canCopy && (
                      <ObjButton
                        variant="secondary"
                        size={mobile ? 'md' : 'sm'}
                        ariaLabel={`复制项目：${p.name}`}
                        onPress={() => setCopying({ id: p.id, name: p.name })}
                      >
                        <Copy size={16} strokeWidth={1.75} aria-hidden="true" />
                        复制项目
                      </ObjButton>
                    )}
                    {canEdit && full && (
                      <IconButton
                        label={`项目设置：${p.name}`}
                        size={mobile ? 'lg' : 'sm'}
                        variant="ghost"
                        onClick={() => setEditing(full)}
                      >
                        <Settings2 {...icon} aria-hidden />
                      </IconButton>
                    )}
                  </div>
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
      {copying && <CopyProjectSheet project={copying} onClose={() => setCopying(null)} />}
    </>
  )
}

/**
 * 复制项目：只问新项目名。主按钮复制并进入新项目；复制中按钮转圈，
 * 失败时留下一句原因，主按钮变成重试（同一个幂等键，服务端不会建两个）。
 */
function CopyProjectSheet({
  project,
  onClose,
}: {
  project: { id: string; name: string }
  onClose: () => void
}) {
  const client = useQueryClient()
  const session = useSession()
  const scope = `${session.user.id}.${session.tenant.id}`
  const switchProject = useSwitchProject(scope)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const key = useRef(crypto.randomUUID())
  const submit = async () => {
    const trimmed = name.trim()
    if (!trimmed || busy) return
    setBusy(true)
    setError(null)
    try {
      const created = await api.project.copy(
        { id: project.id, name: trimmed },
        { context: { idempotencyKey: key.current } },
      )
      await client.invalidateQueries({ queryKey: ['project-summaries'] })
      await client.invalidateQueries({ queryKey: ['project'] })
      onClose()
      switchProject(created.id)
    } catch (err) {
      const u = toUserFacingError(err)
      setError(`${u.reason}。${u.action}`)
      setBusy(false)
    }
  }
  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose()
      }}
      title={`复制项目 · ${project.name}`}
      footer={
        <div className="flex justify-end gap-2">
          <ObjButton variant="secondary" onPress={onClose} disabled={busy}>
            取消
          </ObjButton>
          <ObjButton
            variant="primary"
            loading={busy}
            disabled={!name.trim()}
            onPress={() => void submit()}
          >
            {error ? '重试复制' : '复制并打开'}
          </ObjButton>
        </div>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {error && (
          <p role="alert" className="text-small text-status-danger">
            {error}
          </p>
        )}
        <Field label="新项目名">
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              // 名字改了就是另一次复制：换幂等键，避免服务端按旧指纹判成键复用
              key.current = crypto.randomUUID()
            }}
            maxLength={100}
            autoFocus
          />
        </Field>
      </form>
    </Sheet>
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
  const summaries = useProjectSummaries()
  // 平台方租户没有项目：入口只在客户单位里出现
  const isPlatform = session.tenant.kind === 'platform'
  // 空状态自己带主按钮；有项目时才有页头入口，一屏不出现两个主按钮
  const hasProjects = (summaries.data?.items.length ?? 0) > 0
  return (
    <Page
      title="项目一览"
      description={`${session.tenant.name} · 点卡片进入项目，右下角齿轮改名称、简称与设备类型`}
      actions={
        hasProjects && !isPlatform && can(session, 'project.project.create') ? (
          <Link {...objButtonAttrs('primary', undefined, 'sm')} to="/projects/new">
            新建项目
          </Link>
        ) : undefined
      }
    >
      <RequirePermission permission="project.project.read">
        <ProjectList />
      </RequirePermission>
    </Page>
  )
}
