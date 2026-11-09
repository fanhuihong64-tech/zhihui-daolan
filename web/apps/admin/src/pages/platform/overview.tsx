import { Link } from '@tanstack/react-router'
import { buttonClass, cx, EmptyState, focusRing, icon, Status } from '@zhijing/ui'
import { ChevronRight, LayoutGrid } from 'lucide-react'
import { usePlatformOverview, usePlatformProjects } from '../../api/queries.ts'
import { useSession } from '../../auth/session.tsx'
import { useEnterUnit } from '../../shell/unit-bar.tsx'
import { formatMoment } from '../format.ts'
import {
  ProjectCard,
  ProjectGrid,
  ProjectGridSkeleton,
  SummaryStrip,
} from '../overview/project-card.tsx'
import { Page } from '../page.tsx'
import { LoadError } from '../states.tsx'

/**
 * 平台总控 · 项目一览（平台成员登录后的第一屏）：
 * 顶部一行汇总（客户、项目、设备在线/全部、离线），下面每个项目一张卡（底图缩略、点位、设备位、在线离线、发布状态），
 * 点卡片进入该客户的项目概览；最下面一行服务状态。
 */
export function PlatformOverviewPage() {
  const session = useSession()
  const overview = usePlatformOverview()
  const projects = usePlatformProjects()
  const { enter, pending } = useEnterUnit()
  const o = overview.data
  const now = new Date()
  const items = [...(projects.data?.items ?? [])].sort(
    (a, b) =>
      b.devicesOffline - a.devicesOffline ||
      Number(b.pendingPublish) - Number(a.pendingPublish) ||
      b.updatedAt.localeCompare(a.updatedAt),
  )

  return (
    <Page
      title="项目一览"
      description={`平台总控 · ${session.user.displayName} · ${session.platform?.role.name ?? session.role.name}`}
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
      {projects.error ? (
        <LoadError error={projects.error} onRetry={() => void projects.refetch()} />
      ) : !projects.data ? (
        <ProjectGridSkeleton />
      ) : (
        <>
          <SummaryStrip items={items} customers={o?.customers} />
          {items.length === 0 ? (
            <EmptyState
              icon={<LayoutGrid {...icon} aria-hidden />}
              title="还没有项目"
              description="先开通一个客户，同时建它的第一个项目；项目建好后会以卡片出现在这里。"
              action={
                <Link
                  to="/platform/customers"
                  search={{ create: '1' } as never}
                  className={buttonClass('primary', 'sm')}
                >
                  开通客户
                </Link>
              }
            />
          ) : (
            <ProjectGrid label="全部项目">
              {items.map((p) => (
                <ProjectCard
                  key={p.id}
                  project={p}
                  platform
                  now={now}
                  busy={pending}
                  onOpen={() => enter(p.tenantId, { projectId: p.id })}
                />
              ))}
            </ProjectGrid>
          )}
        </>
      )}

      {o && (
        <section
          aria-label="服务状态"
          className="flex flex-col gap-3 rounded-card border border-line-hairline bg-surface-card px-4 py-3 tablet:flex-row tablet:items-center tablet:gap-6 tablet:px-6"
        >
          <h2 className="shrink-0 text-small text-text-secondary">服务状态</h2>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-6 gap-y-2 text-small">
            <span className="flex items-center gap-2">
              <span className="text-text-muted">语音</span>
              <Status
                kind={o.voice.reachable ? 'online' : o.voice.configured ? 'fault' : 'offline'}
                label={o.voice.detail}
              />
            </span>
            <span className="flex items-center gap-2">
              <span className="text-text-muted">版本</span>
              <span className="font-mono text-text-primary">{o.version}</span>
            </span>
            <span className="text-text-muted">检查于 {formatMoment(o.checkedAt, now)}</span>
          </div>
          <Link
            to="/platform/system"
            className={cx(
              focusRing,
              'flex shrink-0 items-center gap-1 rounded-control text-small text-text-secondary transition-colors hover:text-text-primary',
            )}
          >
            存储、备份与操作日志
            <ChevronRight size={16} strokeWidth={1.5} aria-hidden />
          </Link>
        </section>
      )}
    </Page>
  )
}
