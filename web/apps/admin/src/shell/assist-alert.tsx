import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  type AssistHandling,
  type AssistRequest,
  assistHandlingLabels,
  assistReasonLabels,
  assistStatusLabels,
  assistTierLabels,
} from '@zhijing/contract'
import {
  Badge,
  Button,
  cx,
  Field,
  floatingSurface,
  IconButton,
  icon,
  Textarea,
  useBreakpoint,
  useToast,
} from '@zhijing/ui'
import {
  BellOff,
  BellRing,
  ChevronLeft,
  ChevronRight,
  Footprints,
  MessageSquareText,
  Minimize2,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../api/client.ts'
import { can, useSession } from '../auth/session.tsx'
import { ObjButton, objButtonAttrs } from '../objects/components.tsx'
import { formatSeconds, statusTone, useNow, waitedSeconds } from '../pages/assist/format.ts'
import { Num } from '../pages/assist/num.tsx'
import { AssistPosition } from '../pages/assist/position.tsx'
import { formatMoment } from '../pages/format.ts'
import { toUserMessage } from '../pages/states.tsx'
import { hangupAssistCall, releaseAssistCall, useAssistCall } from './assist-call.ts'
import { AssistCallButtons, AssistCallStage } from './assist-call-panel.tsx'
import { formatCallDuration, isLive } from './assist-call-policy.ts'
import { useAssistRing } from './assist-ring.ts'
import { isPlatformSession } from './nav.ts'

export const assistKeys = {
  all: ['assist'] as const,
  active: ['assist', 'active'] as const,
}

/**
 * 现场求助告警（后台任何页面）：有待接求助时弹出并响铃，显示项目、设备、底图位置、原因、已等多久；
 * 按钮 接听视频 / 接听语音（按终端能力与本机设备启用，WebRTC 见 assist-call.ts）/ 回文字 / 我去现场 / 标为误报。
 * 接单后这张单留在弹窗里（只对接单人），可通话、继续回文字、标为已解决；通话中收起时提示条显示通话时长。
 * 不做模态：值班的人可能正在别的页面操作，弹窗固定在角落（手机在底部导航上方），可收起成一条提示。
 */
export function AssistAlert() {
  const session = useSession()
  const enabled = !isPlatformSession(session) && can(session, 'assist.request.handle')
  const active = useQuery({
    queryKey: assistKeys.active,
    queryFn: () => api.assist.active(),
    enabled,
    // 实时通道断开时的兜底：30 秒拉一次
    refetchInterval: 30_000,
  })
  const mine = (active.data ?? []).filter(
    (r) => r.status === 'pending' || r.handledBy?.userId === session.user.id,
  )
  const pending = mine.filter((r) => r.status === 'pending')
  const [muted, setMuted] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [index, setIndex] = useState(0)
  const pendingIds = pending.map((r) => r.id).join(',')
  // 有新的待接求助进来：自动展开
  useEffect(() => {
    if (pendingIds) setCollapsed(false)
  }, [pendingIds])
  const { blocked } = useAssistRing(enabled && pending.length > 0 && !muted)
  const bp = useBreakpoint()
  const mobile = bp === 'mobile'
  const call = useAssistCall().state
  const calling = isLive(call)
  const now = useNow(calling && call.phase === 'connected')

  if (!enabled || mine.length === 0) return null
  const current = mine[Math.min(index, mine.length - 1)] as AssistRequest
  // 外层占住可放弹窗的区域（不拦点击），弹窗在里面最高撑满、内容区自己滚动
  const area = cx(
    'pointer-events-none fixed z-(--zj-z-overlay) flex flex-col',
    mobile
      ? 'inset-x-2 top-(--zj-layout-topbar) bottom-(--zj-layout-bottom-nav) justify-end py-2'
      : 'top-(--zj-layout-topbar) right-4 bottom-0 w-(--zj-layout-sheet) items-end py-4',
  )

  if (collapsed)
    return (
      <div className={area}>
        <button
          type="button"
          data-testid="assist-alert-collapsed"
          onClick={() => setCollapsed(false)}
          className={cx(
            floatingSurface,
            'pointer-events-auto flex items-center gap-2 rounded-card px-4 py-2 text-small',
          )}
        >
          <BellRing {...icon} aria-hidden className="text-status-warning" />
          <span>
            现场求助 · 待接{' '}
            <span className="font-mono text-accent-primary tabular-nums">{pending.length}</span>
            {calling && (
              <>
                {' '}
                · {call.phase === 'connected' ? '通话中' : '正在接通'}
                {call.connectedAt !== null && (
                  <>
                    {' '}
                    <span className="font-mono tabular-nums">
                      {formatCallDuration(now - call.connectedAt)}
                    </span>
                  </>
                )}
              </>
            )}
            {mine.length > pending.length && (
              <>
                {' '}
                · 处理中{' '}
                <span className="font-mono tabular-nums">{mine.length - pending.length}</span>
              </>
            )}
          </span>
        </button>
      </div>
    )

  return (
    <div className={area}>
      <section
        role="alertdialog"
        aria-modal="false"
        aria-labelledby="assist-alert-title"
        data-testid="assist-alert"
        className={cx(
          floatingSurface,
          'pointer-events-auto flex max-h-full w-full flex-col overflow-hidden rounded-panel',
        )}
      >
        <header className="flex items-center gap-2 border-b border-line-hairline px-4 py-2">
          <BellRing {...icon} aria-hidden className="shrink-0 text-status-warning" />
          <h2 id="assist-alert-title" className="text-body font-medium">
            现场求助
          </h2>
          {mine.length > 1 && (
            <span className="flex items-center text-small text-text-muted">
              <IconButton
                label="上一条"
                size="sm"
                disabled={index === 0}
                onClick={() => setIndex((i) => Math.max(0, i - 1))}
              >
                <ChevronLeft {...icon} aria-hidden />
              </IconButton>
              <span className="font-mono tabular-nums">
                {Math.min(index, mine.length - 1) + 1} / {mine.length}
              </span>
              <IconButton
                label="下一条"
                size="sm"
                disabled={index >= mine.length - 1}
                onClick={() => setIndex((i) => Math.min(mine.length - 1, i + 1))}
              >
                <ChevronRight {...icon} aria-hidden />
              </IconButton>
            </span>
          )}
          <span className="ml-auto flex items-center">
            <IconButton
              label={muted ? '恢复提示音' : '静音'}
              size="sm"
              onClick={() => setMuted((m) => !m)}
            >
              {muted ? <BellOff {...icon} aria-hidden /> : <BellRing {...icon} aria-hidden />}
            </IconButton>
            <IconButton label="收起" size="sm" onClick={() => setCollapsed(true)}>
              <Minimize2 {...icon} aria-hidden />
            </IconButton>
          </span>
        </header>
        {blocked && !muted && pending.length > 0 && (
          <p className="border-b border-line-hairline px-4 py-2 text-small text-text-secondary">
            浏览器拦下了提示音：点一下页面任意处即可开启
          </p>
        )}
        <AssistRequestPanel key={current.id} request={current} compact={mobile} />
      </section>
    </div>
  )
}

/** 一张求助单的处理面板：弹窗与求助记录详情共用。inRecords 时不显示「在求助记录里查看」 */
export function AssistRequestPanel({
  request: r,
  compact,
  inRecords = false,
}: {
  request: AssistRequest
  compact: boolean
  inRecords?: boolean
}) {
  const client = useQueryClient()
  const session = useSession()
  const { toast } = useToast()
  const now = useNow(r.status === 'pending')
  const call = useAssistCall().state
  const inCall = isLive(call) && call.requestId === r.id
  const [replying, setReplying] = useState(false)
  const [text, setText] = useState('')
  const [confirmFalse, setConfirmFalse] = useState(false)
  const key = () => ({ context: { idempotencyKey: crypto.randomUUID() } })
  const done = (title: string) => (updated: AssistRequest) => {
    client.setQueryData<AssistRequest[]>(['assist', 'active'], (list) =>
      list?.map((x) => (x.id === updated.id ? updated : x)),
    )
    void client.invalidateQueries({ queryKey: ['assist'] })
    toast({ title, tone: 'success' })
  }
  const failed = (title: string) => (e: unknown) =>
    toast({ title, description: toUserMessage(e), tone: 'danger' })

  const accept = useMutation({
    mutationFn: (handling: AssistHandling) => api.assist.accept({ id: r.id, handling }, key()),
    onSuccess: (u) => done(`已接单：${assistHandlingLabels[u.handling ?? 'onsite']}`)(u),
    onError: failed('没能接单'),
  })
  const reply = useMutation({
    mutationFn: () => api.assist.reply({ id: r.id, text: text.trim() }, key()),
    onSuccess: (u) => {
      setText('')
      setReplying(false)
      const last = u.replies.at(-1)
      done(last?.delivered ? '文字已发到终端屏幕' : '回复已记下，但设备离线，文字没送到终端')(u)
    },
    onError: failed('文字没有发出'),
  })
  const resolve = useMutation({
    // 先挂断（单子关了 api 就不收信令了），再标解决
    mutationFn: async () => {
      if (inCall) await hangupAssistCall('closed')
      return api.assist.resolve({ id: r.id }, key())
    },
    onSuccess: done('已标为已解决'),
    onError: failed('没能标为已解决'),
  })
  const falseAlarm = useMutation({
    mutationFn: async () => {
      if (inCall) await hangupAssistCall('closed')
      return api.assist.markFalseAlarm({ id: r.id }, key())
    },
    onSuccess: done('已标为误报'),
    onError: failed('没能标为误报'),
  })
  const busy = accept.isPending || reply.isPending || resolve.isPending || falseAlarm.isPending
  const pending = r.status === 'pending'
  const open = pending || r.status === 'handling'
  // 别人解决 / 标误报、或被收回：释放本机麦克风和摄像头
  useEffect(() => {
    if (r.status !== 'pending' && r.status !== 'handling') releaseAssistCall(r.id)
  }, [r.id, r.status])
  const mineCall =
    r.status === 'handling' &&
    r.handledBy?.userId === session.user.id &&
    (r.handling === 'video' || r.handling === 'voice')

  return (
    <div className="flex min-h-0 flex-col overflow-y-auto">
      <div className="flex flex-col gap-3 px-4 py-4">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-headline text-text-primary">{assistReasonLabels[r.reason]}</p>
          <Badge tone={statusTone[r.status]}>{assistStatusLabels[r.status]}</Badge>
        </div>
        <p className="text-small text-text-secondary" data-testid="assist-waited">
          {pending ? (
            <>
              已等 <Num className="text-accent-primary">{formatSeconds(waitedSeconds(r, now))}</Num>
            </>
          ) : (
            <>
              {r.handling
                ? `${r.handledBy?.name ?? '管理员'}已接单 · ${assistHandlingLabels[r.handling]}`
                : '未接单'}
              {r.closedAt &&
                ` · ${assistStatusLabels[r.status]}于 ${formatMoment(r.closedAt, new Date(now))}`}
              {r.responseSeconds !== null && (
                <>
                  {' '}
                  · 响应 <Num>{formatSeconds(r.responseSeconds)}</Num>
                </>
              )}
            </>
          )}
          {r.escalationLevel > 0 && ' · 超时已通知更多人'}
        </p>
        <dl className="grid grid-cols-3 gap-x-3 gap-y-1 text-small">
          <dt className="text-text-muted">项目</dt>
          <dd className="col-span-2 truncate">{r.projectName}</dd>
          <dt className="text-text-muted">设备</dt>
          <dd className="col-span-2 truncate">
            {r.slotName ?? r.deviceName}
            {r.slotName && r.slotName !== r.deviceName ? ` · ${r.deviceName}` : ''}
          </dd>
          <dt className="text-text-muted">终端能力</dt>
          <dd className="col-span-2">{assistTierLabels[r.tier]}</dd>
          {(r.queued || r.presses > 1) && (
            <>
              <dt className="text-text-muted">说明</dt>
              <dd className="col-span-2">
                {[
                  r.queued
                    ? `断网补发，游客按下于 ${formatMoment(r.raisedAt, new Date(now))}`
                    : null,
                  r.presses > 1 ? `60 秒内按了 ${r.presses} 次` : null,
                ]
                  .filter(Boolean)
                  .join('；')}
              </dd>
            </>
          )}
        </dl>
        <AssistCallStage request={r} />
        {(!compact || pending) && !inCall ? <AssistPosition request={r} /> : null}
        {r.replies.length > 0 && (
          <ol aria-label="已回复的文字" className="flex flex-col gap-1 text-small">
            {r.replies.map((x) => (
              <li key={x.id} className="rounded-control bg-surface-page px-3 py-2">
                <span className="text-text-primary">{x.text}</span>
                <span className="block text-caption text-text-muted">
                  {x.by ?? '管理员'} · {formatMoment(x.at, new Date(now))}
                  {x.delivered ? ' · 已送达终端' : ' · 设备离线，未送达'}
                </span>
              </li>
            ))}
          </ol>
        )}
        {replying && (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (text.trim()) reply.mutate()
            }}
          >
            <Field label="回给终端屏幕的文字" hint="听障游客看屏幕；最多 500 字">
              <Textarea
                value={text}
                maxLength={500}
                rows={3}
                autoFocus
                onChange={(e) => setText(e.target.value)}
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" type="button" onClick={() => setReplying(false)}>
                取消
              </Button>
              <Button
                size="sm"
                variant="primary"
                type="submit"
                loading={reply.isPending}
                disabled={!text.trim()}
              >
                发到终端
              </Button>
            </div>
          </form>
        )}
      </div>
      {open && (
        <footer className="flex flex-col gap-2 border-t border-line-hairline px-4 py-3">
          {pending && !inCall && (
            <AssistCallButtons
              request={r}
              busy={busy}
              accept={(media) => accept.mutateAsync(media)}
            />
          )}
          {mineCall && !inCall && <AssistCallButtons request={r} busy={busy} />}
          <div className="flex flex-wrap gap-2">
            {!replying && (
              <Button
                size="sm"
                variant={
                  pending && r.tier !== 'video' && r.tier !== 'voice' ? 'primary' : 'secondary'
                }
                disabled={busy}
                leading={<MessageSquareText {...icon} aria-hidden />}
                onClick={() => setReplying(true)}
              >
                回文字
              </Button>
            )}
            {pending ? (
              <Button
                size="sm"
                disabled={busy}
                loading={accept.isPending}
                leading={<Footprints {...icon} aria-hidden />}
                onClick={() => accept.mutate('onsite')}
              >
                我去现场
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                disabled={busy}
                loading={resolve.isPending}
                onClick={() => resolve.mutate()}
              >
                标为已解决
              </Button>
            )}
            {confirmFalse ? (
              <ObjButton
                size="sm"
                variant="danger"
                disabled={busy}
                loading={falseAlarm.isPending}
                onPress={() => falseAlarm.mutate()}
              >
                确认是误报
              </ObjButton>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => setConfirmFalse(true)}
              >
                标为误报
              </Button>
            )}
          </div>
          {!inRecords && (
            <Link
              to="/assist"
              search={((prev: Record<string, unknown>) => ({ p: prev.p, request: r.id })) as never}
              {...objButtonAttrs('secondary', 'self-start', 'sm')}
            >
              在求助记录里查看
            </Link>
          )}
        </footer>
      )}
    </div>
  )
}
