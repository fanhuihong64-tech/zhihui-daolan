import type { BrainCheck, BrainCheckStatus, BrainTaskView } from '@zhijing/contract'
import { Badge, Button, cx, Dialog, Notice, Status, useToast } from '@zhijing/ui'
import { RefreshCw, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { useBrainOverview, useRedriveDeadLetters, useRunPatrol } from '../../api/brain.ts'
import { formatMoment } from '../format.ts'
import { toUserMessage } from '../states.tsx'
import { Panel } from './shared.tsx'

const statusKind: Record<BrainCheckStatus, 'online' | 'warning' | 'fault'> = {
  ok: 'online',
  warn: 'warning',
  error: 'fault',
}

const statusText: Record<BrainCheckStatus, string> = {
  ok: '正常',
  warn: '注意',
  error: '异常',
}

const barClass: Record<BrainCheckStatus, string> = {
  ok: 'bg-status-success',
  warn: 'bg-status-warning',
  error: 'bg-status-danger',
}

const kindLabel: Record<BrainTaskView['kind'], string> = {
  queue: '队列',
  cron: '定时',
  loop: '循环',
}

/** 巡检的一句话总状态 */
function overallText(
  status: BrainCheckStatus,
  counts: { ok: number; warn: number; error: number },
) {
  if (counts.error > 0)
    return `${counts.error} 项异常${counts.warn > 0 ? `、${counts.warn} 项需要注意` : ''}`
  if (counts.warn > 0) return `${counts.warn} 项需要注意`
  if (status === 'ok' && counts.ok > 0) return '全部正常'
  return '还没有巡检记录'
}

/** 最近 24 小时状态条：每一段是一次巡检；没有记录时留一条灰底 */
function HistoryBar({ check }: { check: BrainCheck }) {
  if (check.history.length === 0)
    return <div className="h-2 rounded-tag bg-line-hairline" aria-hidden />
  return (
    <div
      className="flex h-2 items-stretch gap-px overflow-hidden rounded-tag bg-line-hairline"
      aria-label={`${check.name}最近 24 小时状态`}
      role="img"
    >
      {check.history.map((point) => (
        <span
          key={point.at}
          className={cx('min-w-px flex-1', barClass[point.status])}
          title={`${formatMoment(point.at)} · ${statusText[point.status]}`}
        />
      ))}
    </div>
  )
}

function CheckRow({ check }: { check: BrainCheck }) {
  return (
    <li className="flex min-w-0 flex-col gap-2 border-t border-line-hairline px-4 py-3 tablet:px-6">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="flex min-w-0 items-center gap-2 text-body text-text-primary">
            <span className="truncate">{check.name}</span>
            <span className="shrink-0 font-mono text-caption text-text-muted">{check.key}</span>
          </p>
          <p className="text-small text-text-secondary">{check.message}</p>
        </div>
        <Status
          kind={statusKind[check.status]}
          label={statusText[check.status]}
          className="shrink-0"
        />
      </div>
      <HistoryBar check={check} />
    </li>
  )
}

function TaskRow({ task }: { task: BrainTaskView }) {
  const success = task.successRate === null ? '—' : `${Math.round(task.successRate * 100)}%`
  const lastRun = task.lastRunAt ? formatMoment(task.lastRunAt) : '还没跑过'
  return (
    <li className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-line-hairline px-4 py-3 text-small tablet:grid-cols-6 tablet:items-center tablet:px-6">
      <div className="col-span-2 flex min-w-0 flex-col gap-1 tablet:col-span-2">
        <p className="flex min-w-0 items-center gap-2">
          <span className="truncate text-body text-text-primary">{task.name}</span>
          <Badge tone="neutral">{kindLabel[task.kind]}</Badge>
          {task.cpuHeavy && <Badge tone="neutral">重活</Badge>}
        </p>
        <p className="truncate text-caption text-text-muted" title={task.description}>
          {task.description}
        </p>
        {task.lastStatus === 'failed' && task.lastError && (
          <p className="truncate text-caption text-status-danger" title={task.lastError}>
            最近一次失败：{task.lastError}
          </p>
        )}
      </div>
      <div className="flex min-w-0 flex-col">
        <span className="text-caption text-text-muted">最近运行</span>
        <span className="truncate text-text-primary">{lastRun}</span>
      </div>
      <div className="flex min-w-0 flex-col">
        <span className="text-caption text-text-muted">耗时</span>
        <span className="font-mono tabular-nums text-text-primary">
          {task.lastDurationMs === null ? '—' : `${task.lastDurationMs} ms`}
        </span>
      </div>
      <div className="flex min-w-0 flex-col">
        <span className="text-caption text-text-muted">成功率</span>
        <span
          className={cx(
            'font-mono tabular-nums',
            task.successRate !== null && task.successRate < 0.7
              ? 'text-status-warning'
              : 'text-text-primary',
          )}
        >
          {success}
          <span className="ml-1 text-caption text-text-muted">（{task.runs} 次）</span>
        </span>
      </div>
      <div className="flex min-w-0 flex-col">
        <span className="text-caption text-text-muted">排队</span>
        <span className="font-mono tabular-nums text-text-primary">
          {task.backlog}
          {task.oldestWaitSeconds !== null && task.oldestWaitSeconds > 60 && (
            <span className="ml-1 text-caption text-text-muted">
              最久 {formatWait(task.oldestWaitSeconds)}
            </span>
          )}
        </span>
      </div>
    </li>
  )
}

function formatWait(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} 秒`
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分钟`
  return `${Math.round(seconds / 3600)} 小时`
}

