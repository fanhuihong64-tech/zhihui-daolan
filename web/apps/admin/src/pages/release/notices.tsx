import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { NoticeLevel, NoticeScopeKind, Notice as NoticeT, Project } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import {
  Badge,
  type BadgeTone,
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  Field,
  Input,
  icon,
  Notice,
  RadioGroup,
  Select,
  Textarea,
  useToast,
} from '@zhijing/ui'
import { Megaphone, Pencil, Plus, Trash2 } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { api } from '../../api/client.ts'
import { useDeviceGroups, useDeviceSlots, useNotices } from '../../api/queries.ts'
import { can, useSession } from '../../auth/session.tsx'
import { ObjButton } from '../../objects/components.tsx'
import { useCurrentProject } from '../../shell/project.ts'
import { LANG_LABELS } from '../customize/model.ts'
import { formatMoment, isoToZonedInput, zonedInputToIso } from '../format.ts'
import { Page, RequirePermission } from '../page.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'

const STATUS_TONE: Record<NoticeT['status'], BadgeTone> = {
  upcoming: 'info',
  active: 'success',
  expired: 'neutral',
}
const STATUS_LABEL: Record<NoticeT['status'], string> = {
  upcoming: '未生效',
  active: '生效中',
  expired: '已过期',
}

const langName = (lang: string) => LANG_LABELS[lang]?.name ?? lang

