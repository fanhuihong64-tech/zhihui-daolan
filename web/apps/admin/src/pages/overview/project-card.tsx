import { Link } from '@tanstack/react-router'
import type { ProjectSummary } from '@zhijing/contract'
import { Badge, cx, Skeleton, usePresets } from '@zhijing/ui'
import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { coverUrl, thumbUrl } from '../../api/client.ts'
import { Count } from '../count.tsx'
import { formatMoment } from '../format.ts'
import { Thumb } from '../thumb.tsx'

/** 卡片封面统一 16:10；项目还没有底图时按这个比例占位 */
const COVER_W = 16
const COVER_H = 10

function coverSrc(p: ProjectSummary, platform: boolean): string | null {
  if (!p.cover) return null
  return platform ? coverUrl(p.id, 960) : thumbUrl(p.cover.assetId, 960)
}

/** 一格数字：标签在上（小字），数字在下（等宽）；离线有台数时用危险色，0 时安静 */
function Figure({
  label,
  value,
  unit,
  tone = 'plain',
}: {
  label: string
  value: ReactNode
  unit?: ReactNode
  tone?: 'plain' | 'alert' | 'quiet'
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="truncate text-caption text-text-muted">{label}</dt>
      <dd
        className={cx(
          'flex items-baseline gap-1 text-body-large',
          tone === 'alert'
            ? 'text-status-danger'
            : tone === 'quiet'
              ? 'text-text-muted'
              : 'text-text-primary',
        )}
      >
        {value}
        {unit && <span className="text-caption text-text-muted">{unit}</span>}
      </dd>
    </div>
  )
}

/**
 * 项目卡：底图缩略（真实底图）+ 项目名与客户 + 点位、设备位、在线、离线 + 最近发布与是否有未发布的改动。
 * 整张卡可点：客户会话链到项目概览；平台会话用 onOpen 先进入该客户再打开项目。
 */
export function ProjectCard({
  project: p,
  platform = false,
  onOpen,
  busy = false,
  now = new Date(),
  action,
}: {
  project: ProjectSummary
  platform?: boolean
  onOpen?: () => void
  busy?: boolean
  now?: Date
  /** 卡片右下角的次要操作（如项目设置），叠在整卡链接之上 */
  action?: ReactNode
}) {
  const label = `打开项目「${p.name}」`
  const title = onOpen ? (
    <button
      type="button"
      disabled={busy}
      onClick={onOpen}
      aria-label={label}
      className="min-w-0 truncate text-left outline-hidden after:absolute after:inset-0 after:rounded-card"
    >
      {p.name}
    </button>
  ) : (
    <Link
      to="/"
      search={{ p: p.id } as never}
      aria-label={label}
      className="min-w-0 truncate outline-hidden after:absolute after:inset-0 after:rounded-card"
    >
      {p.name}
    </Link>
  )
  return (
    <article
      aria-label={p.name}
      data-testid="zj-project-card"
      className={cx(
        'group relative flex w-full min-w-0 flex-col overflow-hidden rounded-card border border-line-hairline bg-surface-card',
        'transition duration-(--zj-duration-fast) ease-standard',
        'hover:border-line-strong active:scale-(--zj-scale-press)',
        'has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus-ring',
        busy && 'cursor-progress opacity-70',
      )}
    >
      <Thumb
        src={coverSrc(p, platform)}
        width={COVER_W}
        height={COVER_H}
        label="底图"
        className="border-b border-line-hairline"
        imgClassName="saturate-50 transition group-hover:saturate-100"
      />
      <div className="flex flex-1 flex-col gap-4 p-4 tablet:p-6">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="flex min-w-0 text-body-large font-medium text-text-primary">{title}</h3>
          <p className="truncate text-small text-text-muted">
            {p.tenantName}
            <span className="px-1">·</span>
            <span className="font-mono">{p.code}</span>
          </p>
        </div>
        <dl className="grid grid-cols-4 gap-3">
          <Figure label="点位" value={<Count value={p.pois} />} />
          <Figure label="设备位" value={<Count value={p.slots} />} />
          <Figure
            label="在线"
            value={<Count value={p.devicesOnline} />}
            unit={p.devices ? `/${p.devices}` : undefined}
            tone={p.devices ? 'plain' : 'quiet'}
          />
          <Figure
            label="离线"
            value={<Count value={p.devicesOffline} />}
            tone={p.devicesOffline ? 'alert' : 'quiet'}
          />
        </dl>
        <div className="mt-auto flex flex-col gap-3 border-t border-line-hairline pt-3">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <p className="min-w-0 text-small text-text-secondary">
              {p.lastReleaseAt ? `最近发布 ${formatMoment(p.lastReleaseAt, now)}` : '还没发布过'}
            </p>
            {p.pendingPublish && <Badge tone="warning">有待发布改动</Badge>}
          </div>
          {action && (
            <div className="flex items-center justify-end gap-2">
              <div className="relative z-(--zj-z-raised)">{action}</div>
            </div>
          )}
        </div>
      </div>
    </article>
  )
}

