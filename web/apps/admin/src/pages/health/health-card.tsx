import { Link } from '@tanstack/react-router'
import type { HealthCheck, HealthCheckKind, HealthIssue, ProjectHealth } from '@zhijing/contract'
import { cx, Sheet } from '@zhijing/ui'
import { ArrowRight, ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Card, ObjButton, objButtonAttrs, Panel } from '../../objects/components.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'
import { fetchHealthPage, useProjectHealth } from './queries.ts'
import './health.css'

const HEALTH_CHECK_SHORT: Record<HealthCheckKind, string> = {
  poi_info: '坐标',
  poi_media: '图片视频',
  poi_english: '英文稿',
  poi_route: '路网',
  device_offline: '终端离线',
  device_version: '版本落后',
}

export const HEALTH_CHECK_TITLES: Record<HealthCheckKind, string> = {
  poi_info: '点位缺名称或坐标',
  poi_media: '点位缺图或视频',
  poi_english: '缺英文讲解稿',
  poi_route: '点位没连上路网',
  device_offline: '终端离线',
  device_version: '终端内容版本落后',
}

/** 站内链接保留当前项目 ?p= */
const keepP = (extra: Record<string, string | undefined> = {}) =>
  ((prev: Record<string, unknown>) => ({
    p: prev.p,
    ...Object.fromEntries(Object.entries(extra).filter(([, value]) => value !== undefined)),
  })) as never

const healthIcon = { size: 16, strokeWidth: 1.75 } as const

const notextNow = () =>
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('notext') === '1'

/* ── 状态环：六段，缺一段就是缺一项；只有形状与明暗，不靠字 ───────── */

const RING = 64
const RING_RADIUS = 27
const RING_GAP_DEG = 10

