import { Link } from '@tanstack/react-router'
import type { Device, Poi, ProjectProgress, Release, Space } from '@zhijing/contract'
import { buttonClass, cx, EmptyState, focusRing, icon, Status, usePresets } from '@zhijing/ui'
import { ArrowRight, Check, ChevronDown, Cpu, MapPinned, Send } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { type ReactNode, useState } from 'react'
import { thumbUrl } from '../../api/client.ts'
import {
  useDevices,
  usePois,
  useProjectDetail,
  useProjectProgress,
  useReleases,
  useSpaces,
} from '../../api/queries.ts'
import { can, useSession } from '../../auth/session.tsx'
import { useCurrentProject } from '../../shell/project.ts'
import { Count } from '../count.tsx'
import {
  formatClock,
  formatMoment,
  platformVersionLabel,
  shortAppVersion,
  statusLabel,
} from '../format.ts'
import { LoadError, RowsSkeleton } from '../states.tsx'
import { Thumb } from '../thumb.tsx'
import { TodoBar } from '../todo-bar.tsx'
import { deriveSteps } from './start-steps.ts'
import { TenantHealthBar } from './tenant-health.tsx'

/** 站内链接保留当前项目 ?p= */
const keepP = (extra: Record<string, string> = {}) =>
  ((prev: Record<string, unknown>) => ({ p: prev.p, ...extra })) as never

/** 卡片：标题写清「这是什么」，副标题一句话说明 */
function Card({
  title,
  hint,
  action,
  children,
  className,
}: {
  title: string
  hint?: ReactNode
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
      <header className="flex min-h-(--zj-layout-topbar) shrink-0 items-center justify-between gap-3 px-4 pt-2 tablet:px-6">
        <div className="flex min-w-0 flex-col">
          <h2 className="text-body-large font-medium text-text-primary">{title}</h2>
          {hint && <p className="truncate text-small text-text-muted">{hint}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  )
}

function MoreLink({
  to,
  children,
}: {
  to: '/space' | '/devices' | '/release' | '/content'
  children: ReactNode
}) {
  return (
    <Link
      to={to}
      search={keepP()}
      className={cx(
        focusRing,
        'inline-flex shrink-0 items-center gap-1 rounded-tag text-small whitespace-nowrap text-(--zj-link-fg) transition-colors hover:text-(--zj-link-hover-fg)',
      )}
    >
      {children}
      <ArrowRight {...icon} aria-hidden />
    </Link>
  )
}

// ── 开局引导：六步，一条可收起；全部做完自动隐藏 ──

const guideKey = (projectId: string) => `zj.guide-collapsed.${projectId}`

function readCollapsed(projectId: string): boolean {
  try {
    return localStorage.getItem(guideKey(projectId)) === '1'
  } catch {
    return false
  }
}

function StartGuide({ progress }: { progress: ProjectProgress }) {
  const steps = deriveSteps(progress)
  const current = steps.findIndex((s) => !s.done)
  const [collapsed, setCollapsed] = useState(() => readCollapsed(progress.projectId))
  const p = usePresets()
  if (current < 0) return null
  const next = steps[current]
  const done = steps.filter((s) => s.done).length
  const toggle = () => {
    const v = !collapsed
    setCollapsed(v)
    try {
      localStorage.setItem(guideKey(progress.projectId), v ? '1' : '0')
    } catch {}
  }
  return (
    <section
      aria-label="开局引导"
      className="flex min-w-0 flex-col rounded-card border border-line-hairline bg-surface-card"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 tablet:px-6">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          className={cx(
            focusRing,
            'flex min-w-0 flex-1 items-center gap-3 rounded-control text-left',
          )}
        >
          <ChevronDown
            {...icon}
            aria-hidden
            className={cx(
              'shrink-0 text-text-muted transition-transform duration-(--zj-duration-base)',
              collapsed && '-rotate-90',
            )}
          />
          <span className="flex min-w-0 flex-col tablet:flex-row tablet:items-baseline tablet:gap-3">
            <span className="text-body font-medium text-text-primary">开局引导</span>
            <span className="truncate text-small text-text-muted">
              新项目从底图到终端上线的六步，已完成{' '}
              <span className="font-mono tabular-nums">
                {done}/{steps.length}
              </span>
              ，下一步：{next?.title}
            </span>
          </span>
        </button>
        {next && (
          <Link
            to={next.to}
            search={keepP(next.search)}
            className={cx(buttonClass('primary', 'sm'), 'shrink-0')}
          >
            {next.action}
            <ArrowRight {...icon} aria-hidden />
          </Link>
        )}
      </div>
      <AnimatePresence initial={false}>
        {!collapsed && (
          <motion.ol
            key="steps"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={p.layout}
            className="grid grid-cols-1 gap-px overflow-hidden border-t border-line-hairline bg-line-hairline tablet:grid-cols-3 desktop:grid-cols-6"
          >
            {steps.map((s, i) => {
              const isCurrent = i === current
              return (
                <li
                  key={s.key}
                  data-step={s.key}
                  data-state={s.done ? 'done' : isCurrent ? 'current' : 'todo'}
                  aria-current={isCurrent ? 'step' : undefined}
                  className="relative min-w-0 bg-surface-card"
                >
                  <Link
                    to={s.to}
                    search={keepP(s.search)}
                    className={cx(
                      focusRing,
                      'flex h-full flex-col gap-1 px-4 py-3 transition-colors hover:bg-surface-hover tablet:px-6',
                    )}
                  >
                    <span className="flex items-center gap-2 text-body">
                      <span
                        aria-hidden
                        className={cx(
                          'font-mono text-caption tabular-nums',
                          s.done
                            ? 'text-text-muted'
                            : isCurrent
                              ? 'text-accent-primary'
                              : 'text-text-muted',
                        )}
                      >
                        {s.done ? <Check className="size-3" strokeWidth={2} /> : i + 1}
                      </span>
                      <span
                        className={cx(
                          s.done ? 'text-text-secondary' : 'font-medium text-text-primary',
                        )}
                      >
                        {s.title}
                      </span>
                      {s.done && <span className="sr-only">（已完成）</span>}
                    </span>
                    <span className="text-small text-pretty text-text-muted">{s.detail}</span>
                  </Link>
                  {isCurrent && (
                    <span
                      aria-hidden
                      className="absolute inset-x-0 top-0 border-t-2 border-accent-primary"
                    />
                  )}
                </li>
              )
            })}
          </motion.ol>
        )}
      </AnimatePresence>
    </section>
  )
}

