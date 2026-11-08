import { Link } from '@tanstack/react-router'
import { buttonClass, cx, Status } from '@zhijing/ui'
import { ChevronRight } from 'lucide-react'
import { usePlatformOverview, usePlatformProjects } from '../../api/queries.ts'
import { useSession } from '../../auth/session.tsx'
import { useEnterUnit } from '../../shell/unit-bar.tsx'
import { formatMoment, formatNumber } from '../format.ts'
import { Page } from '../page.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'
import { Metric, Panel, PlatformLink, Row } from './shared.tsx'

/** 平台总控 · 总览：全平台的客户、项目、设备与服务状态 */
export function PlatformOverviewPage() {
  const session = useSession()
  const overview = usePlatformOverview()
  const projects = usePlatformProjects()
  const { enter, pending } = useEnterUnit()
  const o = overview.data
  const pendingList = (projects.data?.items ?? []).filter((p) => p.pendingPublish)
  const recent = [...(projects.data?.items ?? [])]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 6)

  return (
    <Page
      title="平台总控"
      description={`${session.user.displayName} · ${session.platform?.role.name ?? session.role.name}`}
      actions={
        <Link
          to="/platform/customers"
          search={{ create: '1' } as never}
          className={buttonClass('primary', 'sm')}
        >
          开通客户
        </Link>
      }
    >
      {overview.error ? (
        <LoadError error={overview.error} onRetry={() => void overview.refetch()} />
      ) : (
        <>
          <section
            aria-label="平台指标"
            aria-busy={!o}
            className="grid grid-cols-2 rounded-card border border-line-hairline bg-surface-card desktop:grid-cols-4 [&>*+*]:border-line-hairline max-desktop:[&>*:nth-child(n+3)]:border-t max-desktop:[&>*:nth-child(even)]:border-l desktop:[&>*+*]:border-l"
          >
            <Metric
              label="客户"
              value={o ? formatNumber(o.customers) : '—'}
              unit="家"
              note={o ? `${o.projects} 个项目` : ' '}
            />
            <Metric
              label="在线设备"
              value={o ? formatNumber(o.devicesOnline) : '—'}
              unit={o ? `/ ${o.devices}` : undefined}
              note="5 分钟内有心跳为在线"
            />
            <Metric
              label="离线告警"
              value={o ? formatNumber(o.devicesOffline) : '—'}
              unit="台"
              emphasis={Boolean(o?.devicesOffline)}
              note={o?.devicesOffline ? '已激活但没有心跳' : '没有离线设备'}
            />
            <Metric
              label="待发布"
              value={o ? formatNumber(o.pendingPublish) : '—'}
              unit="个项目"
              note="从没发布，或发布后内容又改过"
            />
          </section>

          <div className="grid grid-cols-1 gap-4 tablet:gap-6 desktop:grid-cols-5">
            <Panel
              title="最近有改动的项目"
              meta={projects.data ? projects.data.items.length : undefined}
              action={<PlatformLink to="/platform/customers">客户与项目</PlatformLink>}
              className="desktop:col-span-3"
            >
              {!projects.data ? (
                <div className="px-4 pb-4 tablet:px-6">
                  <RowsSkeleton rows={4} />
                </div>
              ) : recent.length === 0 ? (
                <p className="px-4 pb-6 text-small text-text-muted tablet:px-6">
                  还没有项目。先开通一个客户，同时建它的第一个项目。
                </p>
              ) : (
                <ul className="flex flex-col pb-2">
                  {recent.map((p) => (
                    <li
                      key={p.id}
                      className="flex min-h-(--zj-layout-topbar) items-center gap-3 border-t border-line-hairline px-4 py-2 tablet:px-6"
                    >
                      <div className="flex min-w-0 flex-1 flex-col">
                        <p className="truncate text-body text-text-primary">{p.name}</p>
                        <p className="truncate text-small text-text-muted">
                          {p.tenantName} · 点位 {p.pois} · 设备 {p.devicesOnline}/{p.devices}
                          {p.pendingPublish ? ' · 待发布' : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => enter(p.tenantId, { projectId: p.id })}
                        className={cx(buttonClass('secondary', 'sm'), 'shrink-0')}
                      >
                        进入
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="服务状态" className="desktop:col-span-2">
              {!o ? (
                <div className="px-4 pb-4 tablet:px-6">
                  <RowsSkeleton rows={3} />
                </div>
              ) : (
                <div className="flex flex-col">
                  <Row label="语音服务">
                    <Status
                      kind={o.voice.reachable ? 'online' : o.voice.configured ? 'fault' : 'offline'}
                      label={o.voice.detail}
                    />
                  </Row>
                  <Row label="系统版本">
                    <span className="font-mono">{o.version}</span>
                  </Row>
                  <Row label="待发布项目">
                    {pendingList.length ? (
                      <span className="truncate">{pendingList.map((p) => p.name).join('、')}</span>
                    ) : (
                      <span className="text-text-muted">没有</span>
                    )}
                  </Row>
                  <Row label="检查时间">
                    <span className="text-text-muted">{formatMoment(o.checkedAt)}</span>
                  </Row>
                  <Link
                    to="/platform/system"
                    className="group flex min-h-(--zj-control-lg) items-center justify-between gap-4 rounded-b-card border-t border-line-hairline px-4 py-2 text-body text-text-primary transition-colors hover:bg-surface-hover outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-focus-ring tablet:px-6"
                  >
                    <span>存储、备份与操作日志</span>
                    <span className="flex shrink-0 items-center gap-1 text-small text-text-secondary group-hover:text-text-primary">
                      查看系统
                      <ChevronRight size={16} strokeWidth={1.5} aria-hidden />
                    </span>
                  </Link>
                </div>
              )}
            </Panel>
          </div>
        </>
      )}
    </Page>
  )
}
