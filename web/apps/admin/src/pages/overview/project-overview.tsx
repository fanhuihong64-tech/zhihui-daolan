import { Link } from '@tanstack/react-router'
import type { Device, Poi, ProjectProgress, Release, Space } from '@zhijing/contract'
import { cx, icon, usePresets } from '@zhijing/ui'
import { ArrowRight, ChevronDown, Cpu, MapPinned, Send } from 'lucide-react'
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
import {
  cardAttrs,
  EmptySlot,
  objButtonAttrs,
  Panel,
  StatusMark,
  StepDot,
} from '../../objects/components.tsx'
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

function MoreLink({
  to,
  children,
}: {
  to: '/space' | '/devices' | '/release' | '/content'
  children: ReactNode
}) {
  return (
    <Link {...objButtonAttrs('secondary', undefined, 'sm')} to={to} search={keepP()}>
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
    <Panel label="开局引导">
      <div className="zj-guide">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          className="zj-obj-card zj-obj-card--row zj-guide__toggle"
        >
          <ChevronDown
            {...icon}
            aria-hidden
            className={cx('zj-guide__chevron', collapsed && 'is-collapsed')}
          />
          <span className="zj-guide__title">开局引导</span>
          <span className="zj-guide__meta">
            已完成{' '}
            <span className="font-mono tabular-nums">
              {done}/{steps.length}
            </span>
            ，下一步：{next?.title}
          </span>
        </button>
        {next && (
          <Link {...objButtonAttrs('primary')} to={next.to} search={keepP(next.search)}>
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
            className="zj-guide__steps"
          >
            {steps.map((s, i) => {
              const isCurrent = i === current
              return (
                <li
                  key={s.key}
                  data-step={s.key}
                  data-state={s.done ? 'done' : isCurrent ? 'current' : 'todo'}
                  aria-current={isCurrent ? 'step' : undefined}
                >
                  <Link to={s.to} search={keepP(s.search)} className="zj-guide__step">
                    <span className="zj-guide__step-rail">
                      <StepDot status={s.done ? 'done' : isCurrent ? 'current' : 'todo'} />
                    </span>
                    <span className={cx('zj-guide__step-title', s.done && 'is-done')}>
                      {s.title}
                      {s.done && <span className="sr-only">（已完成）</span>}
                    </span>
                    <span className="zj-guide__step-detail">{s.detail}</span>
                  </Link>
                </li>
              )
            })}
          </motion.ol>
        )}
      </AnimatePresence>
    </Panel>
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
      <EmptySlot title="底图">
        <Link {...objButtonAttrs('secondary', undefined, 'sm')} to="/space" search={keepP()}>
          上传底图
        </Link>
      </EmptySlot>
    )
  const r = Math.max(basemap.width, basemap.height) / 320
  return (
    <Link
      to="/space"
      search={keepP()}
      aria-label={`打开「${space.name.zh}」的空间与点位`}
      className="zj-obj-card zj-thumb-card"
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
          {/* 点位：Logo 的「终点圆点 + 细环」；终端：一块立着的小屏幕，脚落在坐标上、机身抬起。
              底图的印刷地名是烤进图片里的，改不了位置，所以记号避开字的落点并加一圈底色描边，字仍可读 */}
          {pois.map((p) => (
            <g key={p.id}>
              <circle
                cx={p.pixel.x}
                cy={p.pixel.y}
                r={r * 1.35}
                fill="none"
                className="stroke-(--zj-obj-page)"
                strokeWidth={r * 0.5}
              />
              <circle
                cx={p.pixel.x}
                cy={p.pixel.y}
                r={r * 1.05}
                fill="none"
                className="stroke-(--zj-map-marker-default-ring)"
                strokeWidth={r * 0.35}
              />
              <circle
                cx={p.pixel.x}
                cy={p.pixel.y}
                r={r * 0.55}
                className="fill-(--zj-map-marker-default-fill)"
              />
            </g>
          ))}
          {devices.map((d) => {
            if (!d.position) return null
            const w = r * 3
            const h = r * 2
            const stand = r * 0.9
            const x = d.position.pixel.x - w / 2
            const y = d.position.pixel.y - stand - h
            return (
              <g key={d.id}>
                <rect
                  x={x - r * 0.25}
                  y={y - r * 0.25}
                  width={w + r * 0.5}
                  height={h + r * 0.5}
                  rx={r * 0.5}
                  fill="none"
                  className="stroke-(--zj-obj-page)"
                  strokeWidth={r * 0.5}
                />
                {/* 深色边框 + 浅色屏面：小尺寸下也能看出是一块屏幕 */}
                <rect
                  x={x}
                  y={y}
                  width={w}
                  height={h}
                  rx={r * 0.4}
                  className="fill-(--zj-map-marker-device-fill) stroke-(--zj-map-marker-device-ring)"
                  strokeWidth={r * 0.35}
                />
                <rect
                  x={x + r * 0.5}
                  y={y + r * 0.45}
                  width={w - r}
                  height={h - r * 0.9}
                  rx={r * 0.2}
                  className="fill-(--zj-obj-card)"
                />
                <g
                  className="stroke-(--zj-map-marker-device-fill)"
                  strokeWidth={r * 0.4}
                  strokeLinecap="round"
                >
                  <line
                    x1={d.position.pixel.x}
                    y1={y + h}
                    x2={d.position.pixel.x}
                    y2={d.position.pixel.y}
                  />
                  <line
                    x1={d.position.pixel.x - r * 0.8}
                    y1={d.position.pixel.y}
                    x2={d.position.pixel.x + r * 0.8}
                    y2={d.position.pixel.y}
                  />
                </g>
              </g>
            )
          })}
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
  tone = 'plain',
}: {
  label: string
  value: number | undefined
  of?: number | undefined
  tone?: 'plain' | 'alert'
}) {
  return (
    <div className="zj-figure">
      <dt className="zj-figure__label">{label}</dt>
      <dd className="zj-figure__value" data-tone={tone === 'alert' && value ? 'alert' : undefined}>
        {value === undefined ? '—' : <Count value={value} />}
        {of !== undefined && <span className="zj-figure__of">/ {of}</span>}
      </dd>
    </div>
  )
}

