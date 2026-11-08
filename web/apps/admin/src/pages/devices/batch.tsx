import { useQueryClient } from '@tanstack/react-query'
import type { Device, DeviceCommand } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { Button, cx, Dialog, useToast } from '@zhijing/ui'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client.ts'
import {
  BATCH_COPY,
  type BatchKind,
  batchProgress,
  COMMAND_LABEL,
  COMMAND_STATUS_LABEL,
  commandTone,
  isFinalStatus,
  refreshResultText,
} from './fleet.ts'
import { ScreenshotDialog } from './screenshot.tsx'

interface Item {
  device: Pick<Device, 'id' | 'name' | 'status'>
  command: DeviceCommand | null
  error: { code: string; message: string } | null
}

const TONE: Record<ReturnType<typeof commandTone>, string> = {
  progress: 'text-status-info',
  success: 'text-status-success',
  danger: 'text-status-danger',
  muted: 'text-text-muted',
}

const POLL_MS = 1500

/**
 * 批量指令：确认 → 一次请求给每台各建一条指令 → 逐台轮询回执直到完结。
 * 关掉对话框不取消指令（离线的照样排队，上线后执行），回执仍记在每台设备的「指令」里。
 */
export function BatchCommandDialog({
  kind,
  devices,
  onClose,
}: {
  kind: BatchKind | null
  devices: readonly Device[]
  onClose: () => void
}) {
  const client = useQueryClient()
  const { toast } = useToast()
  const [items, setItems] = useState<Item[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [shot, setShot] = useState<{ id: string; name: string } | null>(null)
  const itemsRef = useRef<Item[] | null>(null)
  itemsRef.current = items

  // 打开新一轮时清掉上一轮的结果
  useEffect(() => {
    if (kind) setItems(null)
  }, [kind])

  // 轮询未完结的指令；对话框关掉或全部完结即停
  useEffect(() => {
    if (!kind || !items) return
    if (items.every((i) => !i.command || isFinalStatus(i.command.status))) return
    const timer = setTimeout(async () => {
      const current = itemsRef.current ?? []
      const next = await Promise.all(
        current.map(async (i) => {
          if (!i.command || isFinalStatus(i.command.status)) return i
          try {
            return { ...i, command: await api.deviceCommand.get({ id: i.command.id }) }
          } catch {
            return i
          }
        }),
      )
      setItems(next)
    }, POLL_MS)
    return () => clearTimeout(timer)
  }, [kind, items])

  if (!kind) return null
  const copy = BATCH_COPY[kind]
  const label = COMMAND_LABEL[kind]
  const offline = devices.filter((d) => d.status !== 'online').length

  const send = async (targets: readonly Pick<Device, 'id' | 'name' | 'status'>[]) => {
    setBusy(true)
    try {
      const res = await api.deviceCommand.createBatch(
        {
          deviceIds: targets.map((d) => d.id),
          kind,
          params: kind === 'screenshot' ? { maxWidth: 3840 } : {},
        },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
      const byId = new Map(res.items.map((it) => [it.deviceId, it]))
      const fresh: Item[] = targets.map((d) => ({
        device: d,
        command: byId.get(d.id)?.command ?? null,
        error: byId.get(d.id)?.error ?? null,
      }))
      setItems((prev) => {
        if (!prev) return fresh
        const replaced = new Map(fresh.map((f) => [f.device.id, f]))
        return prev.map((p) => replaced.get(p.device.id) ?? p)
      })
      for (const d of targets)
        void client.invalidateQueries({ queryKey: ['deviceCommand', 'list', d.id] })
    } catch (e) {
      const u = toUserFacingError(e)
      toast({ title: u.reason, description: u.action, tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const close = () => {
    setItems(null)
    onClose()
  }

  if (!items) {
    return (
      <Dialog
        open
        onOpenChange={(o) => !o && close()}
        title={`对 ${devices.length} 台设备${label}？`}
        description={copy.body}
        footer={
          <>
            <Button variant="ghost" onClick={close}>
              取消
            </Button>
            <Button
              variant={copy.danger ? 'danger' : 'primary'}
              loading={busy}
              onClick={() => void send(devices)}
            >
              {label} {devices.length} 台
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <ul
            aria-label="将下发的设备"
            className="flex max-h-(--zj-layout-popover) flex-col overflow-auto rounded-control border border-line-hairline [&>*+*]:border-t [&>*+*]:border-line-hairline"
          >
            {devices.map((d) => (
              <li key={d.id} className="flex items-center gap-2 px-3 py-2 text-small">
                <span
                  role="img"
                  aria-label={d.status === 'online' ? '在线' : '离线'}
                  className={cx(
                    'size-2 shrink-0 rounded-full',
                    d.status === 'online' ? 'bg-status-success' : 'bg-line-strong',
                  )}
                />
                <span className="min-w-0 truncate">{d.name}</span>
              </li>
            ))}
          </ul>
          {offline > 0 && (
            <p className="text-small text-text-muted">
              其中 <span className="font-mono tabular-nums">{offline}</span>{' '}
              台离线，指令先排队，上线后执行
            </p>
          )}
        </div>
      </Dialog>
    )
  }

  const p = batchProgress(items)
  const seg = (n: number) => `${(n * 100) / Math.max(1, p.total)}%`
  const failed = items.filter(
    (i) => !i.command || ['failed', 'rejected', 'expired'].includes(i.command.status),
  )
  return (
    <>
      <Dialog
        open
        width="wide"
        onOpenChange={(o) => !o && close()}
        title={`${label} · ${p.total} 台`}
        description={
          !p.done
            ? '终端逐台回执，关掉也会继续执行'
            : p.queued > 0
              ? '在线设备已全部回执；离线的排队，上线后执行'
              : '全部回执已收到'
        }
        footer={
          <>
            {p.done && failed.length > 0 && (
              <Button
                variant="secondary"
                loading={busy}
                onClick={() => void send(failed.map((f) => f.device))}
              >
                重试失败的 {failed.length} 台
              </Button>
            )}
            <Button variant={p.done ? 'primary' : 'ghost'} onClick={close}>
              {p.done ? '完成' : '关闭'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div
              className="flex h-2 overflow-hidden rounded-tag bg-surface-hover"
              role="progressbar"
              aria-label={`${label}进度`}
              aria-valuemin={0}
              aria-valuemax={p.total}
              aria-valuenow={p.succeeded + p.failed}
            >
              <span className="h-full bg-status-success" style={{ width: seg(p.succeeded) }} />
              <span className="h-full bg-status-danger" style={{ width: seg(p.failed) }} />
              <span className="h-full bg-status-info" style={{ width: seg(p.inFlight) }} />
            </div>
            <p className="text-small text-text-secondary" data-testid="batch-counts">
              <span className="font-mono text-text-primary tabular-nums">
                {p.succeeded} / {p.total}
              </span>{' '}
              台成功
              {p.inFlight > 0 && ` · ${p.inFlight} 台执行中`}
              {p.queued > 0 && ` · ${p.queued} 台排队`}
              {p.failed > 0 && <span className="text-status-danger"> · {p.failed} 台失败</span>}
            </p>
          </div>
          <ul
            aria-label="逐台结果"
            className="flex max-h-(--zj-layout-popover) flex-col overflow-auto [&>*+*]:border-t [&>*+*]:border-line-hairline"
          >
            {items.map((i) => (
              <BatchRow
                key={i.device.id}
                item={i}
                onView={(id) => setShot({ id, name: i.device.name })}
              />
            ))}
          </ul>
        </div>
      </Dialog>
      <ScreenshotDialog
        commandId={shot?.id ?? null}
        title={shot ? `${shot.name} · 截屏` : ''}
        onClose={() => setShot(null)}
      />
    </>
  )
}

function BatchRow({ item, onView }: { item: Item; onView: (commandId: string) => void }) {
  const c = item.command
  const status = c?.status
  const note = !c
    ? (item.error?.message ?? '没能下发')
    : c.error
      ? c.error.message
      : c.kind === 'refreshContent' && status === 'succeeded'
        ? refreshResultText(c.result)
        : status === 'queued' && item.device.status !== 'online'
          ? '离线，上线后执行'
          : null
  return (
    <li
      className="flex min-h-12 flex-col justify-center gap-1 py-2 tablet:flex-row tablet:items-center tablet:gap-4"
      data-testid="batch-row"
      data-status={status ?? 'error'}
    >
      <span className="min-w-0 flex-1 truncate text-small text-text-primary">
        {item.device.name}
      </span>
      <span className="flex min-w-0 items-center gap-3 tablet:justify-end">
        {note && (
          <span
            className={cx(
              'min-w-0 truncate text-small',
              !c || c.error ? 'text-status-danger' : 'text-text-muted',
            )}
          >
            {note}
          </span>
        )}
        {c?.kind === 'screenshot' && status === 'succeeded' && (
          <Button variant="ghost" size="sm" onClick={() => onView(c.id)}>
            查看原图
          </Button>
        )}
        <span
          className={cx(
            'shrink-0 text-small whitespace-nowrap',
            status ? TONE[commandTone(status)] : 'text-status-danger',
          )}
        >
          {status ? COMMAND_STATUS_LABEL[status] : '下发失败'}
        </span>
      </span>
    </li>
  )
}
