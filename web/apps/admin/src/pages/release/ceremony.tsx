import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Release, RolloutDetail, RolloutTarget } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import {
  Button,
  cx,
  IconButton,
  icon,
  Sheet,
  Skeleton,
  useReduceMotion,
  useToast,
} from '@zhijing/ui'
import { RotateCcw, X } from 'lucide-react'
import { type RefObject, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { useDeviceSlots, useDevices, useRollout, useSpaces } from '../../api/queries.ts'
import { DeviceDetail } from '../devices/detail.tsx'
import { formatBytes, TARGET_STAGE_LABEL, targetStage } from './labels.ts'
import './ceremony.css'

/**
 * 发布仪式：点发布后，这一版先作为一张卡落到页面中央，再沉到下方的设备位格子，
 * 每台设备的格子按真实下发状态变形态，全部到位时收束定格一次。
 *
 * 这里只做「把已有数据画成形状」：状态全部来自 useRollout（进行中 2 秒轮询，
 * 与下发面板同一条查询），不预测、不插值、没有假进度。没有设备位就只做落定，不画格子。
 */

/** 格子的四种形态；颜色由 token 决定，形状本身就能读出走到哪一步 */
export type CellShape = 'applied' | 'ring' | 'hollow' | 'failed'

export const CELL_SHAPE_LABEL: Record<CellShape, string> = {
  applied: '已应用',
  ring: '进行中',
  hollow: '等待',
  failed: '失败',
}

/** 下载、校验、等空闲、切换都算「正在过去」，用带环表示；失败是缺口 */
export function cellShape(
  t: Pick<RolloutTarget, 'status' | 'deliveredAt' | 'notifiedAt' | 'noticeShownAt'>,
): CellShape {
  switch (targetStage(t)) {
    case 'active':
      return 'applied'
    case 'downloading':
    case 'waiting':
      return 'ring'
    case 'failed':
      return 'failed'
    default:
      return 'hollow'
  }
}

export type CeremonyPhase = 'published' | 'live' | 'settled' | 'failed' | 'halted'

/**
 * 仪式走到哪一步：
 * - published 这一版还没有下发给任何设备（只落定，不画格子）
 * - live 还有设备在路上（等待 / 下载 / 切换）
 * - settled 全部到位
 * - failed 已停住且有设备失败（给重试）
 * - halted 已停住、没有失败但也没有全部到位（例如下发被取消）
 */
export function ceremonyPhase(
  targets: readonly Pick<
    RolloutTarget,
    'status' | 'deliveredAt' | 'notifiedAt' | 'noticeShownAt'
  >[],
): CeremonyPhase {
  if (targets.length === 0) return 'published'
  const stages = targets.map((t) => targetStage(t))
  if (
    stages.some(
      (s) =>
        s === 'pending' ||
        s === 'delivering' ||
        s === 'notified' ||
        s === 'downloading' ||
        s === 'waiting',
    )
  )
    return 'live'
  if (stages.includes('failed')) return 'failed'
  return stages.every((s) => s === 'active') ? 'settled' : 'halted'
}

export interface CellCounts {
  total: number
  applied: number
  ring: number
  hollow: number
  failed: number
}

export function cellCounts(
  targets: readonly Pick<
    RolloutTarget,
    'status' | 'deliveredAt' | 'notifiedAt' | 'noticeShownAt'
  >[],
): CellCounts {
  const counts: CellCounts = { total: targets.length, applied: 0, ring: 0, hollow: 0, failed: 0 }
  for (const t of targets) counts[cellShape(t)] += 1
  return counts
}

export interface MatrixPlan {
  /** 单个格子的边长（px） */
  size: number
  gap: number
  columns: number
  rows: number
  width: number
  height: number
  /** 有格子外框（设备少时）还是只留点阵记号（设备多时） */
  tiled: boolean
}

/** 最小的形态：8px 点阵（设备多到放不下设备位时用） */
const DOT_STEP = { upTo: Number.POSITIVE_INFINITY, size: 8, gap: 4, tiled: false } as const

/** 逐步缩小的四档：1–12 台一格一设备位；超过 120 台收成 8px 点阵，仍在一屏宽内 */
const MATRIX_STEPS = [
  { upTo: 12, size: 48, gap: 8, tiled: true },
  { upTo: 48, size: 28, gap: 8, tiled: true },
  { upTo: 120, size: 16, gap: 4, tiled: false },
  DOT_STEP,
] as const

/**
 * 按容器宽度排格子：列数不超过容器放得下的数量（横向一定不溢出），
 * 超过一行时再收成接近方形的点阵——200 台如果一路拉成一行会变成一条细线。
 */
export function matrixPlan(count: number, container: number): MatrixPlan {
  const n = Math.max(0, Math.trunc(count))
  if (n === 0) return { size: 0, gap: 0, columns: 0, rows: 0, width: 0, height: 0, tiled: false }
  const step = MATRIX_STEPS.find((s) => n <= s.upTo) ?? DOT_STEP
  const fit = Math.max(
    1,
    Math.floor((Math.max(container, step.size) + step.gap) / (step.size + step.gap)),
  )
  const blocky = Math.max(1, Math.ceil(Math.sqrt(n * 2.5)))
  const columns = n <= 12 ? Math.min(n, fit) : Math.min(n, fit, blocky)
  const rows = Math.ceil(n / columns)
  return {
    size: step.size,
    gap: step.gap,
    columns,
    rows,
    width: columns * step.size + (columns - 1) * step.gap,
    height: rows * step.size + (rows - 1) * step.gap,
    tiled: step.tiled,
  }
}

function ShapeGlyph({ shape, className }: { shape: CellShape; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cx('zj-ceremony__glyph', className)}>
      {shape === 'applied' && <circle cx="12" cy="12" r="7" className="fill-accent-fill" />}
      {shape === 'ring' && (
        <circle
          cx="12"
          cy="12"
          r="7.5"
          fill="none"
          strokeWidth="3"
          className="stroke-accent-primary"
        />
      )}
      {shape === 'hollow' && (
        <circle
          cx="12"
          cy="12"
          r="7.5"
          fill="none"
          strokeWidth="1.75"
          className="stroke-line-strong"
        />
      )}
      {shape === 'failed' && (
        <circle
          cx="12"
          cy="12"
          r="7.5"
          fill="none"
          strokeWidth="3"
          strokeDasharray="33 14"
          className="stroke-status-danger"
          transform="rotate(-42 12 12)"
        />
      )}
    </svg>
  )
}

