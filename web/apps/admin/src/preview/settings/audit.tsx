import { useInfiniteQuery } from '@tanstack/react-query'
import type { AuditEvent } from '@zhijing/contract'
import { Button, type Column, DataTable, EmptyState, icon } from '@zhijing/ui'
import { ScrollText } from 'lucide-react'
import type { ReactNode } from 'react'
import { api } from '../../api/client.ts'
import { can, useSession } from '../../auth/session.tsx'
import { withPreviewData } from '../shell.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'
import { AUDIT_LABELS, formatTime } from './labels.ts'
import { NoAccess, SettingsPage } from './settings-page.tsx'

const columns: Column<AuditEvent>[] = [
  {
    key: 'action',
    header: '操作',
    grow: 2,
    mobile: 'title',
    cell: (e) => (
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-text-primary">{AUDIT_LABELS[e.action]}</span>
        {e.targetLabel && (
          <span className="truncate text-small text-text-muted">{e.targetLabel}</span>
        )}
      </span>
    ),
  },
  {
    key: 'actor',
    header: '操作人',
    mobile: 'meta',
    cell: (e) => e.actor?.displayName ?? '未识别账号',
  },
  {
    key: 'time',
    header: '时间',
    mono: true,
    mobile: 'meta',
    cell: (e) => formatTime(e.occurredAt),
  },
  { key: 'ip', header: 'IP', mono: true, mobile: 'meta', cell: (e) => e.ip ?? '—' },
]

function Audit() {
  const session = useSession()
  const allowed = can(session, 'identity.audit.read')
  const events = useInfiniteQuery({
    queryKey: ['audit', 'list'],
    queryFn: ({ pageParam }) => api.audit.list({ limit: 50, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: allowed,
  })
  const items = events.data?.pages.flatMap((p) => p.items) ?? []

  let body: ReactNode
  if (!allowed) body = <NoAccess />
  else if (events.isPending) body = <RowsSkeleton rows={4} />
  else if (events.isError)
    body = <LoadError error={events.error} onRetry={() => events.refetch()} />
  else if (items.length === 0)
    body = (
      <EmptyState
        icon={<ScrollText {...icon} aria-hidden />}
        title="还没有审计记录"
        description="登录、权限变更和敏感操作会记录在这里"
      />
    )
  else
    body = (
      <div className="flex flex-col gap-4">
        <DataTable aria-label="审计日志" rows={items} columns={columns} getRowId={(e) => e.id} />
        {events.hasNextPage && (
          <Button
            variant="secondary"
            className="self-center"
            loading={events.isFetchingNextPage}
            onClick={() => void events.fetchNextPage()}
          >
            加载更早的记录
          </Button>
        )}
      </div>
    )

  return (
    <SettingsPage
      tab="audit"
      title="审计日志"
      description={`${session.tenant.name} · 只追加，任何人都不能修改或删除`}
    >
      {body}
    </SettingsPage>
  )
}

export const SettingsAudit = withPreviewData(Audit)