// ── 设备状态前几台：离线的排前面 ──

const DEVICE_ROWS = 6

function DeviceList({ devices, now }: { devices: readonly Device[]; now: Date }) {
  const p = usePresets()
  if (devices.length === 0)
    return (
      <div className="zj-panel-pad">
        <EmptySlot title="终端">
          <Link
            {...objButtonAttrs('secondary', undefined, 'sm')}
            to="/devices"
            search={keepP({ create: '1' })}
          >
            建设备位
          </Link>
        </EmptySlot>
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
    <motion.ul variants={p.list} initial="hidden" animate="visible" className="zj-device-list">
      <AnimatePresence initial={false}>
        {sorted.map((d) => (
          <motion.li key={d.id} variants={p.listItem} layout="position" exit="exit">
            <Link
              {...cardAttrs({ row: true })}
              to="/devices/$deviceId"
              params={{ deviceId: d.id }}
              search={keepP()}
            >
              <div className="zj-device-list__main">
                <p className="zj-device-list__name">{d.name}</p>
                <p className="zj-device-list__meta" title={d.softwareVersion ?? undefined}>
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
              <StatusMark
                kind={
                  d.status === 'online' ? 'online' : d.health === 'critical' ? 'fault' : 'offline'
                }
                label={statusLabel(d, now)}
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
  if (items.length === 0) return <p className="zj-panel-note">还没有改动</p>
  return (
    <ol className="zj-changes">
      {items.map((c) => (
        <li key={c.id} className="zj-change">
          <span className="zj-change__icon">{c.icon}</span>
          <p className="zj-change__text">{c.text}</p>
          <p className="zj-change__at">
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
    <main className="zj-page">
      <div className="zj-page__head">
        <div className="zj-page__titles">
          <h1 className="zj-page__title">概览</h1>
          <p className="zj-page__meta">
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
      </div>

      {error ? (
        <LoadError error={error} onRetry={retry} />
      ) : !current.isPending && !current.project ? (
        <EmptySlot title="项目">
          <Link {...objButtonAttrs('secondary', undefined, 'sm')} to="/projects">
            项目一览
          </Link>
        </EmptySlot>
      ) : (
        <>
          {/* R30：待办条提到开局引导之前——手机端首屏就能看到、点到，不用先滚过引导 */}
          <TodoBar projectId={projectId} offlineCount={devices.data ? offline : undefined} />
          <TenantHealthBar />
          {pr && <StartGuide key={pr.projectId} progress={pr} />}

          <div className="zj-grid zj-grid--main">
            <Panel
              title="底图与点位分布"
              meta={space?.name.zh}
              action={<MoreLink to="/space">空间与点位</MoreLink>}
            >
              <div className="zj-panel-pad">
                {spaces.data ? (
                  space ? (
                    <SpaceThumb space={space} pois={pois.data ?? []} devices={list} />
                  ) : (
                    <EmptySlot title="空间">
                      <Link
                        {...objButtonAttrs('secondary', undefined, 'sm')}
                        to="/space"
                        search={keepP()}
                      >
                        新建空间
                      </Link>
                    </EmptySlot>
                  )
                ) : (
                  <RowsSkeleton rows={4} />
                )}
              </div>
            </Panel>

            <Panel label="关键数字" title="关键数字">
              <dl className="zj-figure-grid">
                <KeyFigure label="点位" value={pr?.pois} />
                <KeyFigure label="已写介绍" value={pr?.poisWithIntro} of={pr?.pois} />
                <KeyFigure label="已生成讲解" value={pr?.poisWithAudio} of={pr?.pois} />
                <KeyFigure label="设备位" value={pr?.slots} />
                <KeyFigure
                  label="在线"
                  value={devices.data ? online : undefined}
                  of={devices.data ? list.length : undefined}
                />
                <KeyFigure label="离线" value={devices.data ? offline : undefined} tone="alert" />
              </dl>
            </Panel>
          </div>

          <div className="zj-grid zj-grid--main">
            <Panel
              label="设备状态"
              title="设备状态"
              meta={
                list.length > DEVICE_ROWS
                  ? `离线的排在前面，这里只列 ${DEVICE_ROWS} 台，共 ${list.length} 台`
                  : '离线的排在前面，点一台看完整配置'
              }
              action={<MoreLink to="/devices">全部设备</MoreLink>}
            >
              {devices.data ? <DeviceList devices={list} now={now} /> : <RowsSkeleton />}
            </Panel>
            <Panel
              title="最近改动"
              meta="点位修改、内容发布、终端激活"
              action={canRelease ? <MoreLink to="/release">发布</MoreLink> : undefined}
            >
              {pois.data && devices.data ? <Changes items={changes} now={now} /> : <RowsSkeleton />}
            </Panel>
          </div>
        </>
      )}
    </main>
  )
}
