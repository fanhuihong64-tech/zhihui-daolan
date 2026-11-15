import { useQueryClient } from '@tanstack/react-query'
import type { Project, ScheduledPublish } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { Badge, type BadgeTone, Button, Dialog, Field, Input, useToast } from '@zhijing/ui'
import { type FormEvent, useEffect, useState } from 'react'
import { api } from '../../api/client.ts'
import { useScheduledPublishes } from '../../api/queries.ts'
import { ObjButton } from '../../objects/components.tsx'
import { formatMoment, isoToZonedInput, zonedInputToIso } from '../format.ts'

const STATUS_TONE: Record<ScheduledPublish['status'], BadgeTone> = {
  pending: 'info',
  executing: 'info',
  executed: 'neutral',
  cancelled: 'neutral',
  failed: 'danger',
}
const STATUS_LABEL: Record<ScheduledPublish['status'], string> = {
  pending: '待发布',
  executing: '正在生成',
  executed: '已发布',
  cancelled: '已取消',
  failed: '发布失败',
}

/** 先排还没执行的（按时间近到远），失败的紧随其后，已发布 / 已取消的沉底 */
function orderOf(s: ScheduledPublish): number {
  return s.status === 'pending' || s.status === 'executing' ? 0 : s.status === 'failed' ? 1 : 2
}

function RescheduleDialog({
  item,
  project,
  onClose,
}: {
  item: ScheduledPublish | null
  project: Project
  onClose: () => void
}) {
  const [at, setAt] = useState('')
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()
  const client = useQueryClient()
  useEffect(() => {
    if (item) setAt(isoToZonedInput(item.scheduledAt, project.timeZone))
  }, [item, project.timeZone])
  if (!item) return null
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const iso = zonedInputToIso(at, project.timeZone)
    if (!iso || new Date(iso).getTime() <= Date.now()) {
      toast({ tone: 'danger', title: '发布时间要晚于现在' })
      return
    }
    if (new Date(iso).getTime() > Date.now() + 90 * 86_400_000) {
      toast({ tone: 'danger', title: '发布时间太远了', description: '最多能约 90 天以内的发布' })
      return
    }
    setBusy(true)
    try {
      await api.scheduledPublish.update({ id: item.id, scheduledAt: iso })
      void client.invalidateQueries({ queryKey: ['release'] })
      toast({ tone: 'success', title: `已改到 ${formatMoment(iso)} 发布` })
      onClose()
    } catch (error) {
      const u = toUserFacingError(error)
      toast({ tone: 'danger', title: u.reason, description: u.action })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      dismissible={!busy}
      title="改发布时间"
      description={item.notes || '没有填写发布说明'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="zj-reschedule" loading={busy}>
            保存时间
          </Button>
        </>
      }
    >
      <form id="zj-reschedule" onSubmit={submit} className="flex flex-col gap-4 pb-1">
        <Field label="发布时间" hint={`按项目时区（${project.timeZone}）填写`}>
          <Input
            type="datetime-local"
            value={at}
            min={isoToZonedInput(new Date().toISOString(), project.timeZone)}
            onChange={(e) => setAt(e.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  )
}

/**
 * 待发布：约定了时间还没生成的发布。失败的不自动重试，写明原因并给「立即发布」手动补；
 * 服务端到点执行时会重新核对创建人的权限与账号状态，无权或停用同样落失败。
 */
export function SchedulesSection({
  project,
  canPublish,
}: {
  project: Project
  canPublish: boolean
}) {
  const schedules = useScheduledPublishes(project.id)
  const [reschedule, setReschedule] = useState<ScheduledPublish | null>(null)
  const [confirmCancel, setConfirmCancel] = useState<ScheduledPublish | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const { toast } = useToast()
  const client = useQueryClient()
  const items = [...(schedules.data ?? [])].sort(
    (a, b) =>
      orderOf(a) - orderOf(b) ||
      (orderOf(a) === 2
        ? b.scheduledAt.localeCompare(a.scheduledAt)
        : a.scheduledAt.localeCompare(b.scheduledAt)),
  )
  if (!schedules.isPending && items.length === 0) return null

  const act = async (item: ScheduledPublish, kind: 'run' | 'cancel') => {
    setBusyId(item.id)
    try {
      if (kind === 'run') {
        const done = await api.scheduledPublish.runNow({ id: item.id })
        toast({
          tone: 'success',
          title: done.releaseSeq ? `已立即发布为 v${done.releaseSeq}` : '已开始生成',
        })
      } else {
        await api.scheduledPublish.cancel({ id: item.id })
        toast({ tone: 'success', title: '已取消这次定时发布' })
      }
      void client.invalidateQueries({ queryKey: ['release'] })
    } catch (error) {
      const u = toUserFacingError(error)
      toast({ tone: 'danger', title: u.reason, description: u.action })
    } finally {
      setBusyId(null)
      setConfirmCancel(null)
    }
  }

  return (
    <section aria-labelledby="zj-schedules" className="flex flex-col gap-3">
      <h2 id="zj-schedules" className="text-small font-medium text-text-secondary">
        待发布
      </h2>
      <ul className="flex flex-col divide-y divide-line-hairline rounded-card border border-line-hairline bg-surface-card">
        {items.map((s) => (
          <li
            key={s.id}
            className="flex flex-col gap-2 p-4 tablet:flex-row tablet:items-center tablet:gap-4"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-text-primary">{formatMoment(s.scheduledAt)}</span>
                <Badge tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Badge>
                {s.status === 'executed' && s.releaseSeq != null && (
                  <span className="text-small text-text-secondary">生成了 v{s.releaseSeq}</span>
                )}
              </p>
              <p className="text-small text-text-secondary">
                {s.notes || '没有填写发布说明'}
                {s.rollout ? ' · 生成后下发到全部设备' : ' · 只生成版本，不自动下发'}
                {s.createdByName ? ` · ${s.createdByName} 约定` : ''}
              </p>
              {s.status === 'failed' && s.error && (
                <p className="text-small text-status-danger" role="alert">
                  失败原因：{s.error}。不会自动重试，需要时点「立即发布」手动补上。
                </p>
              )}
            </div>
            {canPublish && (s.status === 'pending' || s.status === 'failed') && (
              <div className="flex shrink-0 flex-wrap gap-2">
                {s.status === 'pending' && (
                  <Button variant="ghost" size="sm" onClick={() => setReschedule(s)}>
                    改时间
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busyId === s.id}
                  onClick={() => void act(s, 'run')}
                >
                  立即发布
                </Button>
                {s.status === 'pending' && (
                  <Button variant="ghost" size="sm" onClick={() => setConfirmCancel(s)}>
                    取消
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      <RescheduleDialog item={reschedule} project={project} onClose={() => setReschedule(null)} />
      <Dialog
        open={!!confirmCancel}
        onOpenChange={(o) => !o && setConfirmCancel(null)}
        title="取消这次定时发布？"
        description={
          confirmCancel
            ? `${formatMoment(confirmCancel.scheduledAt)} 的发布将不再自动执行；内容本身不受影响，之后还能重新约定。`
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmCancel(null)}>
              先留着
            </Button>
            <ObjButton
              variant="danger"
              loading={!!confirmCancel && busyId === confirmCancel.id}
              onPress={() => confirmCancel && void act(confirmCancel, 'cancel')}
            >
              取消发布
            </ObjButton>
          </>
        }
      />
    </section>
  )
}