function NoticeEditor({
  project,
  notice,
  onClose,
}: {
  project: Project
  notice: NoticeT | null
  onClose: () => void
}) {
  const groups = useDeviceGroups(project.id)
  const slots = useDeviceSlots(project.id)
  const languages = project.languages
  const defaultLang = languages[0] ?? 'zh-Hans'
  const tz = project.timeZone
  const [titles, setTitles] = useState<Record<string, string>>({})
  const [bodies, setBodies] = useState<Record<string, string>>({})
  const [level, setLevel] = useState<NoticeLevel>('normal')
  const [scopeKind, setScopeKind] = useState<NoticeScopeKind>('all')
  const [groupId, setGroupId] = useState('')
  const [slotId, setSlotId] = useState('')
  const [startsAt, setStartsAt] = useState('')
  const [endsAt, setEndsAt] = useState('')
  const [forever, setForever] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()
  const client = useQueryClient()

  useEffect(() => {
    if (notice) {
      setTitles(notice.title)
      setBodies(notice.body)
      setLevel(notice.level)
      setScopeKind(notice.scopeKind)
      setGroupId(notice.scopeGroupId ?? '')
      setSlotId(notice.scopeSlotId ?? '')
      setStartsAt(isoToZonedInput(notice.startsAt, tz))
      setForever(notice.endsAt == null)
      setEndsAt(notice.endsAt ? isoToZonedInput(notice.endsAt, tz) : '')
    } else {
      const now = new Date()
      setTitles({})
      setBodies({})
      setLevel('normal')
      setScopeKind('all')
      setStartsAt(isoToZonedInput(now.toISOString(), tz))
      setEndsAt(isoToZonedInput(new Date(now.getTime() + 7 * 86_400_000).toISOString(), tz))
      setForever(false)
    }
    setError(null)
  }, [notice, tz])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const title: Record<string, string> = {}
    const body: Record<string, string> = {}
    for (const lang of languages) {
      if (titles[lang]?.trim()) title[lang] = titles[lang].trim()
      if (bodies[lang]?.trim()) body[lang] = bodies[lang].trim()
    }
    if (!title[defaultLang]) {
      setError(`标题至少要填${langName(defaultLang)}`)
      return
    }
    if (!body[defaultLang]) {
      setError(`正文至少要填${langName(defaultLang)}`)
      return
    }
    const startsIso = zonedInputToIso(startsAt, tz)
    if (!startsIso) {
      setError('请填生效时间')
      return
    }
    let endsIso: string | null = null
    if (!forever) {
      endsIso = zonedInputToIso(endsAt, tz)
      if (!endsIso) {
        setError('请填失效时间，或勾选「一直有效」')
        return
      }
      if (new Date(endsIso) <= new Date(startsIso)) {
        setError('失效时间要晚于生效时间')
        return
      }
    }
    if (scopeKind === 'group' && !groupId) {
      setError('选一个设备组')
      return
    }
    if (scopeKind === 'slot' && !slotId) {
      setError('选一个设备位')
      return
    }
    setBusy(true)
    try {
      const fields = {
        title,
        body,
        level,
        scopeKind,
        scopeGroupId: scopeKind === 'group' ? groupId : null,
        scopeSlotId: scopeKind === 'slot' ? slotId : null,
        startsAt: startsIso,
        endsAt: endsIso,
      }
      if (notice)
        await api.notice.update({ id: notice.id, expectedVersion: notice.version, ...fields })
      else await api.notice.create({ projectId: project.id, ...fields })
      void client.invalidateQueries({ queryKey: ['release'] })
      toast({
        tone: 'success',
        title: '已保存，发布后才会出现在大屏上',
        description: '在公告页右上角点「去发布」就能打开一次发布',
      })
      onClose()
    } catch (err) {
      const u = toUserFacingError(err)
      setError(`${u.reason}。${u.action}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      dismissible={!busy}
      width="wide"
      title={notice ? '改公告' : '新建公告'}
      description="公告随内容包下发：断网时终端也按时间显示、到点自动撤下。保存只是存下来，发布后才出现在大屏上"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="zj-notice-editor" loading={busy}>
            保存公告
          </Button>
        </>
      }
    >
      <form id="zj-notice-editor" onSubmit={submit} className="flex flex-col gap-4 pb-1">
        {error && (
          <Notice tone="danger" className="shrink-0">
            {error}
          </Notice>
        )}
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-small font-medium text-text-secondary">文字</legend>
          {languages.map((lang) => (
            <div key={lang} className="flex flex-col gap-2">
              <Field
                label={`${langName(lang)}标题${lang === defaultLang ? '' : '（可不填）'}`}
                {...(lang === defaultLang ? {} : { optional: true })}
              >
                <Input
                  value={titles[lang] ?? ''}
                  onChange={(e) => setTitles((t) => ({ ...t, [lang]: e.target.value }))}
                  maxLength={60}
                  placeholder={lang === defaultLang ? '例：东门临时封闭' : ''}
                />
              </Field>
              <Field label={`${langName(lang)}正文`} optional={lang !== defaultLang}>
                <Textarea
                  value={bodies[lang] ?? ''}
                  onChange={(e) => setBodies((b) => ({ ...b, [lang]: e.target.value }))}
                  maxLength={500}
                  rows={2}
                  placeholder={lang === defaultLang ? '例：东门今日起封闭施工，请从南门进出' : ''}
                />
              </Field>
            </div>
          ))}
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-small font-medium text-text-secondary">级别</legend>
          <RadioGroup
            value={level}
            onValueChange={(v) => setLevel(v as NoticeLevel)}
            aria-label="级别"
            options={[
              { value: 'normal', label: '普通', description: '只在首页公告区显示' },
              {
                value: 'important',
                label: '重要',
                description: '首页排在最前，屏保上也显示最新一条',
              },
            ]}
          />
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-small font-medium text-text-secondary">显示在哪</legend>
          <RadioGroup
            value={scopeKind}
            onValueChange={(v) => setScopeKind(v as NoticeScopeKind)}
            aria-label="显示在哪"
            options={[
              { value: 'all', label: '全部设备' },
              {
                value: 'group',
                label: '设备组',
                disabled: (groups.data?.length ?? 0) === 0,
                description: (groups.data?.length ?? 0) === 0 ? '这个项目还没有设备组' : undefined,
              },
              { value: 'slot', label: '单个设备位' },
            ]}
          />
          {scopeKind === 'group' && (
            <Select
              aria-label="设备组"
              value={groupId}
              onValueChange={setGroupId}
              placeholder="选择设备组"
              options={(groups.data ?? []).map((g) => ({
                value: g.id,
                label: g.name,
                meta: `${g.deviceIds.length} 台`,
              }))}
            />
          )}
          {scopeKind === 'slot' && (
            <Select
              aria-label="单个设备位"
              value={slotId}
              onValueChange={setSlotId}
              placeholder="选择设备位"
              options={(slots.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
            />
          )}
          <p className="text-small text-text-muted">
            按发布那一刻的设备分组下发：之后改了分组，要重新发布才生效
          </p>
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-small font-medium text-text-secondary">时间</legend>
          <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
            <Field label="生效时间" hint={`按项目时区（${tz}）填写`}>
              <Input
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
              />
            </Field>
            <Field
              label="失效时间"
              hint={forever ? '一直有效，不自动撤下' : `按项目时区（${tz}）填写`}
            >
              <Input
                type="datetime-local"
                value={endsAt}
                disabled={forever}
                onChange={(e) => setEndsAt(e.target.value)}
              />
            </Field>
          </div>
          <Checkbox
            checked={forever}
            onCheckedChange={(v) => setForever(v === true)}
            label="一直有效"
            description="不设失效时间，直到手动删除并重新发布才撤下"
          />
        </fieldset>
      </form>
    </Dialog>
  )
}

export function NoticesPage() {
  const { project } = useCurrentProject()
  const session = useSession()
  const navigate = useNavigate()
  const notices = useNotices(project?.id)
  const [editing, setEditing] = useState<NoticeT | null>(null)
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<NoticeT | null>(null)
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()
  const client = useQueryClient()
  const canManage = can(session, 'release.notice.manage')
  const data = notices.data
  const items = data?.items ?? []
  const defaultLang = project?.languages[0] ?? 'zh-Hans'

  const goPublish = () =>
    void navigate({
      to: '/release',
      search: { p: project?.id, publish: '1', notes: '更新公告' } as never,
    })

  const remove = async () => {
    if (!deleting) return
    setBusy(true)
    try {
      await api.notice.delete({ id: deleting.id })
      void client.invalidateQueries({ queryKey: ['release'] })
      toast({ tone: 'success', title: '已删除，发布后才会从大屏上撤下' })
      setDeleting(null)
    } catch (err) {
      const u = toUserFacingError(err)
      toast({ tone: 'danger', title: u.reason, description: u.action })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page
      title="公告"
      description={project?.name ?? '—'}
      actions={
        <>
          <Button variant="secondary" onClick={goPublish}>
            去发布
          </Button>
          {canManage && (
            <Button
              variant="accent"
              leading={<Plus {...icon} aria-hidden />}
              onClick={() => setCreating(true)}
            >
              新建公告
            </Button>
          )}
        </>
      }
    >
      <RequirePermission permission="release.notice.read">
        {data?.unpublishedChanges && (
          <Notice
            tone="warning"
            action={
              <Button variant="primary" size="sm" onClick={goPublish}>
                去发布
              </Button>
            }
          >
            有公告改动还没发布，发布后才会出现在大屏上
            {data.lastPublishedAt ? `（上次发布：${formatMoment(data.lastPublishedAt)}）` : ''}
          </Notice>
        )}
        {notices.error ? (
          <LoadError error={notices.error} onRetry={() => void notices.refetch()} />
        ) : notices.isPending ? (
          <RowsSkeleton rows={3} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Megaphone {...icon} aria-hidden />}
            title="还没有公告"
            description="闭园、线路封闭、活动这类临时消息写在这里：先保存，再发布，大屏到点自动显示、到期自动撤下"
            {...(canManage
              ? {
                  action: (
                    <Button variant="primary" onClick={() => setCreating(true)}>
                      新建公告
                    </Button>
                  ),
                }
              : {})}
          />
        ) : (
          <ul className="flex flex-col divide-y divide-line-hairline rounded-card border border-line-hairline bg-surface-card">
            {items.map((n) => (
              <li key={n.id} className="flex flex-col gap-2 p-4 tablet:flex-row tablet:gap-4">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-text-primary">
                      {n.title[defaultLang] ?? Object.values(n.title)[0] ?? '（无标题）'}
                    </span>
                    {n.level === 'important' && <Badge tone="warning">重要</Badge>}
                    <Badge tone={STATUS_TONE[n.status]}>{STATUS_LABEL[n.status]}</Badge>
                  </p>
                  <p className="text-small text-text-secondary">
                    {n.body[defaultLang] ?? Object.values(n.body)[0] ?? ''}
                  </p>
                  <p className="text-small text-text-muted">
                    {n.scopeLabel} · {formatMoment(n.startsAt)} 起 ·{' '}
                    {n.endsAt ? `${formatMoment(n.endsAt)} 失效` : '一直有效'}
                    {n.createdByName ? ` · ${n.createdByName}` : ''}
                  </p>
                </div>
                {canManage && (
                  <div className="flex shrink-0 gap-2 self-start">
                    <Button
                      variant="ghost"
                      size="sm"
                      leading={<Pencil {...icon} aria-hidden />}
                      onClick={() => setEditing(n)}
                    >
                      改
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      leading={<Trash2 {...icon} aria-hidden />}
                      onClick={() => setDeleting(n)}
                    >
                      删除
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {project && creating && (
          <NoticeEditor project={project} notice={null} onClose={() => setCreating(false)} />
        )}
        {project && editing && (
          <NoticeEditor project={project} notice={editing} onClose={() => setEditing(null)} />
        )}
        <Dialog
          open={!!deleting}
          onOpenChange={(o) => !o && setDeleting(null)}
          title="删除这条公告？"
          description="删除后要重新发布，大屏上才会撤下；已经下发到终端的内容包里还留着它，直到新版本切换"
          footer={
            <>
              <Button variant="ghost" onClick={() => setDeleting(null)} disabled={busy}>
                先留着
              </Button>
              <ObjButton variant="danger" loading={busy} onPress={() => void remove()}>
                删除
              </ObjButton>
            </>
          }
        />
      </RequirePermission>
    </Page>
  )
}