/** 卡片上的变化摘要：沿用版本列表的同一套口径，这里只取一句话 */
export function versionSummary(r: Release): { change: string | null; meta: string | null } {
  const c = r.changes
  const parts: string[] = []
  if (c) {
    const d = [
      c.poisAdded.length ? `新增 ${c.poisAdded.length}` : null,
      c.poisModified.length ? `修改 ${c.poisModified.length}` : null,
      c.poisRemoved.length ? `删除 ${c.poisRemoved.length}` : null,
    ].filter(Boolean)
    if (c.previousSeq === null) parts.push('首个版本')
    else parts.push(d.length ? `点位${d.join(' · ')}` : '点位没有变化')
  }
  const meta: string[] = []
  if (c?.texts) meta.push(`文本 ${c.texts.entries} 条`)
  if (c?.audio && (c.audio.entries > 0 || c.audio.removed > 0))
    meta.push(`音频 ${c.audio.entries} 段`)
  const full = r.artifacts.find((a) => a.kind === 'full')
  if (full) meta.push(formatBytes(full.size))
  return {
    change: parts.length ? parts.join(' · ') : null,
    meta: meta.length ? meta.join(' · ') : null,
  }
}

export function CeremonyStage({
  release,
  detail,
  targets,
  phase,
  reduce,
  canManage,
  canOpenDevices,
  busy,
  onPick,
  onRetry,
  onDismiss,
}: {
  release: Release
  detail: RolloutDetail | undefined
  targets: readonly RolloutTarget[]
  phase: CeremonyPhase
  reduce: boolean
  canManage: boolean
  canOpenDevices: boolean
  busy: boolean
  onPick: (t: RolloutTarget) => void
  onRetry: () => void
  onDismiss: () => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const width = useMeasuredWidth(host)
  const counts = cellCounts(targets)
  const plan = matrixPlan(counts.total, width)
  const summary = versionSummary(release)
  const status =
    phase === 'settled'
      ? '全部到位'
      : phase === 'failed'
        ? '有设备没到位'
        : phase === 'halted'
          ? '下发已停'
          : null

  return (
    <section
      className="zj-ceremony"
      data-testid="zj-ceremony"
      data-phase={phase}
      data-motion={reduce ? 'reduce' : 'full'}
      aria-label={`发布 v${release.seq}`}
    >
      <div className="zj-ceremony__card">
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-3">
              <span className="font-mono text-title text-text-primary tabular-nums">
                v{release.seq}
              </span>
              <span className="min-w-0 truncate text-small text-text-muted">
                {release.notes ||
                  (release.status === 'building'
                    ? '正在生成内容包'
                    : release.status === 'failed'
                      ? '生成失败'
                      : '已生成内容包')}
              </span>
            </div>
            {summary.change && (
              <p className="mt-1 text-small text-text-secondary">{summary.change}</p>
            )}
            {summary.meta && (
              <p className="mt-1 font-mono text-caption text-text-muted tabular-nums">
                {summary.meta}
              </p>
            )}
          </div>
          <IconButton label="收起发布过程" size="sm" onClick={onDismiss}>
            <X {...icon} aria-hidden />
          </IconButton>
        </div>
      </div>

      <div ref={host} className="zj-ceremony__field">
        {counts.total > 0 ? (
          <>
            <div
              className="zj-ceremony__grid"
              data-testid="zj-ceremony-grid"
              data-count={counts.total}
              data-tiled={plan.tiled ? '' : undefined}
              style={{
                gridTemplateColumns: `repeat(${plan.columns}, ${plan.size}px)`,
                gap: plan.gap,
              }}
            >
              {targets.map((t, i) => (
                <Cell
                  key={t.deviceId}
                  target={t}
                  index={i}
                  plan={plan}
                  reduce={reduce}
                  interactive={canOpenDevices}
                  onPick={onPick}
                />
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-small">
              {(['applied', 'ring', 'hollow', 'failed'] as const).map((shape) =>
                counts[shape] > 0 ? (
                  <span
                    key={shape}
                    data-shape={shape}
                    className="flex items-center gap-1 text-text-secondary"
                  >
                    <ShapeGlyph shape={shape} className="size-3" small />
                    {CELL_SHAPE_LABEL[shape]}
                    <span className="font-mono tabular-nums text-text-primary">
                      {counts[shape]}
                    </span>
                  </span>
                ) : null,
              )}
              {status && <span className="text-small text-text-muted">{status}</span>}
            </div>
            {phase === 'failed' && canManage && (
              <Button
                size="sm"
                variant="secondary"
                loading={busy}
                leading={<RotateCcw {...icon} aria-hidden />}
                onClick={onRetry}
                data-testid="zj-ceremony-retry"
              >
                重试失败的 {counts.failed} 台
              </Button>
            )}
            {phase === 'settled' && <span className="zj-ceremony__settle" aria-hidden />}
          </>
        ) : detail ? (
          <p className="text-small text-text-muted" data-testid="zj-ceremony-empty">
            这一版还没有下发到设备
          </p>
        ) : (
          <p className="text-small text-text-muted" data-testid="zj-ceremony-empty">
            {release.status === 'building' ? '版本生成好就开始下发' : '正在通知设备'}
          </p>
        )}
      </div>
    </section>
  )
}

function Cell({
  target,
  index,
  plan,
  reduce,
  interactive,
  onPick,
}: {
  target: RolloutTarget
  index: number
  plan: MatrixPlan
  reduce: boolean
  interactive: boolean
  onPick: (t: RolloutTarget) => void
}) {
  const shape = cellShape(target)
  const stage = targetStage(target)
  const label = `${target.deviceName} · ${TARGET_STAGE_LABEL[stage]}`
  // 入场从中间往两边散开，最多 240ms；200 台也不会拖成一条长队
  const col = plan.columns > 0 ? index % plan.columns : 0
  const row = plan.columns > 0 ? Math.floor(index / plan.columns) : 0
  const distance = Math.abs(col - (plan.columns - 1) / 2) + row * 0.6
  const delay = reduce ? 0 : Math.min(240, Math.round(distance * 14))
  const style = {
    width: plan.size,
    height: plan.size,
    ...(reduce ? {} : { animationDelay: `${delay}ms` }),
  }
  const glyph = <ShapeGlyph shape={shape} className="size-full" small={!plan.tiled} />
  if (!interactive)
    return (
      <span
        className="zj-ceremony__cell"
        data-shape={shape}
        data-tiled={plan.tiled ? '' : undefined}
        style={style}
        role="img"
        aria-label={label}
      >
        {glyph}
      </span>
    )
  return (
    <button
      type="button"
      className="zj-ceremony__cell"
      data-shape={shape}
      data-tiled={plan.tiled ? '' : undefined}
      data-testid="zj-ceremony-cell"
      data-device={target.deviceId}
      style={style}
      aria-label={label}
      title={label}
      onClick={() => onPick(target)}
    >
      {glyph}
    </button>
  )
}

/** 量一下格子区的宽度；首帧在 layout 阶段就量好，避免先按兜底宽度画一遍再跳 */
function useMeasuredWidth(ref: RefObject<HTMLDivElement | null>) {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setWidth(el.clientWidth)
    read()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', read)
      return () => window.removeEventListener('resize', read)
    }
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  if (width > 0) return width
  if (typeof window === 'undefined') return 1040
  return Math.max(320, Math.min(1040, window.innerWidth - 64))
}

/**
 * 页面上的仪式容器：发布成功后挂上，自己轮询这次下发的真实进度，
 * 点格子用现有的设备详情抽屉（同一个 DeviceDetail 组件），失败给现有重试接口。
 */
export function PublishCeremony({
  release,
  rolloutId,
  projectId,
  canManage,
  canOpenDevices,
  onDismiss,
}: {
  release: Release
  rolloutId: string | null
  projectId: string
  canManage: boolean
  canOpenDevices: boolean
  onDismiss: () => void
}) {
  // 版本从生成到可下发要几秒：卡片上的阶段与数字跟着真实版本状态走，不写死
  const liveRelease = useQuery({
    queryKey: ['release', 'get', release.id],
    queryFn: () => api.release.get({ id: release.id }),
    initialData: release,
    refetchInterval: (q) => (q.state.data?.status === 'building' ? 1500 : false),
  })
  const releaseNow = liveRelease.data ?? release
  const rollout = useRollout(rolloutId ?? undefined)
  const detail = rollout.data
  const targets = useMemo(
    () => (detail?.targets ?? []).filter((t) => t.status !== 'superseded'),
    [detail],
  )
  const phase = ceremonyPhase(targets)
  const reduce = useReduceMotion()
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<RolloutTarget | undefined>()
  const { toast } = useToast()
  const client = useQueryClient()

  const retry = async () => {
    if (!detail) return
    setBusy(true)
    try {
      await api.rollout.retry({ id: detail.id })
      void client.invalidateQueries({ queryKey: ['rollout'] })
      toast({ tone: 'success', title: `已重试 ${detail.counts.failed} 台` })
    } catch (error) {
      const u = toUserFacingError(error)
      toast({ tone: 'danger', title: u.reason, description: u.action })
    } finally {
      setBusy(false)
    }
  }

  const devices = useDevices(projectId, canOpenDevices && Boolean(picked))
  const slots = useDeviceSlots(projectId, canOpenDevices && Boolean(picked))
  const spaces = useSpaces(canOpenDevices && picked ? projectId : undefined)
  const device = picked ? devices.data?.find((d) => d.id === picked.deviceId) : undefined
  const slot = device?.slotId ? slots.data?.find((s) => s.id === device.slotId) : undefined
  const space = slot?.spaceId ? spaces.data?.find((s) => s.id === slot.spaceId) : undefined

  return (
    <>
      <CeremonyStage
        release={releaseNow}
        detail={detail}
        targets={targets}
        phase={phase}
        reduce={reduce}
        canManage={canManage}
        canOpenDevices={canOpenDevices}
        busy={busy}
        onPick={setPicked}
        onRetry={() => void retry()}
        onDismiss={onDismiss}
      />
      <Sheet
        open={Boolean(picked)}
        onOpenChange={(open) => !open && setPicked(undefined)}
        title={device?.name ?? picked?.deviceName ?? ''}
        description={slot?.deviceType.name}
      >
        {device ? (
          <DeviceDetail
            device={device}
            space={space}
            now={new Date()}
            typeName={slot?.deviceType.name}
            slot={slot ?? null}
            projectSpaceCount={(spaces.data ?? []).length}
          />
        ) : (
          <Skeleton className="h-24" />
        )}
      </Sheet>
    </>
  )
}
