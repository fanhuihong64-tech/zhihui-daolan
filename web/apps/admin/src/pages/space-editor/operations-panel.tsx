import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { RouteRecomputeRun, SpaceOperation } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { cx, Sheet, useToast } from '@zhijing/ui'
import { History, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import { can, useSession } from '../../auth/session.tsx'
import { EmptySlot, ObjButton } from '../../objects/components.tsx'
import {
  actorLabel,
  conflictTargetIds,
  IdempotencyKeeper,
  operationTitle,
  operationUndoView,
  recomputeHint,
  relativeTime,
} from './operations.ts'

/** 操作记录与撤回（二期 2C）：列表、本人可撤回的最近一条、最近一次重算说明 */

const memberKey = ['member', 'list'] as const

export const operationKeys = {
  list: (spaceId: string) => ['space', 'operations', spaceId] as const,
  recompute: (spaceId: string) => ['space', 'route-recompute', spaceId] as const,
}

export function useSpaceOperations(spaceId: string | undefined) {
  return useQuery({
    queryKey: operationKeys.list(spaceId ?? ''),
    queryFn: () => api.spaceOperation.list({ spaceId: spaceId as string, limit: 50 }),
    enabled: Boolean(spaceId),
    // 抽屉关着也要知道「有没有可撤的」，顶栏按钮据此决定形状
    staleTime: 10_000,
  })
}

export function useRecomputeRun(spaceId: string | undefined) {
  return useQuery({
    queryKey: operationKeys.recompute(spaceId ?? ''),
    queryFn: async (): Promise<RouteRecomputeRun | null> => {
      const result = await api.routeNetwork.recomputeRuns({ spaceId: spaceId as string, limit: 1 })
      return result.items[0] ?? null
    },
    enabled: Boolean(spaceId),
    // 正在算就跟着看，算完停下
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === 'queued' || status === 'running' ? 2_000 : false
    },
  })
}

/** member.list 需要身份权限；拿不到名单时只写「我 / 其他成员」，不露用户 id */
function useMemberNames() {
  const session = useSession()
  const allowed = can(session, 'identity.member.read')
  const query = useQuery({
    queryKey: memberKey,
    queryFn: () => api.member.list({ limit: 100 }),
    enabled: allowed,
    staleTime: 5 * 60_000,
  })
  const names: Record<string, string> = {}
  for (const member of query.data?.items ?? []) names[member.userId] = member.displayName
  return { names, selfId: session.user.id }
}

/** 顶栏次按钮：没有可撤回的操作时是禁用形状，不解释 */
export function UndoLatestButton({
  enabled,
  busy,
  onPress,
}: {
  enabled: boolean
  busy: boolean
  onPress: () => void
}) {
  return (
    <ObjButton
      variant="secondary"
      disabled={!enabled || busy}
      loading={busy}
      onPress={onPress}
      ariaLabel="撤回上一次"
    >
      <Undo2 className="size-4" strokeWidth={1.75} aria-hidden />
      撤回上一次
    </ObjButton>
  )
}

/** 记录抽屉的打开按钮（图标 + 文字，手机只留图标） */
export function OperationsOpenButton({ onPress }: { onPress: () => void }) {
  return (
    <ObjButton variant="secondary" onPress={onPress} ariaLabel="操作记录">
      <History className="size-4" strokeWidth={1.75} aria-hidden />
      <span className="hidden tablet:inline">操作记录</span>
    </ObjButton>
  )
}

function OperationRow({
  op,
  actor,
  conflict,
  busy,
  onUndo,
}: {
  op: SpaceOperation
  actor: string
  conflict: boolean
  busy: boolean
  onUndo: (op: SpaceOperation) => void
}) {
  const view = operationUndoView(op)
  return (
    <li>
      <div
        data-conflict={conflict ? '' : undefined}
        className={cx(
          'flex items-start gap-4 rounded-card border bg-surface-card p-4',
          conflict ? 'border-accent-primary' : 'border-line-hairline',
        )}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-body text-text-primary">{operationTitle(op)}</span>
          <span className="text-small text-text-muted">
            {actor} · {relativeTime(op.createdAt)}
          </span>
        </div>
        {view.action === 'undo' && (
          <ObjButton
            size="sm"
            variant="secondary"
            loading={busy}
            onPress={() => onUndo(op)}
            className="shrink-0"
          >
            撤回这次
          </ObjButton>
        )}
        {view.action === 'blocked' && (
          <span className="flex shrink-0 flex-col items-end gap-1">
            <ObjButton size="sm" variant="secondary" disabled>
              撤回这次
            </ObjButton>
            <span className="text-caption text-text-muted">{view.note}</span>
          </span>
        )}
        {view.action === 'none' && view.tag && (
          <span className="shrink-0 text-small text-text-muted">{view.tag}</span>
        )}
      </div>
    </li>
  )
}

/** 抽屉内容（纯展示）：三项不可撤回状态与空状态都在这里，测试不用起接口 */
export function OperationsList({
  items,
  names,
  selfId,
  conflictIds,
  busyId,
  onUndo,
}: {
  items: readonly SpaceOperation[]
  names: Readonly<Record<string, string>>
  selfId: string | undefined
  conflictIds: ReadonlySet<string>
  busyId: string | null
  onUndo: (op: SpaceOperation) => void
}) {
  if (!items.length)
    return <EmptySlot title="还没有可撤回的改动">挪动点位或设备位后会出现在这里</EmptySlot>
  return (
    <ul aria-label="最近的编辑操作" className="flex flex-col gap-2">
      {items.map((op) => (
        <OperationRow
          key={op.id}
          op={op}
          actor={actorLabel(op.actorUserId, selfId, names)}
          conflict={conflictIds.has(op.id)}
          busy={busyId === op.id}
          onUndo={onUndo}
        />
      ))}
    </ul>
  )
}

