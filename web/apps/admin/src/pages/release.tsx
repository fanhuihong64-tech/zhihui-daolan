import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import type { Release, Rollout, RolloutDetail, RolloutTarget } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import {
  Badge,
  type BadgeTone,
  Button,
  type Column,
  cx,
  DataTable,
  EmptyState,
  icon,
  Notice,
  Select,
  Skeleton,
  useToast,
} from '@zhijing/ui'
import {
  Ban,
  ChevronDown,
  History,
  Megaphone,
  Pause,
  Play,
  RotateCcw,
  Send,
  Upload,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../api/client.ts'
import { useReleases, useRollout, useRollouts } from '../api/queries.ts'
import { can, useSession } from '../auth/session.tsx'
import { useCurrentProject } from '../shell/project.ts'
import { PreviewDevicePicker } from './device-preview/entry.tsx'
import { formatMoment } from './format.ts'
import { Page, RequirePermission } from './page.tsx'
import { PublishCeremony } from './release/ceremony.tsx'
import { DeployDialog, PublishDialog, RollbackDialog } from './release/dialogs.tsx'
import {
  currentRelease,
  failureText,
  formatBytes,
  ROLLOUT_STATUS_LABEL,
  STAGE_LABEL,
  stageHint,
  strategyText,
  TARGET_STAGE_LABEL,
  targetStage,
  VIA_LABEL,
} from './release/labels.ts'
import { SchedulesSection } from './release/schedules.tsx'
import { LoadError, RowsSkeleton } from './states.tsx'

type Search = {
  publish?: string
  rollback?: string
  rollout?: string
  all?: string
  notes?: string
  p?: string
}

const STATUS_TONE: Record<Release['status'], BadgeTone> = {
  building: 'info',
  ready: 'neutral',
  failed: 'danger',
}

function ReleaseStatus({ r }: { r: Release }) {
  if (r.status === 'building')
    return <Badge tone="info">生成中 · {STAGE_LABEL[r.stage ?? ''] ?? '排队'}</Badge>
  if (r.status === 'failed') return <Badge tone="danger">生成失败</Badge>
  return <Badge tone={STATUS_TONE[r.status]}>可下发</Badge>
}

function ChangeLine({ r }: { r: Release }) {
  const c = r.changes
  if (!c) return null
  const parts = [
    c.poisAdded.length ? `新增 ${c.poisAdded.length}` : null,
    c.poisModified.length ? `修改 ${c.poisModified.length}` : null,
    c.poisRemoved.length ? `删除 ${c.poisRemoved.length}` : null,
  ].filter(Boolean)
  const names = [...c.poisAdded, ...c.poisModified, ...c.poisRemoved].slice(0, 4).map((p) => p.name)
  return (
    <p className="text-small text-text-secondary" data-testid="release-changes">
      {c.previousSeq === null ? '首个版本' : `对比 v${c.previousSeq}：`}
      {c.previousSeq !== null && (parts.length ? `点位${parts.join(' · ')}` : '点位没有变化')}
      {names.length > 0 && (
        <span className="text-text-muted">
          （{names.join('、')}
          {names.length < c.poisAdded.length + c.poisModified.length + c.poisRemoved.length
            ? ' 等'
            : ''}
          ）
        </span>
      )}
    </p>
  )
}

/** 文本与音频的变化计数与大小（内容包 v1.1 起有；更早的版本不显示这一行） */
function ContentLine({ r }: { r: Release }) {
  const t = r.changes?.texts
  const a = r.changes?.audio
  if (!t && !a) return null
  const first = r.changes?.previousSeq == null
  const delta = (x: { added: number; changed: number; removed: number }) => {
    if (first) return ''
    const parts = [
      x.added ? `新增 ${x.added}` : null,
      x.changed ? `改 ${x.changed}` : null,
      x.removed ? `删 ${x.removed}` : null,
    ].filter(Boolean)
    return parts.length ? `（${parts.join(' · ')}）` : '（无变化）'
  }
  return (
    <p className="text-small text-text-muted" data-testid="release-content-changes">
      {t && (
        <span>
          文本 <span className="font-mono tabular-nums">{t.entries}</span> 条{delta(t)}
          <span className="font-mono tabular-nums"> {formatBytes(t.bytes)}</span>
        </span>
      )}
      {t && a && ' · '}
      {a &&
        (a.entries === 0 && a.removed === 0 ? (
          <span>没有讲解音频</span>
        ) : (
          <span>
            讲解音频 <span className="font-mono tabular-nums">{a.entries}</span> 段{delta(a)}
            <span className="font-mono tabular-nums"> {formatBytes(a.bytes)}</span>
            {!first && a.bytesNew > 0 && (
              <>
                ，需新下载 <span className="font-mono tabular-nums">{formatBytes(a.bytesNew)}</span>
              </>
            )}
          </span>
        ))}
    </p>
  )
}

function SizeLine({ r }: { r: Release }) {
  const full = r.artifacts.find((a) => a.kind === 'full')
  if (!full) return null
  const deltas = r.artifacts
    .filter((a) => a.kind === 'delta')
    .sort((a, b) => (b.baseSeq ?? 0) - (a.baseSeq ?? 0))
  const diff = r.changes?.bytesBefore != null ? (r.stats?.bytes ?? 0) - r.changes.bytesBefore : null
  return (
    <p className="text-small text-text-muted">
      完整包 <span className="font-mono tabular-nums">{formatBytes(full.size)}</span>
      {diff !== null && diff !== 0 && (
        <span className="font-mono tabular-nums">
          （{diff > 0 ? '+' : '−'}
          {formatBytes(Math.abs(diff))}）
        </span>
      )}
      {deltas[0] && (
        <>
          {' · '}差分 <span className="font-mono tabular-nums">{formatBytes(deltas[0].size)}</span>
          （相对 v{deltas[0].baseSeq}
          {deltas.length > 1 ? ` 等 ${deltas.length} 个` : ''}）
        </>
      )}
    </p>
  )
}

function ReleaseItem({
  r,
  current,
  now,
  canDeploy,
  onDeploy,
}: {
  r: Release
  current: boolean
  now: Date
  canDeploy: boolean
  onDeploy: (r: Release) => void
}) {
  return (
    <li
      data-testid="release-item"
      data-seq={r.seq}
      data-status={r.status}
      className="flex flex-col gap-2 border-b border-line-hairline py-4 last:border-b-0"
    >
      <div className="flex items-center gap-3">
        <span className="font-mono text-title tabular-nums text-text-primary">v{r.seq}</span>
        <ReleaseStatus r={r} />
        {current && <Badge tone="accent">在用 · {r.activeDevices} 台</Badge>}
        {!current && r.activeDevices > 0 && (
          <span className="text-small text-text-muted">{r.activeDevices} 台仍在用</span>
        )}
        <span className="ml-auto text-small whitespace-nowrap text-text-muted">
          {formatMoment(r.createdAt, now)}
        </span>
      </div>
      <p className={cx('text-body', r.notes ? 'text-text-primary' : 'text-text-muted')}>
        {r.notes || '没有写发布说明'}
      </p>
      <ChangeLine r={r} />
      <ContentLine r={r} />
      <SizeLine r={r} />
      {r.status === 'failed' && r.error && <Notice tone="danger">{r.error}</Notice>}
      {r.warnings.length > 0 && r.status === 'ready' && (
        <p className="text-small text-status-warning">
          带着 {r.warnings.length} 条提醒发布：{r.warnings[0]?.message}
        </p>
      )}
      <div className="flex items-center gap-3">
        <span className="text-small text-text-muted">
          {r.createdByName ?? '—'}
          {r.keyId && (
            <>
              {' · '}签名 <span className="font-mono">{r.keyId.slice(0, 8)}</span>
            </>
          )}
        </span>
        {canDeploy && r.status === 'ready' && (
          <Button
            size="sm"
            variant="secondary"
            className="ml-auto"
            leading={<Send {...icon} aria-hidden />}
            onClick={() => onDeploy(r)}
          >
            下发
          </Button>
        )}
      </div>
    </li>
  )
}

function TargetState({ t }: { t: RolloutTarget }) {
  const stage = targetStage(t)
  const tone =
    stage === 'active'
      ? 'text-status-success'
      : stage === 'failed'
        ? 'text-status-danger'
        : stage === 'pending' || stage === 'cancelled'
          ? 'text-text-muted'
          : 'text-status-info'
  const moving = stage === 'downloading' || stage === 'waiting'
  return (
    <span
      className="flex min-w-0 items-center gap-2"
      data-target-status={t.status}
      data-target-stage={stage}
    >
      <span className={cx('text-small whitespace-nowrap', tone)}>{TARGET_STAGE_LABEL[stage]}</span>
      {moving && (
        <span
          className="h-1 w-16 overflow-hidden rounded-tag bg-surface-hover"
          role="progressbar"
          aria-valuenow={t.progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${t.deviceName} 进度`}
        >
          <span className="block h-full bg-status-info" style={{ width: `${t.progress}%` }} />
        </span>
      )}
      {moving && (
        <span className="font-mono text-caption tabular-nums text-text-muted">{t.progress}%</span>
      )}
    </span>
  )
}

function makeColumns(now: Date, staged: boolean): Column<RolloutTarget>[] {
  const cols: Column<RolloutTarget>[] = [
    {
      key: 'name',
      header: '设备',
      grow: 1.8,
      mobile: 'title',
      cell: (t) => (
        <span className="flex min-w-0 items-center gap-2">
          <span
            role="img"
            aria-label={t.online ? '在线' : '离线'}
            className={cx(
              'size-2 shrink-0 rounded-full',
              t.online ? 'bg-status-success' : 'bg-line-strong',
            )}
          />
          <span className="truncate">{t.deviceName}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: '状态',
      grow: 1.8,
      mobile: 'trailing',
      cell: (t) => <TargetState t={t} />,
    },
    {
      key: 'via',
      header: '方式',
      grow: 1.8,
      cell: (t) =>
        t.via ? (
          <span className="min-w-0 truncate text-text-secondary">
            {VIA_LABEL[t.via]}
            {t.total > 0 && (
              <span className="font-mono tabular-nums text-text-muted">
                {' '}
                {formatBytes(t.total)}
              </span>
            )}
          </span>
        ) : (
          <span className="text-text-muted">—</span>
        ),
    },
    {
      key: 'reason',
      header: '说明',
      grow: 3.1,
      cell: (t) =>
        t.status === 'failed' ? (
          <span className="truncate text-status-danger" title={t.errorMessage ?? undefined}>
            {failureText(t)}
          </span>
        ) : stageHint(t) ? (
          <span className="truncate text-text-muted">{stageHint(t)}</span>
        ) : (
          <span className="truncate text-text-muted">{formatMoment(t.updatedAt, now)}</span>
        ),
    },
  ]
  if (staged)
    cols.splice(1, 0, {
      key: 'batch',
      header: '批次',
      grow: 0.9,
      mono: true,
      mobile: 'hidden',
      cell: (t) => <span className="whitespace-nowrap">第 {t.batch + 1} 批</span>,
    })
  return cols
}

function ProgressBar({ r }: { r: Rollout }) {
  const total = Math.max(1, r.counts.total)
  const seg = (n: number) => `${(n * 100) / total}%`
  return (
    <div className="flex flex-col gap-2">
      <div
        className="flex h-2 overflow-hidden rounded-tag bg-surface-hover"
        role="img"
        aria-label={`${r.counts.active} 台已切换，${r.counts.inFlight} 台进行中，${r.counts.failed} 台失败，共 ${r.counts.total} 台`}
      >
        <span className="h-full bg-status-success" style={{ width: seg(r.counts.active) }} />
        <span className="h-full bg-status-info" style={{ width: seg(r.counts.inFlight) }} />
        <span className="h-full bg-status-danger" style={{ width: seg(r.counts.failed) }} />
      </div>
      <p className="text-small text-text-secondary" data-testid="rollout-counts">
        {r.counts.pending > 0 && (
          <>
            未轮到 <span className="font-mono tabular-nums">{r.counts.pending}</span>
            {' · '}
          </>
        )}
        已通知 <span className="font-mono tabular-nums">{r.counts.notified ?? 0}</span>
        {' · '}下载中{' '}
        <span className="font-mono tabular-nums">{r.counts.downloading ?? r.counts.inFlight}</span>
        {r.counts.waiting ? (
          <>
            {' · '}待切换 <span className="font-mono tabular-nums">{r.counts.waiting}</span>
          </>
        ) : null}
        {' · '}已应用 <span className="font-mono tabular-nums">{r.counts.active}</span>
        {r.counts.failed > 0 && (
          <span className="text-status-danger">
            {' · '}失败 <span className="font-mono tabular-nums">{r.counts.failed}</span>
          </span>
        )}
        {' / 共 '}
        <span className="font-mono tabular-nums text-text-primary">{r.counts.total}</span> 台
      </p>
    </div>
  )
}

function RolloutPanel({
  rollouts,
  selectedId,
  onSelect,
  detail,
  canManage,
  now,
}: {
  rollouts: readonly Rollout[]
  selectedId: string | undefined
  onSelect: (id: string) => void
  detail: RolloutDetail | undefined
  canManage: boolean
  now: Date
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const { toast } = useToast()
  const client = useQueryClient()
  const act = async (name: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(name)
    try {
      await fn()
      void client.invalidateQueries({ queryKey: ['rollout'] })
      toast({ tone: 'success', title: done })
    } catch (error) {
      const u = toUserFacingError(error)
      toast({ tone: 'danger', title: u.reason, description: u.action })
    } finally {
      setBusy(null)
    }
  }
  const columns = useMemo(
    () => makeColumns(now, (detail?.batches ?? 1) > 1),
    [now, detail?.batches],
  )
  if (rollouts.length === 0)
    return (
      <EmptyState
        icon={<Send {...icon} aria-hidden />}
        title="还没有下发过"
        description="版本生成好后点「下发」，这里会实时显示每台设备的下载、校验与切换进度"
      />
    )
  const r = detail
  return (
    <div className="flex flex-col gap-4">
      <Select
        aria-label="选择下发记录"
        value={selectedId}
        onValueChange={onSelect}
        options={rollouts.map((x) => ({
          value: x.id,
          label: `${x.kind === 'rollback' ? '回滚到' : '下发'} v${x.releaseSeq} → ${x.targetLabel}`,
          meta: `${ROLLOUT_STATUS_LABEL[x.status]} · ${formatMoment(x.createdAt, now)}`,
        }))}
      />
      {!r ? (
        <Skeleton className="h-24" />
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <h3 className="text-title text-text-primary">
                {r.kind === 'rollback' ? '回滚到' : '下发'}{' '}
                <span className="font-mono tabular-nums">v{r.releaseSeq}</span>
              </h3>
              <Badge
                tone={
                  r.status === 'completed'
                    ? 'success'
                    : r.status === 'paused'
                      ? 'warning'
                      : r.status === 'cancelled'
                        ? 'neutral'
                        : 'info'
                }
              >
                {ROLLOUT_STATUS_LABEL[r.status]}
              </Badge>
            </div>
            <p className="text-small text-text-muted">
              {r.targetLabel} · {strategyText(r)} · {r.createdByName ?? '—'}{' '}
              {formatMoment(r.createdAt, now)}
            </p>
          </div>
          <ProgressBar r={r} />
          {r.status === 'paused' && r.pausedReason && (
            <Notice tone="warning">{r.pausedReason}</Notice>
          )}
          {canManage && r.status !== 'cancelled' && (
            <div className="flex flex-wrap gap-2">
              {(r.status === 'running' || r.status === 'scheduled') && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busy === 'pause'}
                  leading={<Pause {...icon} aria-hidden />}
                  onClick={() =>
                    act(
                      'pause',
                      () => api.rollout.pause({ id: r.id }),
                      '已暂停，已发出的设备照常完成',
                    )
                  }
                >
                  暂停
                </Button>
              )}
              {r.status === 'paused' && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busy === 'resume'}
                  leading={<Play {...icon} aria-hidden />}
                  onClick={() =>
                    act('resume', () => api.rollout.resume({ id: r.id }), '已继续下发')
                  }
                >
                  继续
                </Button>
              )}
              {r.counts.failed > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={busy === 'retry'}
                  leading={<RotateCcw {...icon} aria-hidden />}
                  onClick={() =>
                    act(
                      'retry',
                      () => api.rollout.retry({ id: r.id }),
                      `已重试 ${r.counts.failed} 台`,
                    )
                  }
                >
                  重试失败的 {r.counts.failed} 台
                </Button>
              )}
              {r.status !== 'completed' && (
                <Button
                  size="sm"
                  variant="ghost"
                  loading={busy === 'cancel'}
                  leading={<Ban {...icon} aria-hidden />}
                  onClick={() =>
                    act(
                      'cancel',
                      () => api.rollout.cancel({ id: r.id }),
                      '已取消，未切换的设备保持原版本',
                    )
                  }
                >
                  取消下发
                </Button>
              )}
            </div>
          )}
          <DataTable
            aria-label="每台设备的同步进度"
            rows={r.targets.filter((t) => t.status !== 'superseded')}
            columns={columns}
            getRowId={(t) => t.deviceId}
            viewportClassName="max-h-(--zj-layout-dialog)"
          />
        </>
      )}
    </div>
  )
}

export function ReleasePage() {
  const { project } = useCurrentProject()
  const session = useSession()
  const search = useSearch({ strict: false }) as Search
  const navigate = useNavigate()
  const releases = useReleases(project?.id)
  const rollouts = useRollouts(project?.id)
  const [selected, setSelected] = useState<string | undefined>(search.rollout)
  const rolloutId = selected ?? rollouts.data?.[0]?.id
  const detail = useRollout(rolloutId)
  const [deployOf, setDeployOf] = useState<Release | undefined>()
  const [ceremony, setCeremony] = useState<
    { release: Release; rolloutId: string | null } | undefined
  >()
  const [showAll, setShowAll] = useState(false)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])

  const canPublish = can(session, 'release.version.publish')
  const canManage = can(session, 'release.rollout.manage')
  const canRollback = can(session, 'release.rollout.rollback')
  const list = releases.data ?? []
  const current = currentRelease(list)
  const ready = list.filter((r) => r.status === 'ready')
  const latestRollout = rollouts.data?.[0]
  const rollbackFrom = list.find((r) => r.id === latestRollout?.releaseId) ?? current ?? ready[0]
  const rollbackTo = ready.find((r) => rollbackFrom && r.seq < rollbackFrom.seq)
  const deviceCount = latestRollout?.counts.total ?? current?.activeDevices ?? 0

  const setSearch = (patch: Partial<Search>) =>
    void navigate({
      to: '/release',
      search: ((prev: Search) => ({ ...prev, ...patch })) as never,
      replace: true,
    })
  const openPublish = search.publish === '1'
  const openRollback = search.rollback === '1'

  return (
    <Page
      title="发布"
      description={project?.name ?? '—'}
      actions={
        <>
          <PreviewDevicePicker projectId={project?.id} source="published" />
          {can(session, 'release.notice.read') && (
            <Button
              variant="secondary"
              leading={<Megaphone {...icon} aria-hidden />}
              onClick={() =>
                void navigate({
                  to: '/release/notices',
                  search: { p: project?.id } as never,
                })
              }
            >
              公告
            </Button>
          )}
          {canRollback && rollbackTo && (
            <Button
              variant="secondary"
              leading={<History {...icon} aria-hidden />}
              onClick={() => setSearch({ rollback: '1' })}
            >
              回滚到 v{rollbackTo.seq}
            </Button>
          )}
          {canPublish && (
            <Button
              variant="accent"
              leading={<Upload {...icon} aria-hidden />}
              onClick={() => setSearch({ publish: '1' })}
            >
              发布新版本
            </Button>
          )}
        </>
      }
    >
      <RequirePermission permission="release.version.read">
        {project && ceremony && (
          <PublishCeremony
            release={ceremony.release}
            rolloutId={ceremony.rolloutId}
            projectId={project.id}
            canManage={canManage}
            canOpenDevices={can(session, 'device.slot.read')}
            onDismiss={() => setCeremony(undefined)}
          />
        )}
        {project && <SchedulesSection project={project} canPublish={canPublish} />}
        {releases.error ? (
          <LoadError error={releases.error} onRetry={() => void releases.refetch()} />
        ) : releases.isPending ? (
          <RowsSkeleton rows={4} />
        ) : list.length === 0 ? (
          <EmptyState
            icon={<Send {...icon} aria-hidden />}
            title="还没有发布过"
            description="内容准备好后点「发布新版本」：先跑发布前检查，再生成签名的内容包，然后下发到终端"
            {...(canPublish
              ? {
                  action: (
                    <Button variant="accent" onClick={() => setSearch({ publish: '1' })}>
                      发布新版本
                    </Button>
                  ),
                }
              : {})}
          />
        ) : (
          <div className="grid grid-cols-1 gap-6 desktop:grid-cols-12">
            <section
              aria-labelledby="zj-releases"
              className="order-2 flex min-w-0 flex-col desktop:order-1 desktop:col-span-5"
            >
              <h2 id="zj-releases" className="text-small font-medium text-text-secondary">
                版本
              </h2>
              <ul className="flex flex-col">
                {(showAll ? list : list.slice(0, 5)).map((r) => (
                  <ReleaseItem
                    key={r.id}
                    r={r}
                    current={r.id === current?.id}
                    now={now}
                    canDeploy={canManage}
                    onDeploy={setDeployOf}
                  />
                ))}
              </ul>
              {!showAll && list.length > 5 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="self-start"
                  trailing={<ChevronDown {...icon} aria-hidden />}
                  onClick={() => setShowAll(true)}
                >
                  更早的 {list.length - 5} 个版本
                </Button>
              )}
            </section>
            <section
              aria-labelledby="zj-rollouts"
              className="order-1 flex min-w-0 flex-col gap-3 rounded-card border border-line-hairline bg-surface-card p-4 tablet:p-6 desktop:order-2 desktop:col-span-7 desktop:self-start"
            >
              <h2 id="zj-rollouts" className="text-small font-medium text-text-secondary">
                下发
              </h2>
              {can(session, 'release.rollout.read') ? (
                <RolloutPanel
                  rollouts={rollouts.data ?? []}
                  selectedId={rolloutId}
                  onSelect={setSelected}
                  detail={detail.data}
                  canManage={canManage}
                  now={now}
                />
              ) : (
                <p className="text-small text-text-muted">当前角色看不到下发进度</p>
              )}
            </section>
          </div>
        )}
        {project && (
          <>
            <PublishDialog
              open={openPublish}
              onOpenChange={(o) =>
                setSearch({
                  publish: o ? '1' : undefined,
                  all: o ? search.all : undefined,
                  notes: o ? search.notes : undefined,
                })
              }
              project={project}
              nextSeq={(list[0]?.seq ?? 0) + 1}
              deployAll={search.all === '1'}
              initialNotes={search.notes}
              onPublished={(_r, id) => {
                setCeremony({ release: _r, rolloutId: id })
                if (id) setSelected(id)
              }}
            />
            <DeployDialog
              open={!!deployOf}
              onOpenChange={(o) => !o && setDeployOf(undefined)}
              release={deployOf}
              projectId={project.id}
              onDeployed={(id) => {
                if (deployOf) setCeremony({ release: deployOf, rolloutId: id })
                setSelected(id)
              }}
            />
            <RollbackDialog
              open={openRollback}
              onOpenChange={(o) => setSearch({ rollback: o ? '1' : undefined })}
              projectId={project.id}
              from={rollbackFrom}
              to={rollbackTo}
              deviceCount={deviceCount}
              onDone={setSelected}
            />
          </>
        )}
      </RequirePermission>
    </Page>
  )
}
