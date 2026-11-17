import { useQueryClient } from '@tanstack/react-query'
import type { Project, Release, ReleaseCheckIssue } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import {
  Button,
  Checkbox,
  Dialog,
  Field,
  Input,
  icon,
  Notice,
  RadioGroup,
  Select,
  Skeleton,
  Textarea,
  useToast,
} from '@zhijing/ui'
import { CircleAlert, TriangleAlert } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { api } from '../../api/client.ts'
import { useDeviceGroups, useDevices, useReleaseCheck } from '../../api/queries.ts'
import { ObjButton } from '../../objects/components.tsx'
import { formatMoment, isoToZonedInput, zonedInputToIso } from '../format.ts'

function IssueList({ issues }: { issues: readonly ReleaseCheckIssue[] }) {
  return (
    <ul className="flex flex-col gap-2" aria-label="发布前检查">
      {issues.map((i, n) => (
        <li
          key={n}
          data-severity={i.severity}
          className="flex items-start gap-2 text-small text-text-primary"
        >
          {/* 图标放进与文字同高的行盒里居中，多行时仍对齐第一行 */}
          <span className="flex shrink-0 items-center">
            {'\u200b'}
            {i.severity === 'blocker' ? (
              <CircleAlert {...icon} aria-label="必须修改" className="text-status-danger" />
            ) : (
              <TriangleAlert {...icon} aria-label="提醒" className="text-status-warning" />
            )}
          </span>
          <span>{i.message}</span>
        </li>
      ))}
    </ul>
  )
}

/**
 * 发布：先看发布前检查（有必须修改的就不能发布），写一句发布说明，生成新的版本快照。
 * 勾选「生成后下发到全部设备」时等版本生成好再自动下发（⌘K「把最新内容发布到所有设备」走这里）。
 */