function arcPath(startDeg: number, endDeg: number): string {
  const center = RING / 2
  const polar = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180
    return [center + RING_RADIUS * Math.cos(rad), center + RING_RADIUS * Math.sin(rad)] as const
  }
  const [x1, y1] = polar(startDeg)
  const [x2, y2] = polar(endDeg)
  const large = endDeg - startDeg > 180 ? 1 : 0
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${RING_RADIUS} ${RING_RADIUS} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`
}

export function HealthRing({ checks }: { checks: readonly HealthCheck[] }) {
  const step = 360 / Math.max(checks.length, 1)
  return (
    <svg
      className="zj-health__ring"
      viewBox={`0 0 ${RING} ${RING}`}
      aria-hidden="true"
      focusable="false"
    >
      <circle
        className="zj-health__ring-track"
        cx={RING / 2}
        cy={RING / 2}
        r={RING_RADIUS}
        fill="none"
      />
      {checks.map((check, index) => {
        if (check.count > 0) return null
        const start = index * step + RING_GAP_DEG / 2
        const end = (index + 1) * step - RING_GAP_DEG / 2
        return (
          <path
            key={check.kind}
            className="zj-health__ring-pass"
            d={arcPath(start, end)}
            fill="none"
          />
        )
      })}
    </svg>
  )
}

/* ── 概览卡片：全部通过只有一句话；有问题是一张能点开的细边卡 ─────── */

export function HealthSummary({
  health,
  onOpen,
  notext = notextNow(),
}: {
  health: ProjectHealth
  onOpen?: () => void
  notext?: boolean
}) {
  if (health.status === 'ready')
    return (
      <div className={cx('zj-health__ready', notext && 'zj-health--notext')}>
        <HealthRing checks={health.checks} />
        <p className="zj-health__done">全部检查通过，可以放心发布</p>
      </div>
    )
  return (
    <Card onClick={onOpen} className={cx('zj-health__summary', notext && 'zj-health--notext')}>
      <HealthRing checks={health.checks} />
      <span className="zj-health__summary-text">
        <span className="zj-health__summary-line">
          <span className="zj-health__count font-mono tabular-nums">{health.total}</span>
          <span className="zj-health__copy">项待处理</span>
        </span>
        <span className="zj-health__copy zj-health__kinds">
          {health.checks
            .filter((check) => check.count > 0)
            .map((check) => HEALTH_CHECK_SHORT[check.kind])
            .join('、')}
        </span>
      </span>
      <ChevronRight {...healthIcon} aria-hidden className="zj-health__chevron" />
    </Card>
  )
}

/* ── 抽屉：每类问题一段，每行一个「去处理」 ───────────────────────── */

type Pages = Record<string, { items: HealthIssue[]; cursor: string | null }>

function ActionLink({ kind, item }: { kind: HealthCheckKind; item: HealthIssue }) {
  if (kind === 'device_offline' || kind === 'device_version')
    return (
      <Link
        {...objButtonAttrs('secondary')}
        to="/devices/$deviceId"
        params={{ deviceId: item.id }}
        search={keepP()}
      >
        <span className="zj-health__action-text">去处理</span>
        <ArrowRight {...healthIcon} aria-hidden />
      </Link>
    )
  if (kind === 'poi_english')
    return (
      <Link
        {...objButtonAttrs('secondary')}
        to="/content"
        search={keepP({ tab: 'texts', todo: 'en' })}
      >
        <span className="zj-health__action-text">去处理</span>
        <ArrowRight {...healthIcon} aria-hidden />
      </Link>
    )
  return (
    <Link
      {...objButtonAttrs('secondary')}
      to="/space"
      search={keepP({
        space: item.spaceId ?? undefined,
        poi: item.id,
        panel: kind === 'poi_media' ? 'content' : 'props',
      })}
    >
      <span className="zj-health__action-text">去处理</span>
      <ArrowRight {...healthIcon} aria-hidden />
    </Link>
  )
}

export function HealthDrawerContent({
  checks,
  extra,
  loadingKind,
  failedKinds,
  onLoadMore,
  notext = notextNow(),
}: {
  checks: readonly HealthCheck[]
  extra: Pages
  loadingKind: HealthCheckKind | null
  failedKinds: ReadonlySet<HealthCheckKind>
  onLoadMore: (kind: HealthCheckKind, cursor: string) => void
  notext?: boolean
}) {
  const open = checks.filter((check) => check.count > 0)
  if (open.length === 0) return <p className="zj-health__done">全部检查通过，可以放心发布</p>
  return (
    <div className={cx('zj-health-drawer', notext && 'zj-health--notext')}>
      {open.map((check) => {
        const more = extra[check.kind]
        const items = [...check.items, ...(more?.items ?? [])]
        const cursor = more ? more.cursor : check.nextCursor
        return (
          <section
            key={check.kind}
            className="zj-health-check"
            aria-label={HEALTH_CHECK_TITLES[check.kind]}
          >
            <header className="zj-health-check__head">
              <h3 className="zj-health-check__title zj-health__copy">
                {HEALTH_CHECK_TITLES[check.kind]}
              </h3>
              <span className="zj-health-check__count font-mono tabular-nums">{check.count}</span>
            </header>
            <ul className="zj-health-check__list">
              {items.map((item) => (
                <li key={item.id} className="zj-health-row">
                  <span className="zj-health-row__main">
                    <span className="zj-health-row__name">{item.label}</span>
                    <span className="zj-health-row__detail zj-health__copy">
                      {item.detail}
                      {item.spaceName ? ` · ${item.spaceName}` : ''}
                    </span>
                  </span>
                  <ActionLink kind={check.kind} item={item} />
                </li>
              ))}
            </ul>
            {cursor && (
              <div className="zj-health-check__more">
                {failedKinds.has(check.kind) && (
                  <span className="zj-health-check__error zj-health__copy">加载失败</span>
                )}
                <ObjButton
                  variant="secondary"
                  loading={loadingKind === check.kind}
                  onPress={() => onLoadMore(check.kind, cursor)}
                >
                  <ChevronDown {...healthIcon} aria-hidden />
                  <span className="zj-health__action-text">加载更多</span>
                </ObjButton>
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}

export function HealthDrawer({
  projectId,
  health,
  open,
  onOpenChange,
}: {
  projectId: string
  health: ProjectHealth
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [extra, setExtra] = useState<Pages>({})
  const [loadingKind, setLoadingKind] = useState<HealthCheckKind | null>(null)
  const [failedKinds, setFailedKinds] = useState<ReadonlySet<HealthCheckKind>>(new Set())

  useEffect(() => {
    if (!open) {
      setExtra({})
      setFailedKinds(new Set())
    }
  }, [open, health.checkedAt])

  const loadMore = async (kind: HealthCheckKind, cursor: string) => {
    setLoadingKind(kind)
    setFailedKinds((prev) => {
      const next = new Set(prev)
      next.delete(kind)
      return next
    })
    try {
      const page = await fetchHealthPage(projectId, kind, cursor)
      setExtra((prev) => ({
        ...prev,
        [kind]: {
          items: [...(prev[kind]?.items ?? []), ...page.items],
          cursor: page.nextCursor,
        },
      }))
    } catch {
      setFailedKinds((prev) => new Set(prev).add(kind))
    } finally {
      setLoadingKind(null)
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="发布健康"
      description={notextNow() ? undefined : `${health.total} 项待处理`}
    >
      <HealthDrawerContent
        checks={health.checks}
        extra={extra}
        loadingKind={loadingKind}
        failedKinds={failedKinds}
        onLoadMore={(kind, cursor) => void loadMore(kind, cursor)}
      />
    </Sheet>
  )
}

/* ── 概览页挂载：拉数据、起抽屉 ───────────────────────────────────── */

export function HealthPanel({ projectId }: { projectId: string | undefined }) {
  const query = useProjectHealth(projectId)
  const [open, setOpen] = useState(false)
  if (!projectId) return null
  return (
    <Panel title="健康">
      <div className="zj-panel-pad">
        {query.isPending ? (
          <RowsSkeleton rows={1} />
        ) : query.isError ? (
          <LoadError error={query.error} onRetry={() => void query.refetch()} />
        ) : query.data ? (
          <>
            <HealthSummary health={query.data} onOpen={() => setOpen(true)} />
            <HealthDrawer
              projectId={projectId}
              health={query.data}
              open={open}
              onOpenChange={setOpen}
            />
          </>
        ) : null}
      </div>
    </Panel>
  )
}