/**
 * 平台总控 · 系统页的「运行状态」区块（B3-4）。
 * 只加这一块，不动同页的版本 / 服务 / 证书等内容。
 */
export function BrainPanel() {
  const overview = useBrainOverview()
  const patrol = useRunPatrol()
  const redrive = useRedriveDeadLetters()
  const { toast } = useToast()
  const [pending, setPending] = useState<{ queue: string; label: string; count: number } | null>(
    null,
  )
  const s = overview.data

  const runPatrol = () => {
    patrol.mutate(undefined, {
      onSuccess: () => toast({ title: '巡检完成', tone: 'success' }),
      onError: (error) => toast({ title: toUserMessage(error), tone: 'danger' }),
    })
  }

  const confirmRedrive = () => {
    if (!pending) return
    redrive.mutate(
      { queue: pending.queue, limit: 100 },
      {
        onSuccess: (result) => {
          toast({ title: `已重新入队 ${result.moved} 条`, tone: 'success' })
          setPending(null)
        },
        onError: (error) => toast({ title: toUserMessage(error), tone: 'danger' }),
      },
    )
  }

  return (
    <Panel
      title="知径智慧导览大脑"
      meta={s?.checkedAt ? `最近巡检 ${formatMoment(s.checkedAt)}` : '还没有巡检记录'}
      action={
        <Button
          size="sm"
          variant="secondary"
          leading={<RefreshCw className="size-4" aria-hidden />}
          loading={patrol.isPending}
          onClick={runPatrol}
        >
          立即巡检
        </Button>
      }
    >
      {overview.error ? (
        <div className="px-4 pb-4 tablet:px-6">
          <Notice tone="danger">{toUserMessage(overview.error)}</Notice>
        </div>
      ) : !s ? (
        <p className="px-4 pb-4 text-small text-text-muted tablet:px-6">正在读取运行状态…</p>
      ) : (
        <div className="flex min-w-0 flex-col gap-4 pb-4">
          <div className="px-4 tablet:px-6">
            <Notice
              tone={s.status === 'ok' ? 'success' : s.status === 'warn' ? 'warning' : 'danger'}
            >
              {overallText(s.status, s.counts)}
              {s.durationMs !== null && (
                <span className="ml-2 text-text-muted">单次巡检 {s.durationMs} 毫秒</span>
              )}
            </Notice>
          </div>

          <section aria-label="巡检项" className="flex flex-col">
            <h3 className="px-4 pb-2 text-small font-medium text-text-secondary tablet:px-6">
              巡检项
            </h3>
            {s.checks.length === 0 ? (
              <p className="px-4 pb-2 text-small text-text-muted tablet:px-6">
                还没有巡检记录，点「立即巡检」跑一次
              </p>
            ) : (
              <ul className="flex flex-col">
                {s.checks.map((check) => (
                  <CheckRow key={check.key} check={check} />
                ))}
              </ul>
            )}
          </section>

          <section aria-label="后台任务" className="flex flex-col">
            <h3 className="flex flex-wrap items-baseline gap-2 px-4 pb-2 text-small font-medium text-text-secondary tablet:px-6">
              后台任务
              <span className="font-regular text-caption text-text-muted">
                共 {s.tasks.length} 个 · 队列排队 {s.queueBacklog.queued} 个
                {s.queueBacklog.oldestWaitSeconds !== null &&
                  ` · 最久等待 ${formatWait(s.queueBacklog.oldestWaitSeconds)}`}
              </span>
            </h3>
            <ul className="flex flex-col">
              {s.tasks.map((task) => (
                <TaskRow key={task.key} task={task} />
              ))}
            </ul>
          </section>

          <section aria-label="死信队列" className="flex flex-col gap-2 px-4 tablet:px-6">
            {s.deadLetters.map((dead) =>
              dead.count > 0 ? (
                <Notice
                  key={dead.queue}
                  tone="warning"
                  action={
                    <Button
                      size="sm"
                      variant="secondary"
                      leading={<RotateCcw className="size-4" aria-hidden />}
                      onClick={() =>
                        setPending({ queue: dead.queue, label: dead.label, count: dead.count })
                      }
                    >
                      重新入队
                    </Button>
                  }
                >
                  {dead.label}死信队列有 {dead.count} 条任务
                </Notice>
              ) : null,
            )}
            {s.deadLetters.every((dead) => dead.count === 0) && (
              <p className="text-small text-text-muted">没有死信</p>
            )}
          </section>

          <p className="px-4 text-caption text-text-muted tablet:px-6">
            {s.instance} · Node {s.nodeVersion.replace(/^v/, '')} · 已运行{' '}
            {formatWait(s.uptimeSeconds)} · 版本 {s.version}
          </p>
        </div>
      )}

      <Dialog
        open={Boolean(pending)}
        onOpenChange={(open) => !open && setPending(null)}
        title="把死信重新入队？"
        description={
          pending
            ? `「${pending.label}」死信队列里的 ${pending.count} 条任务会按原队列重新执行（本次最多 100 条）；再失败会重新进入死信。此操作会写入审计日志。`
            : ''
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setPending(null)}>
              取消
            </Button>
            <Button variant="primary" loading={redrive.isPending} onClick={confirmRedrive}>
              重新入队
            </Button>
          </>
        }
      />
    </Panel>
  )
}