// ── 底图大缩略：真实底图 + 点位墨点 + 设备方块，点进去是空间与点位 ──

function SpaceThumb({
  space,
  pois,
  devices,
}: {
  space: Space
  pois: readonly Poi[]
  devices: readonly Device[]
}) {
  const basemap = space.basemap
  if (!basemap)
    return (
      <EmptyState
        icon={<MapPinned {...icon} aria-hidden />}
        title="还没有底图"
        description="先上传园区或楼层的底图，点位和设备都落在底图上"
        action={
          <Link to="/space" search={keepP()} className={buttonClass('primary', 'sm')}>
            去传底图
          </Link>
        }
      />
    )
  const r = Math.max(basemap.width, basemap.height) / 320
  return (
    <Link
      to="/space"
      search={keepP()}
      aria-label={`打开「${space.name.zh}」的空间与点位`}
      className={cx(
        focusRing,
        'group block overflow-hidden rounded-control border border-line-hairline transition-colors hover:border-line-strong',
      )}
    >
      <Thumb
        src={thumbUrl(basemap.assetId, 1600)}
        width={basemap.width}
        height={basemap.height}
        fit="contain"
        label="底图缩略图"
        imgClassName="saturate-50"
      >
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
      </Thumb>
    </Link>
  )
}

// ── 关键数字 ──

function KeyFigure({
  label,
  value,
  of,
  note,
  tone = 'plain',
}: {
  label: string
  value: number | undefined
  of?: number | undefined
  note: string
  tone?: 'plain' | 'alert'
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 px-4 py-4 tablet:px-6">
      <dt className="text-small text-text-secondary">{label}</dt>
      <dd
        className={cx(
          'flex items-baseline gap-1 text-headline',
          tone === 'alert' && value ? 'text-status-danger' : 'text-text-primary',
        )}
      >
        {value === undefined ? '—' : <Count value={value} />}
        {of !== undefined && (
          <span className="font-mono text-body text-text-muted tabular-nums">/ {of}</span>
        )}
      </dd>
      <dd className="text-caption text-pretty text-text-muted">{note}</dd>
    </div>
  )
}

// ── 设备状态前几台：离线的排前面 ──

const DEVICE_ROWS = 6