export function PublishDialog({
  open,
  onOpenChange,
  project,
  nextSeq,
  deployAll,
  initialNotes,
  onPublished,
  onScheduled,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  project: Project
  nextSeq: number
  deployAll: boolean
  /** 从公告页「去发布」进来时预填的发布说明（如「更新公告」） */
  initialNotes?: string | undefined
  /** buildingToast：「正在生成」那条提示的 id（版本已生成好或已下发时为 null） */
  onPublished: (release: Release, rolloutId: string | null, buildingToast: number | null) => void
  onScheduled?: () => void
}) {
  const check = useReleaseCheck(project.id, open)
  const [notes, setNotes] = useState('')
  const [all, setAll] = useState(deployAll)
  const [mode, setMode] = useState<'now' | 'later'>('now')
  const [at, setAt] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const { toast } = useToast()
  const client = useQueryClient()
  useEffect(() => {
    if (open) {
      setAll(deployAll)
      setNotes(initialNotes ?? '')
      setMode('now')
      setAt(isoToZonedInput(new Date(Date.now() + 3_600_000).toISOString(), project.timeZone))
      void check.refetch()
    }
  }, [open, deployAll, initialNotes, project.timeZone, check.refetch])

  const blocking = check.data?.blocking ?? true
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (blocking) return
    if (mode === 'later') {
      const iso = zonedInputToIso(at, project.timeZone)
      if (!iso) {
        toast({ tone: 'danger', title: '请先选好发布时间' })
        return
      }
      const when = new Date(iso).getTime()
      if (when <= Date.now()) {
        toast({ tone: 'danger', title: '发布时间要晚于现在', description: '改一个晚一点的时间' })
        return
      }
      if (when > Date.now() + 90 * 86_400_000) {
        toast({
          tone: 'danger',
          title: '发布时间太远了',
          description: '最多能约 90 天以内的发布',
        })
        return
      }
      setBusy('正在约定')
      try {
        await api.scheduledPublish.create({
          projectId: project.id,
          scheduledAt: iso,
          notes,
          rollout: all ? { targetKind: 'all' } : null,
        })
        void client.invalidateQueries({ queryKey: ['release'] })
        toast({
          tone: 'success',
          title: `已约定 ${formatMoment(iso)} 发布`,
          description: all
            ? '到点自动生成版本并下发到全部设备；在这里能改时间、取消或提前发布'
            : '到点自动生成版本；在这里能改时间、取消或提前发布',
        })
        setNotes('')
        onScheduled?.()
        onOpenChange(false)
      } catch (error) {
        const u = toUserFacingError(error)
        toast({ tone: 'danger', title: u.reason, description: u.action })
      } finally {
        setBusy(null)
      }
      return
    }
    setBusy('正在提交')
    try {
      let release = await api.release.create({ projectId: project.id, notes })
      void client.invalidateQueries({ queryKey: ['release'] })
      let rolloutId: string | null = null
      if (all) {
        setBusy('等版本生成好')
        for (let i = 0; i < 120 && release.status === 'building'; i += 1) {
          await new Promise((r) => setTimeout(r, 1000))
          release = await api.release.get({ id: release.id })
        }
        if (release.status === 'ready') {
          setBusy('正在下发')
          rolloutId = (await api.rollout.create({ releaseId: release.id, targetKind: 'all' })).id
          void client.invalidateQueries({ queryKey: ['rollout'] })
        }
      }
      // 还在生成的那条提示由发布页在版本生成好（可下发 / 失败）时收掉，不和「可下发」并排出现
      const building = !rolloutId && release.status === 'building'
      const toastId = toast({
        tone: 'success',
        title: rolloutId
          ? `v${release.seq} 已发布并开始下发`
          : building
            ? `v${release.seq} 已提交，正在生成`
            : `v${release.seq} 已生成`,
      })
      setNotes('')
      onPublished(release, rolloutId, building ? toastId : null)
      onOpenChange(false)
    } catch (error) {
      const u = toUserFacingError(error)
      toast({ tone: 'danger', title: u.reason, description: u.action })
    } finally {
      setBusy(null)
    }
  }

  const blockers = check.data?.issues.filter((i) => i.severity === 'blocker') ?? []
  const warnings = check.data?.issues.filter((i) => i.severity === 'warning') ?? []
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!busy}
      width="wide"
      title={`发布 v${nextSeq}`}
      description="把当前内容生成一个不可变的版本快照（签名完整包 + 相对在用版本的差分包），之后可以下发到设备"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={!!busy}>
            取消
          </Button>
          <Button
            variant="accent"
            type="submit"
            form="zj-publish"
            loading={!!busy}
            disabled={check.isPending || blocking}
          >
            {busy ??
              (mode === 'later'
                ? '约定时发布'
                : all
                  ? `发布 v${nextSeq} 并下发`
                  : `发布 v${nextSeq}`)}
          </Button>
        </>
      }
    >
      <form id="zj-publish" onSubmit={submit} className="flex flex-col gap-4 pb-1">
        <section aria-labelledby="zj-precheck" className="flex flex-col gap-2">
          <h3 id="zj-precheck" className="text-small font-medium text-text-secondary">
            发布前检查
          </h3>
          {check.isPending ? (
            <Skeleton className="h-16" />
          ) : check.data ? (
            <>
              <p className="text-small text-text-muted">
                {check.data.summary.spaces} 个空间 · {check.data.summary.pois} 个点位进包 ·{' '}
                {check.data.summary.languages.length} 个语种
              </p>
              {blockers.length === 0 && warnings.length === 0 ? (
                <Notice tone="success">没有发现问题</Notice>
              ) : (
                <IssueList issues={[...blockers, ...warnings]} />
              )}
              {blockers.length > 0 && (
                <Notice tone="danger">
                  有 {blockers.length} 处必须先改好才能发布；只有提醒的可以带着发布
                </Notice>
              )}
            </>
          ) : (
            <Notice tone="danger">检查没能完成，稍后重试</Notice>
          )}
        </section>
        <Field label="发布说明" optional hint="一句话写清楚这次改了什么，下发记录和回滚时都看得到">
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder="例：新增游客中心，挪了东门停车场的位置"
          />
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-small font-medium text-text-secondary">发布时间</legend>
          <RadioGroup
            value={mode}
            onValueChange={(v) => setMode(v as typeof mode)}
            aria-label="发布时间"
            options={[
              { value: 'now', label: '立即', description: '现在就生成新版本' },
              {
                value: 'later',
                label: '定时',
                description: '提前排好，到点自动生成；失败不会自动重试，会在这里写明原因',
              },
            ]}
          />
          {mode === 'later' && (
            <Field
              label="发布时间"
              hint={`按项目时区（${project.timeZone}）填写；只能选现在起到 90 天内。执行前会重新核对你的发布权限`}
            >
              <Input
                type="datetime-local"
                value={at}
                min={isoToZonedInput(new Date().toISOString(), project.timeZone)}
                onChange={(e) => setAt(e.target.value)}
              />
            </Field>
          )}
        </fieldset>
        <Checkbox
          checked={all}
          onCheckedChange={(v) => setAll(v === true)}
          label="生成后下发到全部设备"
          description={
            mode === 'later'
              ? '到点生成后下发；离线的设备上线后补发'
              : '立即下发；离线的设备上线后补发'
          }
        />
      </form>
    </Dialog>
  )
}

