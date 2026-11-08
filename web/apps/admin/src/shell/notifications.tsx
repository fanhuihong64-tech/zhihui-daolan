import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  NOTIFICATION_CATEGORIES,
  type Notification,
  type NotificationCategory,
  notificationCategoryLabels,
} from '@zhijing/contract'
import {
  Button,
  cx,
  EmptyState,
  focusRing,
  IconButton,
  icon,
  Sheet,
  Skeleton,
  Tabs,
} from '@zhijing/ui'
import { Bell, BellOff, CheckCheck } from 'lucide-react'
import { useState } from 'react'
import { api } from '../api/client.ts'
import { useSession } from '../auth/session.tsx'
import { LoadError } from '../pages/states.tsx'

export const notificationKeys = {
  all: ['notification'] as const,
  count: ['notification', 'unread-count'] as const,
  list: (category: string) => ['notification', 'list', category] as const,
}

export function useUnreadCount(refetchInterval: number | false = false) {
  return useQuery({
    queryKey: notificationKeys.count,
    queryFn: () => api.notification.unreadCount(),
    refetchInterval,
    staleTime: 15_000,
  })
}

function useNotificationList(category: NotificationCategory | 'all', enabled: boolean) {
  return useInfiniteQuery({
    queryKey: notificationKeys.list(category),
    queryFn: ({ pageParam }) =>
      api.notification.list({
        limit: 20,
        ...(pageParam ? { cursor: pageParam } : {}),
        ...(category === 'all' ? {} : { category }),
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
  })
}

export function useMarkRead() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { ids?: string[]; category?: NotificationCategory }) =>
      api.notification.markRead(input),
    onSuccess: () => void client.invalidateQueries({ queryKey: notificationKeys.all }),
  })
}

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** 刚刚 / n 分钟前 / n 小时前 / 月日 时分 */
export function relativeTime(iso: string, now = Date.now()): string {
  const diff = Math.max(0, now - new Date(iso).getTime())
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return timeFormat.format(new Date(iso))
}

/** 铃铛：未读角标是"关键数字"，用朱砂 */
export function NotificationBell({ onOpen }: { onOpen: () => void }) {
  const count = useUnreadCount().data?.total ?? 0
  return (
    <span className="relative inline-flex">
      <IconButton
        label={count ? `通知，${count} 条未读` : '通知'}
        size="sm"
        onClick={onOpen}
        data-testid="zj-bell"
      >
        <Bell {...icon} aria-hidden />
      </IconButton>
      {count > 0 && (
        <span
          aria-hidden
          className="pointer-events-none absolute -top-1 -right-1 inline-flex h-4 min-w-4 items-center justify-center rounded-round bg-accent-fill px-1 font-mono text-caption leading-none text-accent-on-fill tabular-nums"
        >
          {count > 99 ? '99+' : count}
        </span>
      )}
    </span>
  )
}

function Item({ n, onOpen }: { n: Notification; onOpen: (n: Notification) => void }) {
  const unread = n.readAt === null
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(n)}
        className={cx(
          focusRing,
          'flex w-full gap-3 rounded-control px-3 py-3 text-left transition-colors hover:bg-surface-hover',
        )}
      >
        <span
          aria-hidden
          className={cx(
            'mt-2 size-2 shrink-0 rounded-round',
            unread ? 'bg-accent-primary' : 'bg-transparent',
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-baseline gap-2">
            <span
              className={cx(
                'min-w-0 flex-1 text-body',
                unread ? 'text-text-primary' : 'text-text-secondary',
              )}
            >
              {n.title}
              {unread && <span className="sr-only">（未读）</span>}
            </span>
            <span className="shrink-0 font-mono text-caption text-text-muted tabular-nums">
              {relativeTime(n.createdAt)}
            </span>
          </span>
          {n.body && <span className="text-small text-text-muted">{n.body}</span>}
          <span className="text-caption text-text-muted">
            {notificationCategoryLabels[n.category]}
          </span>
        </span>
      </button>
    </li>
  )
}

function List({
  category,
  onOpen,
}: {
  category: NotificationCategory | 'all'
  onOpen: (n: Notification) => void
}) {
  const session = useSession()
  const navigate = useNavigate()
  const query = useNotificationList(category, true)
  const items = query.data?.pages.flatMap((p) => p.items) ?? []
  if (query.isPending)
    return (
      <div aria-busy className="flex flex-col gap-4 px-3 py-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-2">
            <Skeleton className="w-2/3" />
            <Skeleton className="w-1/3" />
          </div>
        ))}
      </div>
    )
  if (query.isError) return <LoadError error={query.error} onRetry={() => void query.refetch()} />
  if (items.length === 0) {
    const canInvite = session.permissions.includes('identity.member.invite')
    return (
      <EmptyState
        icon={<BellOff {...icon} aria-hidden />}
        title={category === 'all' ? '没有通知' : `没有${notificationCategoryLabels[category]}通知`}
        description="成员邀请、角色变更、设备激活与在线状态变化会在这里提醒；发布相关的提醒还在开发中"
        action={
          canInvite && category !== 'device' && category !== 'release' ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void navigate({ to: '/settings/members' } as never)}
            >
              去邀请成员
            </Button>
          ) : undefined
        }
      />
    )
  }
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-1" aria-label="通知列表">
        {items.map((n) => (
          <Item key={n.id} n={n} onOpen={onOpen} />
        ))}
      </ul>
      {query.hasNextPage && (
        <Button
          variant="ghost"
          size="sm"
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          加载更早的
        </Button>
      )}
    </div>
  )
}

/** 通知抽屉：PC / 平板右侧，手机底部；按类别筛选，点开即已读并跳到相关页面 */
export function NotificationDrawer({
  open,
  onOpenChange,
  initialCategory = 'all',
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialCategory?: NotificationCategory | 'all'
}) {
  const navigate = useNavigate()
  const counts = useUnreadCount().data
  const markRead = useMarkRead()
  const [category, setCategory] = useState<NotificationCategory | 'all'>(initialCategory)

  const openItem = (n: Notification) => {
    if (n.readAt === null) markRead.mutate({ ids: [n.id] })
    onOpenChange(false)
    if (n.link)
      void navigate({
        to: n.link,
        search: (prev: Record<string, unknown>) => ({ p: prev.p }),
      } as never)
  }

  const total = counts?.total ?? 0
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="通知"
      description={total ? `${total} 条未读` : '全部已读'}
      footer={
        <Button
          variant="secondary"
          size="sm"
          disabled={total === 0}
          loading={markRead.isPending}
          leading={<CheckCheck {...icon} aria-hidden />}
          onClick={() => markRead.mutate(category === 'all' ? {} : { category })}
        >
          {category === 'all' ? '全部标为已读' : `${notificationCategoryLabels[category]}标为已读`}
        </Button>
      }
    >
      <Tabs
        aria-label="通知类别"
        value={category}
        onValueChange={(v) => setCategory(v as NotificationCategory | 'all')}
        items={[
          { value: 'all', label: '全部', count: total },
          ...NOTIFICATION_CATEGORIES.map((c) => ({
            value: c,
            label: notificationCategoryLabels[c],
            count: counts?.byCategory[c] ?? 0,
          })),
        ]}
      />
      <div className="pt-3">{open && <List category={category} onOpen={openItem} />}</div>
    </Sheet>
  )
}