function DeviceList({ devices, now }: { devices: readonly Device[]; now: Date }) {
  const p = usePresets()
  if (devices.length === 0)
    return (
      <div className="px-4 pb-4 tablet:px-6 tablet:pb-6">
        <EmptyState
          icon={<Cpu {...icon} aria-hidden />}
          title="还没有接入终端"
          description="在设备页按安装位置建设备位，把激活码填到终端上就会出现在这里"
          action={
            <Link
              to="/devices"
              search={keepP({ create: '1' })}
              className={buttonClass('secondary', 'sm')}
            >
              建设备位
            </Link>
          }
        />
      </div>
    )
  const sorted = [...devices]
    .sort(
      (a, b) =>
        Number(a.status === 'online') - Number(b.status === 'online') ||
        a.name.localeCompare(b.name, 'zh-CN'),
    )
    .slice(0, DEVICE_ROWS)
  return (
    <motion.ul variants={p.list} initial="hidden" animate="visible" className="flex flex-col pb-2">
      <AnimatePresence initial={false}>
        {sorted.map((d) => (
          <motion.li key={d.id} variants={p.listItem} layout="position" exit="exit">
            <Link
              to="/devices/$deviceId"
              params={{ deviceId: d.id }}
              search={keepP()}
              className={cx(
                focusRing,
                'flex min-h-(--zj-layout-topbar) items-center gap-3 border-t border-line-hairline px-4 py-2 transition-colors hover:bg-surface-hover tablet:px-6',
              )}
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <p className="truncate text-body text-text-primary">{d.name}</p>
                <p
                  className="truncate text-small text-text-muted"
                  title={d.softwareVersion ?? undefined}
                >
                  {[
                    d.model,
                    // R8 返工：概览用短格式（App ZJ1.0 / App 0.8.0），完整原始串在悬停里
                    d.softwareVersion
                      ? `App ${platformVersionLabel(shortAppVersion(d.softwareVersion))}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || '未上报型号'}
                </p>
              </div>
              <Status
                kind={
                  d.status === 'online' ? 'online' : d.health === 'critical' ? 'fault' : 'offline'
                }
                label={statusLabel(d, now)}
                className="shrink-0"
              />
            </Link>
          </motion.li>
        ))}
      </AnimatePresence>
    </motion.ul>
  )
}

// ── 最近改动：点位修改、发布、终端激活，按时间合并 ──

interface Change {
  id: string
  at: string
  icon: ReactNode
  text: string
  by?: string | null | undefined
}

function deriveChanges(
  pois: readonly Poi[],
  releases: readonly Release[],
  devices: readonly Device[],
): Change[] {
  const out: Change[] = []
  for (const p of pois)
    out.push({
      id: `poi-${p.id}`,
      at: p.updatedAt,
      icon: <MapPinned {...icon} aria-hidden />,
      text: p.createdAt === p.updatedAt ? `新增点位「${p.name.zh}」` : `修改了点位「${p.name.zh}」`,
    })
  for (const r of releases)
    out.push({
      id: `rel-${r.id}`,
      at: r.createdAt,
      icon: <Send {...icon} aria-hidden />,
      text: `生成第 ${r.seq} 版内容${r.status === 'failed' ? '（失败）' : ''}`,
      by: r.createdByName,
    })
  for (const d of devices)
    if (d.activatedAt)
      out.push({
        id: `dev-${d.id}`,
        at: d.activatedAt,
        icon: <Cpu {...icon} aria-hidden />,
        text: `终端「${d.name}」激活上线`,
      })
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6)
}

function Changes({ items, now }: { items: readonly Change[]; now: Date }) {
  if (items.length === 0)
    return (
      <p className="px-4 pb-6 text-small text-text-muted tablet:px-6">
        还没有改动：落点、发布、接入终端后会按时间列在这里
      </p>
    )
  return (
    <ol className="flex flex-col pb-2">
      {items.map((c) => (
        <li
          key={c.id}
          className="flex min-h-12 items-center gap-3 border-t border-line-hairline px-4 py-2 tablet:px-6"
        >
          <span className="flex shrink-0 text-text-muted">{c.icon}</span>
          <p className="min-w-0 flex-1 truncate text-body text-text-primary">{c.text}</p>
          <p className="shrink-0 text-small text-text-muted">
            {c.by ? `${c.by} · ` : ''}
            {formatMoment(c.at, now)}
          </p>
        </li>
      ))}
    </ol>
  )
}

/**
 * 项目概览（进入项目后的首页，原「工作台」）：
 * 开局引导（可收起，做完自动隐藏）→ 底图大缩略 + 关键数字 → 设备状态前几台 + 最近改动。
 * 每块的标题写清这是什么，数字都来自真实数据。
 */
export function OverviewPage() {
  const session = useSession()
  const current = useCurrentProject()
  const projectId = current.project?.id
  const detail = useProjectDetail(projectId)
  const progress = useProjectProgress(projectId)
  const spaces = useSpaces(projectId)
  const pois = usePois(projectId)
  const devices = useDevices(projectId)
  const canRelease = session.features.includes('release') && can(session, 'release.version.read')
  const releases = useReleases(canRelease ? projectId : undefined)
  const space = spaces.data?.find((s) => s.basemap) ?? spaces.data?.[0]
  const now = new Date()

  const error =
    current.error ?? detail.error ?? progress.error ?? spaces.error ?? pois.error ?? devices.error
  const retry = () => {
    current.refetch()
    void detail.refetch()
    void progress.refetch()
    void spaces.refetch()
    void pois.refetch()
    void devices.refetch()
  }
  const list = devices.data ?? []
  const online = list.filter((d) => d.status === 'online').length
  const offline = list.filter((d) => d.status !== 'online' && d.lifecycle === 'active').length
  const pr = progress.data
  const updatedAt = Math.max(detail.dataUpdatedAt, devices.dataUpdatedAt)
  const changes = deriveChanges(pois.data ?? [], releases.data ?? [], list)

  return (
    <main className="mx-auto flex max-w-(--zj-layout-content) flex-col gap-4 p-4 tablet:gap-6 tablet:p-6 desktop:px-8">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-headline text-text-primary">概览</h1>
        <p className="text-small text-text-muted tablet:truncate">
          {current.project?.name ?? '—'}
          {detail.data?.address ? ` · ${detail.data.address}` : ''}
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
          description="项目由平台开通客户时一起建，或用数据集导入工具导入"
        />
      ) : (
        <>
          {/* R30：待办条提到开局引导之前——手机端首屏就能看到、点到，不用先滚过引导 */}
          <TodoBar projectId={projectId} offlineCount={devices.data ? offline : undefined} />
          <TenantHealthBar />
          {pr && <StartGuide key={pr.projectId} progress={pr} />}

          <div className="grid grid-cols-1 gap-4 tablet:gap-6 desktop:grid-cols-5">
            <Card
              title="底图与点位分布"
              hint={
                space
                  ? `${space.name.zh} · 墨点是点位，方块是终端，点图进入空间与点位`
                  : '项目的底图，点位和终端都画在上面'
              }
              action={<MoreLink to="/space">空间与点位</MoreLink>}
              className="desktop:col-span-3"
            >
              <div className="px-4 pb-4 tablet:px-6 tablet:pb-6">
                {spaces.data ? (
                  space ? (
                    <SpaceThumb space={space} pois={pois.data ?? []} devices={list} />
                  ) : (
                    <EmptyState
                      icon={<MapPinned {...icon} aria-hidden />}
                      title="还没有空间"
                      description="在空间与点位里新建区域并上传底图"
                    />
                  )
                ) : (
                  <RowsSkeleton rows={4} />
                )}
              </div>
            </Card>

            <Card title="关键数字" hint="内容做到哪了、终端在不在线" className="desktop:col-span-2">
              <dl className="grid grid-cols-2 border-t border-line-hairline [&>*]:border-line-hairline [&>*:nth-child(even)]:border-l [&>*:nth-child(n+3)]:border-t">
                <KeyFigure label="点位" value={pr?.pois} note="底图上落好的位置" />
                <KeyFigure
                  label="已写介绍"
                  value={pr?.poisWithIntro}
                  of={pr?.pois}
                  note="有默认语种介绍的点位"
                />
                <KeyFigure
                  label="已生成讲解"
                  value={pr?.poisWithAudio}
                  of={pr?.pois}
                  note="有讲解音频的点位"
                />
                <KeyFigure label="设备位" value={pr?.slots} note="规划好要装终端的位置" />
                <KeyFigure
                  label="在线"
                  value={devices.data ? online : undefined}
                  of={devices.data ? list.length : undefined}
                  note="5 分钟内有心跳"
                />
                <KeyFigure
                  label="离线"
                  value={devices.data ? offline : undefined}
                  tone="alert"
                  note={offline ? '已激活但没有心跳' : '没有离线终端'}
                />
              </dl>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4 tablet:gap-6 desktop:grid-cols-5">
            <Card
              title="设备状态"
              hint={
                list.length > DEVICE_ROWS
                  ? `离线的排在前面，这里只列 ${DEVICE_ROWS} 台，共 ${list.length} 台`
                  : '离线的排在前面，点一台看完整配置'
              }
              action={<MoreLink to="/devices">全部设备</MoreLink>}
              className="desktop:col-span-3"
            >
              {devices.data ? <DeviceList devices={list} now={now} /> : <RowsSkeleton />}
            </Card>
            <Card
              title="最近改动"
              hint="点位修改、内容发布、终端激活"
              action={canRelease ? <MoreLink to="/release">发布</MoreLink> : undefined}
              className="desktop:col-span-2"
            >
              {pois.data && devices.data ? <Changes items={changes} now={now} /> : <RowsSkeleton />}
            </Card>
          </div>
        </>
      )}
    </main>
  )
}