/** 下发：选目标（全部 / 设备组 / 单台）与策略（立即 / 定时 / 分批），切换时机 */
export function DeployDialog({
  open,
  onOpenChange,
  release,
  projectId,
  onDeployed,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  release: Release | undefined
  projectId: string
  onDeployed: (rolloutId: string) => void
}) {
  const devices = useDevices(projectId)
  const groups = useDeviceGroups(projectId)
  const [target, setTarget] = useState<'all' | 'group' | 'device'>('all')
  const [groupId, setGroupId] = useState('')
  const [deviceId, setDeviceId] = useState('')
  const [strategy, setStrategy] = useState<'immediate' | 'scheduled' | 'staged'>('immediate')
  const [batch, setBatch] = useState('20')
  const [threshold, setThreshold] = useState('20')
  const [at, setAt] = useState('')
  const [idle, setIdle] = useState(false)
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()
  const client = useQueryClient()
  const active = (devices.data ?? []).filter((d) => d.lifecycle === 'active')
  useEffect(() => {
    if (open) {
      setTarget('all')
      setStrategy('immediate')
    }
  }, [open])

  if (!release) return null
  const count =
    target === 'all'
      ? active.length
      : target === 'group'
        ? (groups.data?.find((g) => g.id === groupId)?.deviceIds.length ?? 0)
        : deviceId
          ? 1
          : 0
  const ready =
    count > 0 &&
    (strategy !== 'scheduled' || at !== '') &&
    (strategy !== 'staged' || (Number(batch) >= 1 && Number(batch) <= 100))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!ready) return
    setBusy(true)
    try {
      const r = await api.rollout.create({
        releaseId: release.id,
        targetKind: target,
        targetGroupId: target === 'group' ? groupId : null,
        targetDeviceId: target === 'device' ? deviceId : null,
        strategy,
        scheduledAt: strategy === 'scheduled' ? new Date(at).toISOString() : null,
        batchPercent: strategy === 'staged' ? Number(batch) : null,
        failureThreshold: Number(threshold) || 0,
        switchWhen: idle ? 'idle' : 'immediate',
      })
      void client.invalidateQueries({ queryKey: ['rollout'] })
      toast({ tone: 'success', title: `已开始下发 v${release.seq}` })
      onDeployed(r.id)
      onOpenChange(false)
    } catch (error) {
      const u = toUserFacingError(error)
      toast({ tone: 'danger', title: u.reason, description: u.action })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!busy}
      title={`下发 v${release.seq}`}
      description={release.notes || `${formatMoment(release.createdAt)} 发布的版本`}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="zj-deploy" loading={busy} disabled={!ready}>
            {count > 0 ? `下发到 ${count} 台` : '下发'}
          </Button>
        </>
      }
    >
      <form id="zj-deploy" onSubmit={submit} className="flex flex-col gap-6 pb-1">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-small font-medium text-text-secondary">下发到</legend>
          <RadioGroup
            value={target}
            onValueChange={(v) => setTarget(v as typeof target)}
            aria-label="下发到"
            options={[
              { value: 'all', label: `全部设备（${active.length} 台）` },
              {
                value: 'group',
                label: '设备组',
                disabled: (groups.data?.length ?? 0) === 0,
                description: (groups.data?.length ?? 0) === 0 ? '这个项目还没有设备组' : undefined,
              },
              { value: 'device', label: '单台设备', disabled: active.length === 0 },
            ]}
          />
          {target === 'group' && (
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
          {target === 'device' && (
            <Select
              aria-label="设备"
              value={deviceId}
              onValueChange={setDeviceId}
              placeholder="选择设备"
              options={active.map((d) => ({
                value: d.id,
                label: d.name,
                meta: d.status === 'online' ? '在线' : '离线',
              }))}
            />
          )}
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-small font-medium text-text-secondary">节奏</legend>
          <RadioGroup
            value={strategy}
            onValueChange={(v) => setStrategy(v as typeof strategy)}
            aria-label="节奏"
            options={[
              { value: 'immediate', label: '立即', description: '在线的设备马上开始下载' },
              { value: 'scheduled', label: '定时', description: '到点再开始，适合闭园后' },
              {
                value: 'staged',
                label: '分批',
                description: '先下发一部分，这一批失败太多就自动暂停',
              },
            ]}
          />
          {strategy === 'scheduled' && (
            <Field label="开始时间">
              <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
            </Field>
          )}
          {strategy === 'staged' && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="每批（%）">
                <Input
                  inputMode="numeric"
                  value={batch}
                  onChange={(e) => setBatch(e.target.value.replace(/\D/g, ''))}
                />
              </Field>
              <Field label="失败超过（%）暂停">
                <Input
                  inputMode="numeric"
                  value={threshold}
                  onChange={(e) => setThreshold(e.target.value.replace(/\D/g, ''))}
                />
              </Field>
            </div>
          )}
        </fieldset>
        <Checkbox
          checked={idle}
          onCheckedChange={(v) => setIdle(v === true)}
          label="等没人使用时再切换"
          description="下载校验完先放着，回到主界面或进入屏保时再换上新内容"
        />
      </form>
    </Dialog>
  )
}