/** 卡片网格：手机一列、平板两列、PC 三列（宽屏四列）；首次出现时依次淡入上移（减弱动效时只淡入） */
export function ProjectGrid({ label, children }: { label: string; children: ReactNode[] }) {
  const p = usePresets()
  return (
    <motion.ul
      aria-label={label}
      variants={p.list}
      initial="hidden"
      animate="visible"
      className="grid grid-cols-1 gap-4 tablet:grid-cols-2 tablet:gap-6 desktop:grid-cols-3"
    >
      {children.map((child, i) => (
        <motion.li key={i} variants={p.listItem} className="flex min-w-0">
          {child}
        </motion.li>
      ))}
    </motion.ul>
  )
}

export function ProjectGridSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div
      aria-hidden
      className="grid grid-cols-1 gap-4 tablet:grid-cols-2 tablet:gap-6 desktop:grid-cols-3"
    >
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          className="flex flex-col overflow-hidden rounded-card border border-line-hairline bg-surface-card"
        >
          <div className="bg-surface-raised" style={{ aspectRatio: `${COVER_W} / ${COVER_H}` }} />
          <div className="flex flex-col gap-3 p-4 tablet:p-6">
            <Skeleton className="w-1/2" />
            <Skeleton className="w-1/3" />
            <Skeleton className="w-full" />
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * 顶部一行汇总：客户（平台才有）、项目、设备在线/全部、离线。
 * 离线有台数时数字用危险色，并说明「已激活但没有心跳」。
 */
export function SummaryStrip({
  items,
  customers,
}: {
  items: readonly ProjectSummary[]
  customers?: number | undefined
}) {
  const devices = items.reduce((n, p) => n + p.devices, 0)
  const online = items.reduce((n, p) => n + p.devicesOnline, 0)
  const offline = items.reduce((n, p) => n + p.devicesOffline, 0)
  const pending = items.filter((p) => p.pendingPublish).length
  const cells: { label: string; value: ReactNode; note: string; alert?: boolean }[] = [
    ...(customers !== undefined
      ? [{ label: '客户', value: <Count value={customers} />, note: '已开通的单位' }]
      : []),
    {
      label: '项目',
      value: <Count value={items.length} />,
      note: pending ? `${pending} 个有待发布改动` : '都已发布',
    },
    {
      label: '设备在线',
      value: (
        <>
          <Count value={online} />
          <span className="text-body text-text-muted"> / {devices}</span>
        </>
      ),
      note: '5 分钟内有心跳算在线',
    },
    {
      label: '离线',
      value: <Count value={offline} />,
      note: offline ? '已激活但没有心跳，去设备页看看' : '没有离线设备',
      alert: offline > 0,
    },
  ]
  return (
    <section
      aria-label="汇总"
      className={cx(
        'grid grid-cols-2 rounded-card border border-line-hairline bg-surface-card',
        cells.length === 4 ? 'desktop:grid-cols-4' : 'desktop:grid-cols-3',
        '[&>*]:border-line-hairline max-desktop:[&>*:nth-child(n+3)]:border-t max-desktop:[&>*:nth-child(even)]:border-l desktop:[&>*+*]:border-l',
      )}
    >
      {cells.map((c) => (
        <div key={c.label} className="flex min-w-0 flex-col gap-1 p-4 tablet:px-6">
          <p className="text-small text-text-secondary">{c.label}</p>
          <p className={cx('text-headline', c.alert ? 'text-status-danger' : 'text-text-primary')}>
            {c.value}
          </p>
          <p className="text-caption text-pretty text-text-muted">{c.note}</p>
        </div>
      ))}
    </section>
  )
}
