import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import {
  type AssistRequest,
  type AssistStats,
  type AssistStatus,
  assistReasonLabels,
  assistStatusLabels,
  assistTierLabels,
} from '@zhijing/contract'
import {
  Badge,
  Button,
  type Column,
  DataTable,
  EmptyState,
  icon,
  Select,
  Sheet,
  Tabs,
  useBreakpoint,
} from '@zhijing/ui'
import { LifeBuoy } from 'lucide-react'
import type { ReactNode } from 'react'
import { api } from '../../api/client.ts'
import { useDevices } from '../../api/queries.ts'
import { can, useSession } from '../../auth/session.tsx'
import { AssistRequestPanel } from '../../shell/assist-alert.tsx'
import { useCurrentProject } from '../../shell/project.ts'
import { formatMoment } from '../format.ts'
import { Page, RequirePermission } from '../page.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'
import { formatSeconds, statusTone } from './format.ts'
import { Num } from './num.tsx'
import { AssistSettingsPanel } from './settings.tsx'

type Search = {
  p?: string
  tab?: string
  project?: string
  device?: string
  status?: string
  request?: string
}

const ALL = 'all'
const STATUSES: AssistStatus[] = ['pending', 'handling', 'resolved', 'false_alarm']

function columns(now: Date): Column<AssistRequest>[] {
  return [
    {
      key: 'reason',
      header: '原因',
      grow: 1.2,
      mobile: 'title',
      cell: (r) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-text-primary">{assistReasonLabels[r.reason]}</span>
          <span className="truncate text-small text-text-muted">{r.slotName ?? r.deviceName}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: '状态',
      mobile: 'trailing',
      cell: (r) => <Badge tone={statusTone[r.status]}>{assistStatusLabels[r.status]}</Badge>,
    },
    {
      key: 'project',
      header: '项目',
      grow: 1.2,
      mobile: 'hidden',
      cell: (r) => <span className="truncate">{r.projectName}</span>,
    },
    {
      key: 'received',
      header: '收到',
      mobile: 'meta',
      cell: (r) => <Num>{`${formatMoment(r.receivedAt, now)}${r.queued ? ' · 补发' : ''}`}</Num>,
    },
    {
      key: 'response',
      header: '响应时长',
      mobile: 'meta',
      cell: (r) =>
        r.responseSeconds === null ? (
          '未响应'
        ) : (
          <Num>{`响应 ${formatSeconds(r.responseSeconds)}`}</Num>
        ),
    },
    {
      key: 'handling',
      header: '处理人',
      mobile: 'hidden',
      cell: (r) => r.handledBy?.name ?? '—',
    },
    {
      key: 'tier',
      header: '终端能力',
      mobile: 'hidden',
      cell: (r) => assistTierLabels[r.tier],
    },
  ]
}

/** 统计：一行细线分隔的数字，不堆卡片 */
function StatsLine({ stats }: { stats: AssistStats }) {
  const item = (label: string, value: string | number, accent = false) => (
    <div className="flex min-w-0 flex-col gap-1 px-4 py-3">
      <dt className="truncate text-caption text-text-muted">{label}</dt>
      <dd
        className={
          accent
            ? 'text-body-large whitespace-nowrap text-accent-primary'
            : 'text-body-large whitespace-nowrap'
        }
      >
        <Num>{String(value)}</Num>
      </dd>
    </div>
  )
  const sec = (s: number | null) => (s === null ? '—' : formatSeconds(s))
  return (
    <dl
      aria-label="求助统计"
      className="grid grid-cols-3 divide-line-hairline rounded-card border border-line-hairline desktop:grid-cols-9 desktop:divide-x"
    >
      {item('求助', stats.total)}
      {item('待接', stats.byStatus.pending ?? 0, (stats.byStatus.pending ?? 0) > 0)}
      {item('处理中', stats.byStatus.handling ?? 0)}
      {item('已解决', stats.byStatus.resolved ?? 0)}
      {item('误报', stats.byStatus.false_alarm ?? 0)}
      {item('超时升级', stats.escalated)}
      {item('平均响应', sec(stats.avgResponseSeconds))}
      {item('中位响应', sec(stats.medianResponseSeconds))}
      {item('P90 响应', sec(stats.p90ResponseSeconds))}
    </dl>
  )
}

