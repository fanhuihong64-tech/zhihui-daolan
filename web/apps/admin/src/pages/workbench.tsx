import { Link } from '@tanstack/react-router'
import type { Device, Poi, Release, Space } from '@zhijing/contract'
import { buttonClass, cx, EmptyState, focusRing, icon } from '@zhijing/ui'
import { ArrowRight, ChartLine, Cpu, MapPinned, MapPinOff, Send, WifiOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { assetUrl } from '../api/client.ts'
import { useDevices, usePois, useProjectDetail, useReleases, useSpaces } from '../api/queries.ts'
import { can, useSession } from '../auth/session.tsx'
import { useCurrentProject } from '../shell/project.ts'
import { formatClock, formatMoment, formatNumber, formatToday, statusLabel } from './format.ts'
import { LoadError, RowsSkeleton } from './states.tsx'

/** 站内链接保留当前项目 ?p= */
const keepP = ((prev: Record<string, unknown>) => ({ p: prev.p })) as never
const toSpace = '/space' as const
const toDevices = '/devices' as const
const toRelease = '/release' as const

function Stat({
  label,
  value,
  unit,
  note,
}: {
  label: string
  value: ReactNode
  unit?: ReactNode
  note: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 p-4 tablet:p-6">
      <p className="text-small text-text-secondary">{label}</p>
      <p className="flex items-baseline gap-1 font-mono tabular-nums">
        <span className="text-headline text-text-primary tablet:text-display">{value}</span>
        {unit && <span className="text-body text-text-muted tablet:text-title">{unit}</span>}
      </p>
      <p className="text-small text-text-muted tablet:truncate">{note}</p>
    </div>
  )
}

function Card({
  title,
  meta,
  action,
  children,
  className,
}: {
  title: string
  meta?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      aria-label={title}
      className={cx(
        'flex min-w-0 flex-col rounded-card border border-line-hairline bg-surface-card',
        className,
      )}
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 px-4 pt-1 tablet:px-6">
        <h2 className="flex min-w-0 items-baseline gap-2 text-body-large font-medium text-text-primary">
          {title}
          {meta !== undefined && (
            <span className="text-small font-regular text-text-muted">{meta}</span>
          )}
        </h2>
        {action}
      </header>
      {children}
    </section>
  )
}

function TextLink({
  to,
  children,
}: {
  to: '/space' | '/devices' | '/release'
  children: ReactNode
}) {
  return (
    <Link
      to={to}
      search={keepP}
      className={cx(
        focusRing,
        'inline-flex items-center gap-1 rounded-tag text-small whitespace-nowrap text-(--zj-link-fg) transition-colors hover:text-(--zj-link-hover-fg)',
      )}
    >
      {children}
      <ArrowRight {...icon} aria-hidden />
    </Link>
  )
}

/** 空间缩略图：真实底图 + 点位墨点 + 设备方块，不可交互，点进去是"空间与点位" */
function SpacePreview({
  space,
  pois,
  devices,
}: {
  space: Space
  pois: readonly Poi[]
  devices: readonly Device[]
}) {
  const basemap = space.basemap
  if (!basemap) return null
  const r = basemap.width / 360
  return (
    <Link
      to={toSpace}
      search={keepP}
      aria-label={`打开 ${space.name.zh} 的空间与点位`}
      className={cx(
        focusRing,
        'relative block overflow-hidden rounded-control border border-line-hairline',
      )}
    >
      <img
        src={assetUrl(basemap.assetId)}
        alt=""
        width={basemap.width}
        height={basemap.height}
        className="block h-auto w-full saturate-50"
      />
      <svg
        aria-hidden
        viewBox={`0 0 ${basemap.width} ${basemap.height}`}
        className="absolute inset-0 size-full"
      >
        {pois.map((p) => (
          <circle
            key={p.id}
            cx={p.pixel.x}
            cy={p.pixel.y}
            r={r}
            className="fill-(--zj-map-marker-default-fill) stroke-(--zj-map-marker-default-ring)"
            strokeWidth={r / 2}
          />
        ))}
        {devices.map((d) =>
          d.position ? (
            <rect
              key={d.id}
              x={d.position.pixel.x - r * 1.5}
              y={d.position.pixel.y - r * 1.5}
              width={r * 3}
              height={r * 3}
              className="fill-(--zj-map-marker-device-fill) stroke-(--zj-map-marker-device-ring)"
              strokeWidth={r * 0.8}
            />
          ) : null,
        )}
      </svg>
    </Link>
  )
}

interface Todo {
  id: string
  icon: ReactNode
  tone: string
  title: string
  meta: string
  to: '/space' | '/devices'
  action: string
}

/** 从真实数据推出要处理的事：离线设备、登记位置落在底图外的设备、待核对的推算坐标 */
function deriveTodos(devices: readonly Device[], space: Space | undefined, pois: readonly Poi[]) {
  const now = new Date()
  const todos: Todo[] = []
  for (const d of devices) {
    if (d.status !== 'online') {
      todos.push({
        id: `off-${d.id}`,
        icon: <WifiOff {...icon} aria-hidden />,
        tone: 'text-status-danger',
        title: `${d.name} ${statusLabel(d, now)}`,
        meta: [d.assetTag, d.lastSeenAt ? `最后在线 ${formatMoment(d.lastSeenAt, now)}` : null]
          .filter(Boolean)
          .join(' · '),
        to: toDevices,
        action: '查看',
      })
    }
  }
  const ref = space?.georef
  if (ref?.topLeft && ref.bottomRight) {
    const [west, east] = [ref.topLeft.lng, ref.bottomRight.lng].sort((a, b) => a - b) as [
      number,
      number,
    ]
    const [south, north] = [ref.topLeft.lat, ref.bottomRight.lat].sort((a, b) => a - b) as [
      number,
      number,
    ]
    for (const d of devices) {
      if (!d.geo) continue
      const inside =
        d.geo.lng >= west && d.geo.lng <= east && d.geo.lat >= south && d.geo.lat <= north
      if (!inside) {
        todos.push({
          id: `geo-${d.id}`,
          icon: <MapPinOff {...icon} aria-hidden />,
          tone: 'text-status-warning',
          title: `${d.name} 登记的经纬度在底图范围外`,
          meta: '底图上的位置与登记坐标不一致，需现场核对',
          to: toDevices,
          action: '核对',
        })
      }
    }
  }
  const derived = pois.filter((p) => p.geoSource === 'georef').length
  if (derived) {
    todos.push({
      id: 'poi-georef',
      icon: <MapPinOff {...icon} aria-hidden />,
      tone: 'text-text-secondary',
      title: `${derived} 个点位的经纬度由底图推算`,
      meta: '导览底图是示意图，手机接力导航前需现场核对关键点位',
      to: toSpace,
      action: '去核对',
    })
  }
  // 新项目只有底图：把下一步列出来，而不是显示"没有需要处理的事项"
  if (space && pois.length === 0) {
    todos.push({
      id: 'first-poi',
      icon: <MapPinned {...icon} aria-hidden />,
      tone: 'text-text-secondary',
      title: '在底图上添加第一个点位',
      meta: space.georef ? '底图已配准，落点后自动换算经纬度' : '先给底图做两角配准，再落点',
      to: toSpace,
      action: '去空间',
    })
  }
  if (devices.length === 0) {
    todos.push({
      id: 'first-device',
      icon: <Cpu {...icon} aria-hidden />,
      tone: 'text-text-secondary',
      title: '接入第一台终端',
      meta: '在设备页新建设备位，把激活码填到终端上即可接入',
      to: toDevices,
      action: '去设备',
    })
  }
  return todos
}

function TodoList({ todos }: { todos: readonly Todo[] }) {
  if (!todos.length) {
    return <p className="px-4 pb-6 text-small text-text-muted tablet:px-6">没有需要处理的事项</p>
  }
  return (
    <ul className="flex flex-col px-2 pb-2">
      {todos.map((t) => (
        <li
          key={t.id}
          className="flex items-center gap-3 rounded-control px-2 py-3 tablet:px-4 [&+&]:border-t [&+&]:border-line-hairline"
        >
          <span className={cx('flex size-4 shrink-0 self-start pt-1', t.tone)}>{t.icon}</span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <p className="truncate text-body text-text-primary">{t.title}</p>
            <p className="text-small text-text-muted tablet:truncate">{t.meta}</p>
          </div>
          <Link to={t.to} search={keepP} className={buttonClass('secondary', 'sm')}>
            {t.action}
          </Link>
        </li>
      ))}
    </ul>
  )
}

const RELEASE_STATUS: Record<Release['status'], string> = {
  building: '生成中',
  ready: '可下发',
  failed: '生成失败',
}

/** 最近发布：最新 3 个版本（读发布接口）；没有发布权限或没开通发布时只给核对点位的提示 */
function RecentReleases({ projectId }: { projectId: string | undefined }) {
  const session = useSession()
  const allowed = session.features.includes('release') && can(session, 'release.version.read')
  const releases = useReleases(allowed ? projectId : undefined)
  const items = releases.data?.slice(0, 3) ?? []
  const now = new Date()
  let body: ReactNode
  if (allowed && releases.isPending) body = <RowsSkeleton rows={3} />
  else if (allowed && releases.isError)
    body = <LoadError error={releases.error} onRetry={() => void releases.refetch()} />
  else if (items.length > 0)
    body = (
      <ul className="flex flex-col px-2 pb-2">
        {items.map((r) => (
          <li
            key={r.id}
            className="flex items-center gap-3 px-2 py-3 tablet:px-4 [&+&]:border-t [&+&]:border-line-hairline"
          >
            <span className="w-12 shrink-0 font-mono text-body text-text-primary tabular-nums">
              v{r.seq}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p
                className={cx(
                  'truncate text-body',
                  r.status === 'failed' ? 'text-status-danger' : 'text-text-primary',
                )}
              >
                {RELEASE_STATUS[r.status]}
                {r.notes ? ` · ${r.notes}` : ''}
              </p>
              <p className="truncate text-small text-text-muted">
                {r.createdByName ?? '—'} · {formatMoment(r.createdAt, now)}
              </p>
            </div>
          </li>
        ))}
      </ul>
    )
  else
    body = (
      <div className="px-4 pb-4 tablet:px-6 tablet:pb-6">
        <EmptyState
          icon={<Send {...icon} aria-hidden />}
          title="还没有发布记录"
          description="发布前先核对空间与点位：名称、位置和介绍会原样下发到终端。"
          action={
            <Link to={toSpace} search={keepP} className={buttonClass('secondary', 'sm')}>
              核对点位
            </Link>
          }
        />
      </div>
    )
  return (
    <Card title="最近发布" action={allowed ? <TextLink to={toRelease}>发布</TextLink> : undefined}>
      {body}
    </Card>
  )
}

function Dashboard() {
  const current = useCurrentProject()
  const projectId = current.project?.id
  const detail = useProjectDetail(projectId)
  const spaces = useSpaces(projectId)
  const pois = usePois(projectId)
  const devices = useDevices(projectId)
  const space = spaces.data?.[0]
  const stats = detail.data?.stats

  const error = current.error ?? detail.error ?? spaces.error ?? pois.error ?? devices.error
  const retry = () => {
    current.refetch()
    void detail.refetch()
    void spaces.refetch()
    void pois.refetch()
    void devices.refetch()
  }
  const todos = deriveTodos(devices.data ?? [], space, pois.data ?? [])
  const updatedAt = Math.max(detail.dataUpdatedAt, devices.dataUpdatedAt)

  return (
    <main className="mx-auto flex max-w-(--zj-layout-content) flex-col gap-4 p-4 tablet:gap-6 tablet:p-6 desktop:px-8">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-headline text-text-primary">工作台</h1>
        <p className="text-small text-text-muted tablet:truncate">
          {current.project?.name ?? '—'}
          {detail.data?.address ? ` · ${detail.data.address}` : ''} ·{' '}
          <span className="font-mono">{formatToday()}</span>
          {updatedAt > 0 && (
            <>
              {' · '}
              <span className="font-mono tabular-nums">{formatClock(updatedAt)}</span> 更新
            </>
          )}
        </p>
      </div>

      {error ? (
        <LoadError error={error} onRetry={retry} />
      ) : !current.isPending && !current.project ? (
        <EmptyState
          title="还没有项目"
          description="后台新建项目还在开发中，现在通过数据集导入工具导入现场项目。"
        />
      ) : (
        <>
          <section
            aria-label="关键指标"
            aria-busy={!stats}
            className="grid grid-cols-2 rounded-card border border-line-hairline bg-surface-card desktop:grid-cols-4 [&>*+*]:border-line-hairline max-desktop:[&>*:nth-child(n+3)]:border-t max-desktop:[&>*:nth-child(even)]:border-l desktop:[&>*+*]:border-l"
          >
            <Stat
              label="在线设备"
              value={
                stats && stats.devices > 0 ? (
                  <span className="text-accent-primary">{stats.devicesOnline}</span>
                ) : stats ? (
                  0
                ) : (
                  '—'
                )
              }
              unit={stats ? `/ ${stats.devices}` : undefined}
              note={stats && stats.devices === 0 ? '还没有接入设备' : '5 分钟内有心跳为在线'}
            />
            <Stat
              label="点位"
              value={stats ? formatNumber(stats.pois) : '—'}
              unit="个"
              note={
                stats ? `${stats.spaces} 个空间${stats.pois === 0 ? ' · 还没有点位' : ''}` : ' '
              }
            />
            <Stat
              label="道路"
              value={stats ? formatNumber(stats.routes) : '—'}
              unit="条"
              note={stats && stats.routes === 0 ? '在空间编辑器里绘制' : '按空间汇总'}
            />
            <Stat label="今日导览次数" value="—" note="设备接入网关后开始统计" />
          </section>

          <div className="grid grid-cols-1 gap-4 tablet:gap-6 desktop:grid-cols-5">
            <Card
              title={space ? space.name.zh : '空间'}
              meta={
                space ? (
                  <>
                    点位 <span className="font-mono tabular-nums">{space.poiCount}</span> · 道路{' '}
                    <span className="font-mono tabular-nums">{space.routeCount}</span>
                  </>
                ) : undefined
              }
              className="desktop:col-span-3"
              action={<TextLink to={toSpace}>空间与点位</TextLink>}
            >
              <div className="px-4 pb-4 tablet:px-6 tablet:pb-6">
                {space ? (
                  <SpacePreview space={space} pois={pois.data ?? []} devices={devices.data ?? []} />
                ) : (
                  <RowsSkeleton rows={4} />
                )}
              </div>
            </Card>
            <Card
              title="需要处理"
              meta={
                devices.data && pois.data ? (
                  <span className="font-mono tabular-nums">{todos.length}</span>
                ) : undefined
              }
              className="desktop:col-span-2"
            >
              {devices.data && pois.data ? <TodoList todos={todos} /> : <RowsSkeleton />}
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4 tablet:gap-6 desktop:grid-cols-2">
            <Card title="导览次数">
              <div className="px-4 pb-4 tablet:px-6 tablet:pb-6">
                <EmptyState
                  icon={<ChartLine {...icon} aria-hidden />}
                  title="还没有导览数据"
                  description="导览次数统计还在开发中，终端上报导览记录后按天统计每台设备的次数。现在没有数据，不显示估算值。"
                  action={
                    <Link to={toDevices} search={keepP} className={buttonClass('secondary', 'sm')}>
                      查看设备
                    </Link>
                  }
                />
              </div>
            </Card>
            <RecentReleases projectId={projectId} />
          </div>
        </>
      )}
    </main>
  )
}

export { Dashboard as WorkbenchPage }