/** 回滚：危险操作，二次确认写清楚回到哪一版、影响多少台 */
export function RollbackDialog({
  open,
  onOpenChange,
  projectId,
  from,
  to,
  deviceCount,
  onDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  from: Release | undefined
  to: Release | undefined
  deviceCount: number
  onDone: (rolloutId: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()
  const client = useQueryClient()
  const run = async () => {
    if (!to) return
    setBusy(true)
    try {
      const r = await api.rollout.rollback({ projectId, toReleaseId: to.id })
      void client.invalidateQueries({ queryKey: ['rollout'] })
      toast({ tone: 'success', title: `正在回滚到 v${to.seq}` })
      onDone(r.id)
      onOpenChange(false)
    } catch (error) {
      const u = toUserFacingError(error)
      toast({ tone: 'danger', title: u.reason, description: u.action })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      dismissible={!busy}
      title={to ? `回滚到 v${to.seq}？` : '没有可以回滚到的版本'}
      description={
        to
          ? `全部 ${deviceCount} 台设备会${from ? `从 v${from.seq} ` : ''}切回 v${to.seq}（${formatMoment(to.createdAt)} 发布）。终端本地还留着 v${to.seq} 的立即切回，其余重新下载`
          : '至少要有两个生成好的版本'
      }
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            取消
          </Button>
          <ObjButton
            variant="danger"
            onPress={run}
            loading={busy}
            disabled={!to || deviceCount === 0}
          >
            {to ? `回滚到 v${to.seq}` : '回滚'}
          </ObjButton>
        </>
      }
    >
      {to?.notes && (
        <p className="pb-1 text-small text-text-secondary">
          v{to.seq} 的发布说明：{to.notes}
        </p>
      )}
    </Dialog>
  )
}