function Records({ search }: { search: Search }) {
  const navigate = useNavigate()
  const bp = useBreakpoint()
  const current = useCurrentProject()
  const projectId =
    search.project === ALL ? undefined : (search.project ?? current.project?.id ?? undefined)
  const devices = useDevices(projectId, Boolean(projectId))
  const status = STATUSES.includes(search.status as AssistStatus)
    ? (search.status as AssistStatus)
    : undefined
  const filter = {
    ...(projectId ? { projectId } : {}),
    ...(projectId && search.device ? { deviceId: search.device } : {}),
    ...(status ? { status } : {}),
  }
  const list = useInfiniteQuery({
    queryKey: ['assist', 'list', filter],
    queryFn: ({ pageParam }) => api.assist.list({ ...filter, limit: 50, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
  const stats = useQuery({
    queryKey: ['assist', 'stats', filter],
    queryFn: () => api.assist.stats(filter),
  })
  const opened = useQuery({
    queryKey: ['assist', 'get', search.request],
    queryFn: () => api.assist.get({ id: search.request as string }),
    enabled: Boolean(search.request),
  })
  const items = list.data?.pages.flatMap((p) => p.items) ?? []
  const now = new Date()

  const set = (patch: Partial<Search>) =>
    void navigate({
      to: '.',
      search: ((prev: Search) => {
        const next: Record<string, string | undefined> = { ...prev, ...patch }
        return Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined))
      }) as never,
      replace: true,
    } as never)

  const projectOptions = [
    { value: ALL, label: '全部项目' },
    ...current.projects.map((p) => ({ value: p.id, label: p.name })),
  ]
  const deviceOptions = [
    { value: ALL, label: '全部设备' },
    ...(devices.data ?? []).map((d) => ({ value: d.id, label: d.name })),
  ]
  const statusOptions = [
    { value: ALL, label: '全部状态' },
    ...STATUSES.map((s) => ({ value: s, label: assistStatusLabels[s] })),
  ]

  let body: ReactNode
  if (list.isPending) body = <RowsSkeleton rows={4} />
  else if (list.isError) body = <LoadError error={list.error} onRetry={() => list.refetch()} />
  else
    body = (
      <div className="flex flex-col gap-4">
        <DataTable
          aria-label="求助记录"
          rows={items}
          columns={columns(now)}
          getRowId={(r) => r.id}
          onRowOpen={(r) => set({ request: r.id })}
          viewportClassName="max-h-(--zj-layout-dialog)"
          empty={
            <EmptyState
              icon={<LifeBuoy {...icon} aria-hidden />}
              title="没有符合条件的求助"
              description="终端上有人按下求助后，这里按收到时间倒序列出，并统计响应时长"
            />
          }
        />
        {list.hasNextPage && (
          <Button
            variant="secondary"
            className="self-center"
            loading={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            加载更早的记录
          </Button>
        )}
      </div>
    )

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-2 tablet:grid-cols-3 desktop:flex desktop:flex-wrap">
        <Select
          aria-label="项目"
          options={projectOptions}
          value={search.project === ALL ? ALL : (projectId ?? ALL)}
          onValueChange={(v) => set({ project: v, device: undefined })}
          className="desktop:w-(--zj-layout-menu)"
        />
        <Select
          aria-label="设备"
          options={deviceOptions}
          value={projectId ? (search.device ?? ALL) : ALL}
          disabled={!projectId}
          onValueChange={(v) => set({ device: v === ALL ? undefined : v })}
          className="desktop:w-(--zj-layout-menu)"
        />
        <Select
          aria-label="状态"
          options={statusOptions}
          value={status ?? ALL}
          onValueChange={(v) => set({ status: v === ALL ? undefined : v })}
          className="desktop:w-(--zj-layout-menu)"
        />
      </div>
      {stats.data && <StatsLine stats={stats.data} />}
      {body}
      <Sheet
        open={Boolean(search.request)}
        onOpenChange={(o) => !o && set({ request: undefined })}
        title={opened.data ? `求助 · ${assistReasonLabels[opened.data.reason]}` : '求助'}
        description={
          opened.data
            ? `${opened.data.projectName} · 收到于 ${formatMoment(opened.data.receivedAt, now)}`
            : undefined
        }
      >
        {opened.isPending ? (
          <RowsSkeleton rows={3} />
        ) : opened.isError ? (
          <LoadError error={opened.error} onRetry={() => opened.refetch()} />
        ) : opened.data ? (
          <AssistRequestPanel request={opened.data} compact={bp === 'mobile'} inRecords />
        ) : null}
      </Sheet>
    </div>
  )
}

function AssistPage() {
  const search = useSearch({ strict: false }) as Search
  const navigate = useNavigate()
  const session = useSession()
  const current = useCurrentProject()
  const tab = search.tab === 'settings' ? 'settings' : 'records'
  return (
    <Page title="求助记录" description="终端现场求助：谁在哪台设备求助、多久有人接、怎么处理的">
      <RequirePermission permission="assist.request.handle">
        <Tabs
          aria-label="求助记录与设置"
          value={tab}
          onValueChange={(v) =>
            void navigate({
              to: '.',
              search: ((prev: Search) => ({
                p: prev.p,
                ...(v === 'settings' ? { tab: v } : {}),
              })) as never,
              replace: true,
            } as never)
          }
          items={[
            { value: 'records', label: '记录', content: <Records search={search} /> },
            {
              value: 'settings',
              label: '求助设置',
              content: current.project ? (
                <AssistSettingsPanel
                  project={current.project}
                  canEdit={can(session, 'assist.settings.manage')}
                />
              ) : (
                <RowsSkeleton rows={3} />
              ),
            },
          ]}
        />
      </RequirePermission>
    </Page>
  )
}

export { AssistPage }