/**
 * 撤回：服务端最近一次或指定一条。请求带幂等键（同一操作失败重试复用），
 * 成功后刷新地图与列表，冲突时把 targetIds 交给页面高亮。
 */
export function useUndoOperations({
  spaceId,
  onConflict,
}: {
  spaceId: string | undefined
  onConflict?: (targetIds: string[]) => void
}) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const keeper = useRef(new IdempotencyKeeper())
  const [busyId, setBusyId] = useState<string | null>(null)

  const refresh = useCallback(() => {
    if (!spaceId) return
    void qc.invalidateQueries({ queryKey: operationKeys.list(spaceId) })
    void qc.invalidateQueries({ queryKey: operationKeys.recompute(spaceId) })
  }, [qc, spaceId])

  const undo = useCallback(
    async (op: Pick<SpaceOperation, 'id'>): Promise<boolean> => {
      if (!spaceId || busyId) return false
      setBusyId(op.id)
      try {
        await api.spaceOperation.undo(
          { spaceId, id: op.id },
          { context: { idempotencyKey: keeper.current.take(op.id) } },
        )
        keeper.current.finish()
        // 点位 / 设备位 / 空间列表一起刷新：地图上的对象回到改前
        await Promise.all([
          qc.invalidateQueries({ queryKey: ['poi', 'list'] }),
          qc.invalidateQueries({ queryKey: ['deviceSlot', 'list'] }),
          qc.invalidateQueries({ queryKey: ['space', 'list'] }),
        ])
        refresh()
        toast({ title: '已撤回', tone: 'success' })
        return true
      } catch (error) {
        const facing = toUserFacingError(error)
        const targets = conflictTargetIds(error)
        if (targets.length) onConflict?.(targets)
        toast({ title: facing.reason, description: facing.action, tone: 'danger' })
        if (facing.key === 'OPERATION_ALREADY_UNDONE' || facing.key === 'OPERATION_NOT_FOUND')
          refresh()
        return false
      } finally {
        setBusyId(null)
      }
    },
    [spaceId, busyId, qc, refresh, toast, onConflict],
  )

  return { undo, busyId, refresh }
}

/** 抽屉容器：打开才拉成员名单，列表本身一直轻量轮询已有缓存 */
export function OperationsDrawer({
  spaceId,
  open,
  onOpenChange,
  onConflict,
  onUndone,
}: {
  spaceId: string | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
  onConflict?: (targetIds: string[]) => void
  onUndone?: () => void
}) {
  const ops = useSpaceOperations(spaceId)
  const { names, selfId } = useMemberNames()
  const [conflictIds, setConflictIds] = useState<ReadonlySet<string>>(new Set())

  const items = ops.data?.items ?? []
  const conflicts = new Set(conflictIds)
  for (const op of items) {
    if (op.undoBlockedReason === 'conflict') conflicts.add(op.id)
  }

  const handleConflict = useCallback(
    (targetIds: string[]) => {
      const hit = new Set(
        items.filter((op) => op.targetIds.some((id) => targetIds.includes(id))).map((op) => op.id),
      )
      setConflictIds(hit)
      onConflict?.(targetIds)
    },
    [items, onConflict],
  )

  const { undo, busyId } = useUndoOperations({ spaceId, onConflict: handleConflict })

  // 撤回成功或列表刷新后清掉高亮
  const previous = useRef(ops.data?.items)
  useEffect(() => {
    if (previous.current !== ops.data?.items) {
      previous.current = ops.data?.items
      setConflictIds(new Set())
    }
  }, [ops.data?.items])

  const handleUndo = (op: SpaceOperation) => {
    void undo(op).then((ok) => {
      if (!ok) return
      setConflictIds(new Set())
      onUndone?.()
    })
  }

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="操作记录"
      description="最近 50 次点位与设备位改动"
    >
      <div className="flex flex-col gap-4 py-2">
        {ops.isPending ? (
          <RowSkeleton />
        ) : ops.isError ? (
          <p className="text-small text-text-secondary">
            {toUserFacingError(ops.error).reason}
            <button
              type="button"
              className="ml-2 underline underline-offset-2"
              onClick={() => void ops.refetch()}
            >
              重试
            </button>
          </p>
        ) : (
          <OperationsList
            items={items}
            names={names}
            selfId={selfId}
            conflictIds={conflicts}
            busyId={busyId}
            onUndo={handleUndo}
          />
        )}
      </div>
    </Sheet>
  )
}

function RowSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-2">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="h-(--zj-obj-row-height) rounded-card border border-line-hairline bg-surface-raised"
        />
      ))}
    </div>
  )
}

/** 重算说明一行：没有记录时什么也不说 */
export function RecomputeNote({ run }: { run: RouteRecomputeRun | null | undefined }) {
  const text = recomputeHint(run)
  if (!text) return null
  return <p className="text-small text-text-muted">{text}</p>
}
