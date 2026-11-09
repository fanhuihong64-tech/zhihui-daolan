import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  DEVICE_CREDENTIAL_ROTATE_DAYS,
  type Device,
  type DeviceCommand,
  type DeviceCommandKind,
  type DeviceHeartbeat,
  type DeviceSlot,
  type IssuedActivationCode,
  type Space,
} from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import {
  Button,
  buttonClass,
  Checkbox,
  cx,
  Dialog,
  Field,
  IconButton,
  Input,
  icon,
  Menu,
  Notice,
  Tabs,
  useToast,
} from '@zhijing/ui'
import {
  Ban,
  Camera,
  CircleCheck,
  CircleDashed,
  Ellipsis,
  KeyRound,
  Link2,
  Monitor,
  MonitorOff,
  PanelTopOpen,
  Power,
  RefreshCw,
  RotateCw,
  Sun,
  Timer,
  Trash2,
  TriangleAlert,
  Volume2,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { api } from '../../api/client.ts'
import {
  keys,
  useDeviceCommands,
  useDeviceContent,
  useDeviceHeartbeats,
  useDeviceSession,
} from '../../api/queries.ts'
import { can, useSession } from '../../auth/session.tsx'
import { useStepUp } from '../../auth/step-up.tsx'
import { formatMoment } from '../format.ts'
import { AssistCapability, capabilityDetail } from './assist-capability.tsx'
import {
  adviceFor,
  COMMAND_LABEL,
  COMMAND_STATUS_LABEL,
  CONTENT_STATE_LABEL,
  type CommandTone,
  type ContentState,
  commandPermissions,
  commandTone,
  contentState,
  describeCommand,
  formatMb,
  headingLabel,
  healthSummary,
  isFinalStatus,
  nextRotation,
  refreshResultText,
} from './fleet.ts'
import { ScreenshotDialog } from './screenshot.tsx'

const ORIENTATION_LABEL = { landscape: '横屏', portrait: '竖屏', auto: '跟随终端' } as const

export function Prop({
  label,
  children,
  mono,
}: {
  label: string
  children: ReactNode
  mono?: boolean
}) {
  return (
    <div className="grid grid-cols-3 gap-3 py-2">
      <dt className="text-small text-text-muted">{label}</dt>
      <dd
        className={cx('col-span-2 min-w-0 text-small', mono && 'font-mono break-all tabular-nums')}
      >
        {children}
      </dd>
    </div>
  )
}

const propList = 'flex flex-col [&>*+*]:border-t [&>*+*]:border-line-hairline'

function useHasAll() {
  const session = useSession()
  return (perms: readonly string[]) => perms.every((p) => can(session, p as never))
}

// ── 设备位（待安装）──

export function SlotDetail({
  slot,
  space,
  now,
}: {
  slot: DeviceSlot
  space: Space | undefined
  now: Date
}) {
  const code = slot.activationCode
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2 rounded-card border border-line-hairline bg-surface-page p-4">
        <span className="inline-flex items-center gap-1 text-small text-text-secondary">
          <CircleDashed {...icon} aria-hidden />
          待安装：终端还没激活到这个设备位
        </span>
        {code ? (
          <p className="text-small text-text-muted">
            激活码末 4 位{' '}
            <span className="font-mono text-text-primary tabular-nums">{code.hint}</span>，
            {new Date(code.expiresAt) < now
              ? '已过期，请重发'
              : `${formatMoment(code.expiresAt, now)} 前有效`}
          </p>
        ) : (
          <p className="text-small text-text-muted">
            没有有效的激活码，可重发一个，或直接认领终端屏幕上的设备码
          </p>
        )}
      </div>
      <dl className={propList}>
        <Prop label="设备类型">{slot.deviceType.name}</Prop>
        <Prop label="所属空间">{space?.name.zh ?? '暂未指定'}</Prop>
        <Prop label="位置">
          {slot.position ? (
            <span className="font-mono tabular-nums">
              底图 {Math.round(slot.position.pixel.x)}, {Math.round(slot.position.pixel.y)}
            </span>
          ) : (
            '未点选'
          )}
        </Prop>
        <Prop label="屏幕朝向">{headingLabel(slot.heading)}</Prop>
        <Prop label="屏幕方向">{ORIENTATION_LABEL[slot.orientation]}</Prop>
        <Prop label="新建于" mono>
          {formatMoment(slot.createdAt, now)}
        </Prop>
      </dl>
    </div>
  )
}

export function SlotActions({
  slot,
  onIssued,
  onClaim,
}: {
  slot: DeviceSlot
  onIssued: (codes: IssuedActivationCode[]) => void
  onClaim: () => void
}) {
  const has = useHasAll()
  const client = useQueryClient()
  const { toast } = useToast()
  const stepUp = useStepUp('停用设备位会作废激活码')
  const [confirmRetire, setConfirmRetire] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const manage = has(['device.slot.manage'])
  const activate = has(['device.unit.activate'])
  if (!manage && !activate) return null

  const run = async (key: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key)
    try {
      await fn()
      toast({ title: done, tone: 'success' })
      void client.invalidateQueries({ queryKey: ['deviceSlot'] })
    } catch (e) {
      if (e instanceof Error && e.message === '已取消二次验证') return
      const u = toUserFacingError(e)
      toast({ title: u.reason, description: u.action, tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="grid grid-cols-2 gap-3">
        {activate && (
          <Button variant="secondary" leading={<Link2 {...icon} aria-hidden />} onClick={onClaim}>
            认领设备码
          </Button>
        )}
        {manage && (
          <Button
            variant="secondary"
            loading={busy === 'reissue'}
            leading={<KeyRound {...icon} aria-hidden />}
            onClick={() =>
              void run(
                'reissue',
                async () => onIssued([await api.deviceSlot.reissueCode({ id: slot.id })]),
                '已生成新激活码，旧码作废',
              )
            }
          >
            重发激活码
          </Button>
        )}
      </div>
      {manage && (
        <div className="flex justify-end gap-1">
          {slot.activationCode && (
            <Button
              variant="ghost"
              size="sm"
              loading={busy === 'void'}
              onClick={() =>
                void run('void', () => api.deviceSlot.voidCode({ id: slot.id }), '激活码已作废')
              }
            >
              作废激活码
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => setConfirmRetire(true)}>
            停用设备位
          </Button>
        </div>
      )}
      <Dialog
        open={confirmRetire}
        onOpenChange={setConfirmRetire}
        title={`停用「${slot.name}」？`}
        description="激活码作废，这个设备位不再出现在列表里。之后要用，需重新新建"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmRetire(false)}>
              取消
            </Button>
            <Button
              variant="danger"
              loading={busy === 'retire'}
              onClick={() => {
                setConfirmRetire(false)
                void run(
                  'retire',
                  () => stepUp.run(() => api.deviceSlot.retire({ id: slot.id })),
                  '设备位已停用',
                )
              }}
            >
              停用
            </Button>
          </>
        }
      />
      {stepUp.dialog}
    </div>
  )
}

// ── 设备 ──

const TONE_CLASS: Record<CommandTone, string> = {
  progress: 'text-status-info',
  success: 'text-status-success',
  danger: 'text-status-danger',
  muted: 'text-text-muted',
}

function CommandRow({
  c,
  now,
  onCancel,
  onView,
}: {
  c: DeviceCommand
  now: Date
  onCancel?: () => void
  onView?: () => void
}) {
  const image =
    c.kind === 'screenshot' &&
    typeof c.result?.image === 'string' &&
    c.result.image.startsWith('data:image/')
      ? c.result.image
      : null
  const at = c.completedAt ?? c.acknowledgedAt ?? c.deliveredAt ?? c.createdAt
  return (
    <li className="flex flex-col gap-2 py-3" data-testid="command-row" data-status={c.status}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-small text-text-primary">{describeCommand(c)}</span>
        <span className={cx('shrink-0 text-small', TONE_CLASS[commandTone(c.status)])}>
          {COMMAND_STATUS_LABEL[c.status]}
        </span>
      </div>
      <div className="flex items-center justify-between gap-3 text-caption text-text-muted">
        <span className="font-mono tabular-nums">{formatMoment(at, now)}</span>
        {c.status === 'queued' && onCancel && (
          <Button variant="ghost" size="sm" onClick={onCancel}>
            取消
          </Button>
        )}
        {c.kind === 'screenshot' && c.status === 'succeeded' && !image && onView && (
          <Button variant="ghost" size="sm" onClick={onView}>
            查看原图
          </Button>
        )}
      </div>
      {c.error && <p className="text-caption text-status-danger">{c.error.message}</p>}
      {c.kind === 'refreshContent' && c.status === 'succeeded' && refreshResultText(c.result) && (
        <p className="text-caption text-text-secondary">{refreshResultText(c.result)}</p>
      )}
      {image && (
        <img
          src={image}
          alt={`截屏（${formatMoment(at, now)}）`}
          className="w-full rounded-control border border-line-hairline"
        />
      )}
    </li>
  )
}

export function Commands({ device, now }: { device: Device; now: Date }) {
  const has = useHasAll()
  const readable = has(['device.command.read'])
  const commands = useDeviceCommands(device.id, readable)
  const client = useQueryClient()
  const { toast } = useToast()
  const [shot, setShot] = useState<DeviceCommand | null>(null)
  if (!readable) return <p className="text-small text-text-muted">当前角色看不到指令记录</p>
  const items = commands.data ?? []
  if (commands.isPending) return <p className="text-small text-text-muted">读取中</p>
  if (items.length === 0)
    return (
      <p className="text-small text-text-muted">
        还没有下发过指令。下方按钮可重启、截屏、调音量亮度
      </p>
    )
  return (
    <>
      <ul
        aria-label="指令记录"
        className="flex flex-col [&>*+*]:border-t [&>*+*]:border-line-hairline"
      >
        {items.map((c) => (
          <CommandRow
            key={c.id}
            c={c}
            now={now}
            onView={() => setShot(c)}
            {...(has(['device.command.create'])
              ? {
                  onCancel: () =>
                    void api.deviceCommand
                      .cancel({ id: c.id })
                      .then(() => client.invalidateQueries({ queryKey: keys.commands(device.id) }))
                      .catch((e: unknown) => {
                        const u = toUserFacingError(e)
                        toast({ title: u.reason, description: u.action, tone: 'danger' })
                      }),
                }
              : {})}
          />
        ))}
      </ul>
      <ScreenshotDialog
        commandId={shot?.id ?? null}
        title={
          shot
            ? `${device.name} · 截屏（${formatMoment(shot.completedAt ?? shot.createdAt, now)}）`
            : ''
        }
        onClose={() => setShot(null)}
      />
    </>
  )
}

type Metric = 'cpuPercent' | 'temperatureC' | 'memoryFreeMb'
const METRICS: { key: Metric; label: string; unit: string }[] = [
  { key: 'cpuPercent', label: 'CPU', unit: '%' },
  { key: 'temperatureC', label: '温度', unit: '℃' },
  { key: 'memoryFreeMb', label: '可用内存', unit: 'MB' },
]

/** 心跳曲线：一条线、细网格、等宽刻度；终端没报的指标不画 */
function Sparkline({ points, unit }: { points: { t: number; v: number }[]; unit: string }) {
  const w = 320
  const h = 72
  const t0 = points[0]?.t ?? 0
  const t1 = points[points.length - 1]?.t ?? 1
  const vs = points.map((p) => p.v)
  const lo = Math.min(...vs)
  const hi = Math.max(...vs)
  const span = hi - lo || 1
  const x = (t: number) => (t1 === t0 ? w : ((t - t0) / (t1 - t0)) * w)
  const y = (v: number) => h - 4 - ((v - lo) / span) * (h - 8)
  const d = points
    .map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`)
    .join('')
  return (
    <div className="flex flex-col gap-1">
      <svg viewBox={`0 0 ${w} ${h}`} className="h-16 w-full" preserveAspectRatio="none" aria-hidden>
        <line x1="0" x2={w} y1={h - 1} y2={h - 1} className="stroke-line-hairline" />
        <path
          d={d}
          fill="none"
          className="stroke-text-secondary"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="flex justify-between font-mono text-caption text-text-muted tabular-nums">
        <span>
          {Math.round(lo)}–{Math.round(hi)} {unit}
        </span>
        <span>{points.length} 次</span>
      </div>
    </div>
  )
}

export function Heartbeats({ device, now }: { device: Device; now: Date }) {
  const beats = useDeviceHeartbeats(device.id)
  const [metric, setMetric] = useState<Metric>('cpuPercent')
  const items: DeviceHeartbeat[] = beats.data ?? []
  if (beats.isPending) return <p className="text-small text-text-muted">读取中</p>
  if (items.length === 0) return <p className="text-small text-text-muted">还没有心跳</p>
  const sorted = [...items].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
  const series = sorted
    .map((b) => ({ t: Date.parse(b.receivedAt), v: b.payload[metric] }))
    .filter((p): p is { t: number; v: number } => typeof p.v === 'number')
  const m = METRICS.find((x) => x.key === metric) as (typeof METRICS)[number]
  const latest = sorted[sorted.length - 1] as DeviceHeartbeat
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Tabs
          aria-label="指标"
          value={metric}
          onValueChange={(v) => setMetric(v as Metric)}
          items={METRICS.map((x) => ({ value: x.key, label: x.label }))}
        />
        {series.length >= 2 ? (
          <Sparkline points={series} unit={m.unit} />
        ) : (
          <p className="text-small text-text-muted">终端没有上报{m.label}，这项暂无曲线</p>
        )}
      </div>
      <dl className={propList}>
        <Prop label="最近心跳" mono>
          {formatMoment(latest.receivedAt, now)}
        </Prop>
        <Prop label="已运行" mono>
          {Math.floor(latest.payload.uptimeSeconds / 3600)} 小时{' '}
          {Math.floor((latest.payload.uptimeSeconds % 3600) / 60)} 分
        </Prop>
        <Prop label="时钟偏差" mono>
          {latest.payload.clockSkewMs === null
            ? '—'
            : `${(latest.payload.clockSkewMs / 1000).toFixed(1)} 秒`}
        </Prop>
        <Prop label="近 1 小时" mono>
          {items.filter((b) => now.getTime() - Date.parse(b.receivedAt) < 3_600_000).length} 次心跳
        </Prop>
      </dl>
    </div>
  )
}

const STATE_TONE: Record<ContentState, string> = {
  current: 'text-status-success',
  update: 'text-status-info',
  waiting: 'text-text-secondary',
  none: 'text-text-muted',
}

type UpkeepKind = 'refreshContent' | 'rotateCredentials'

/** 内容与凭据：期望版本对账状态、凭据轮换周期，各带一个按钮；进行中的那条指令状态跟在后面 */
export function Upkeep({ device, now }: { device: Device; now: Date }) {
  const has = useHasAll()
  const client = useQueryClient()
  const { toast } = useToast()
  const content = useDeviceContent(device.id)
  const commands = useDeviceCommands(device.id, has(['device.command.read']))
  const [busy, setBusy] = useState<UpkeepKind | null>(null)
  const canSend = device.lifecycle === 'active' && has(['device.command.create'])
  const latest = (kind: UpkeepKind) => commands.data?.find((c) => c.kind === kind)
  const lastRotated = commands.data?.find(
    (c) => c.kind === 'rotateCredentials' && c.status === 'succeeded',
  )
  const rotatedAt = lastRotated?.completedAt ?? null
  const next = nextRotation(rotatedAt ?? device.activatedAt, DEVICE_CREDENTIAL_ROTATE_DAYS)

  const send = async (kind: UpkeepKind) => {
    setBusy(kind)
    try {
      await api.deviceCommand.create(
        { deviceId: device.id, kind, params: {} },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
      toast({
        title: `已下发「${COMMAND_LABEL[kind]}」`,
        description: device.status === 'online' ? '回执会显示在下方' : '设备离线，上线后自动执行',
        tone: 'success',
      })
      void client.invalidateQueries({ queryKey: keys.commands(device.id) })
      void client.invalidateQueries({ queryKey: keys.content(device.id) })
    } catch (e) {
      const u = toUserFacingError(e)
      toast({ title: u.reason, description: u.action, tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  const running = (kind: UpkeepKind) => {
    const c = latest(kind)
    if (!c || isFinalStatus(c.status)) return null
    return (
      <span className="text-caption text-status-info" data-testid={`${kind}-running`}>
        {COMMAND_LABEL[kind]} · {COMMAND_STATUS_LABEL[c.status]}
      </span>
    )
  }

  const status = content.data
  const state = status ? contentState(status) : null
  return (
    <section
      aria-label="内容与凭据"
      className="flex flex-col rounded-card border border-line-hairline [&>*+*]:border-t [&>*+*]:border-line-hairline"
    >
      <div
        className="flex items-start justify-between gap-3 p-4"
        data-testid="content-state"
        data-state={state ?? 'loading'}
      >
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-caption text-text-muted">内容</span>
          <span className={cx('text-small', state ? STATE_TONE[state] : 'text-text-muted')}>
            {state ? CONTENT_STATE_LABEL[state] : '读取中'}
          </span>
          {status && (
            <span className="truncate font-mono text-caption text-text-muted tabular-nums">
              当前 {status.currentSeq ? `v${status.currentSeq}` : '无'}
              {status.desired && ` · 应为 v${status.desired.releaseSeq}`}
            </span>
          )}
          {running('refreshContent')}
        </div>
        {canSend && (
          <Button
            size="sm"
            variant="secondary"
            loading={busy === 'refreshContent'}
            leading={<RefreshCw {...icon} aria-hidden />}
            onClick={() => void send('refreshContent')}
          >
            刷新内容
          </Button>
        )}
      </div>
      <div className="flex items-start justify-between gap-3 p-4" data-testid="credential-state">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-caption text-text-muted">凭据</span>
          <span className="text-small text-text-primary">
            {rotatedAt ? (
              <>
                上次轮换{' '}
                <span className="font-mono tabular-nums">{formatMoment(rotatedAt, now)}</span>
              </>
            ) : (
              '激活后未轮换'
            )}
          </span>
          {next && (
            <span className="font-mono text-caption text-text-muted tabular-nums">
              {next < now
                ? '已到期，终端下次连上即轮换'
                : `${formatMoment(next.toISOString(), now)} 自动轮换`}
            </span>
          )}
          {running('rotateCredentials')}
        </div>
        {canSend && (
          <Button
            size="sm"
            variant="secondary"
            loading={busy === 'rotateCredentials'}
            leading={<KeyRound {...icon} aria-hidden />}
            onClick={() => void send('rotateCredentials')}
          >
            轮换凭据
          </Button>
        )}
      </div>
    </section>
  )
}

function Overview({
  device,
  space,
  now,
  typeName,
}: {
  device: Device
  space: Space | undefined
  now: Date
  typeName?: string | undefined
}) {
  const session = useDeviceSession(device.id, device.lifecycle === 'active')
  const health = healthSummary(device)
  const t = device.telemetry
  const toneClass = {
    ok: 'text-status-success',
    warning: 'text-status-warning',
    critical: 'text-status-danger',
    unknown: 'text-text-muted',
  }[health.tone]
  return (
    <div className="flex flex-col gap-6">
      <section
        aria-label="健康"
        className="flex flex-col gap-3 rounded-card border border-line-hairline bg-surface-page p-4"
      >
        <p className={cx('inline-flex items-center gap-1 text-small font-medium', toneClass)}>
          {health.tone === 'ok' ? (
            <CircleCheck {...icon} aria-hidden />
          ) : health.tone === 'unknown' ? (
            <CircleDashed {...icon} aria-hidden />
          ) : (
            <TriangleAlert {...icon} aria-hidden />
          )}
          {health.text}
        </p>
        {device.healthIssues.length > 0 && (
          <ul className="flex flex-col gap-3">
            {device.healthIssues.map((i) => (
              <li key={i.code} className="flex flex-col gap-1">
                <span
                  className={cx(
                    'text-small',
                    i.level === 'critical' ? 'text-status-danger' : 'text-text-primary',
                  )}
                >
                  {i.message}
                </span>
                {adviceFor(i) && (
                  <span className="text-small text-text-muted">建议：{adviceFor(i)}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <Upkeep device={device} now={now} />

      <dl className={propList}>
        <Prop label="长连接">
          {session.data?.online ? (
            <span>
              已连接
              {session.data.gatewayNode && (
                <span className="font-mono text-text-muted">
                  {' '}
                  · 节点 {session.data.gatewayNode}
                </span>
              )}
            </span>
          ) : device.lastDisconnectedAt ? (
            <span>
              未连接 · 断开于{' '}
              <span className="font-mono tabular-nums">
                {formatMoment(device.lastDisconnectedAt, now)}
              </span>
            </span>
          ) : (
            '未连接'
          )}
        </Prop>
        <Prop label="最后在线" mono>
          {device.lastSeenAt ? formatMoment(device.lastSeenAt, now) : '从未'}
        </Prop>
        <Prop label="激活于" mono>
          {device.activatedAt ? formatMoment(device.activatedAt, now) : '—'}
        </Prop>
        <Prop label="设备类型">{typeName ?? '—'}</Prop>
        <Prop label="求助能力">
          <span className="flex flex-col gap-1">
            <AssistCapability tier={device.assistTier} />
            <span className="text-caption text-text-muted">
              {capabilityDetail(device.capabilities)}
            </span>
          </span>
        </Prop>
        <Prop label="所属空间">{space?.name.zh ?? '暂未指定'}</Prop>
        <Prop label="型号">{device.model ?? '—'}</Prop>
        <Prop label="序列号" mono>
          {device.serialNumber ?? '—'}
        </Prop>
        <Prop label="软件版本" mono>
          {device.softwareVersion ?? t?.appVersion ?? '—'}
        </Prop>
        <Prop label="内容版本" mono>
          {device.contentVersion ?? '—'}
        </Prop>
        <Prop label="IP / MAC" mono>
          {[device.ipAddress, device.macAddress].filter(Boolean).join(' · ') || '—'}
        </Prop>
        <Prop label="系统">{device.os ?? '未上报'}</Prop>
      </dl>

      {t && (
        <dl aria-label="最近一次心跳" className={propList}>
          <Prop label="屏幕">{t.screenOn === null ? '—' : t.screenOn ? '亮屏' : '已关屏'}</Prop>
          <Prop label="音量 / 亮度" mono>
            {t.volume ?? '—'} / {t.brightness ?? '—'}
          </Prop>
          <Prop label="存储剩余" mono>
            {t.storageFreeMb === null
              ? '—'
              : `${formatMb(t.storageFreeMb)} / ${formatMb(t.storageTotalMb)}`}
          </Prop>
          <Prop label="网络">
            {
              { ethernet: '有线', wifi: 'Wi-Fi', cellular: '移动网络', unknown: '未知' }[
                t.network.type
              ]
            }
            {t.network.signal !== null && (
              <span className="font-mono text-text-muted tabular-nums">
                {' '}
                · 信号 {t.network.signal}
              </span>
            )}
          </Prop>
        </dl>
      )}
    </div>
  )
}

export function DeviceDetail({
  device,
  space,
  now,
  typeName,
}: {
  device: Device
  space: Space | undefined
  now: Date
  /** 设备位的设备类型名 */
  typeName?: string | undefined
}) {
  const [tab, setTab] = useState('overview')
  return (
    <div className="flex flex-col gap-4">
      <Link
        to="/devices/$deviceId"
        params={{ deviceId: device.id }}
        search={((prev: Record<string, unknown>) => ({ p: prev.p })) as never}
        className={cx(buttonClass('secondary', 'sm'), 'self-start')}
      >
        <PanelTopOpen {...icon} aria-hidden />
        查看完整配置
      </Link>
      <Tabs
        aria-label="设备详情"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: 'overview', label: '概况' },
          { value: 'commands', label: '指令' },
          { value: 'heartbeats', label: '心跳' },
        ]}
      />
      {tab === 'overview' && (
        <Overview device={device} space={space} now={now} typeName={typeName} />
      )}
      {tab === 'commands' && <Commands device={device} now={now} />}
      {tab === 'heartbeats' && <Heartbeats device={device} now={now} />}
    </div>
  )
}

// ── 指令与处置 ──

type Pending =
  | { kind: 'confirm'; command: DeviceCommandKind }
  | { kind: 'level'; command: 'setVolume' | 'setBrightness' }
  | { kind: 'schedule' }
  | { kind: 'revoke' }
  | { kind: 'retire' }

const DANGER_COPY: Partial<
  Record<DeviceCommandKind, { title: string; body: string; action: string }>
> = {
  reboot: {
    title: '重启',
    body: '终端黑屏约 1 分钟，期间游客看不到导览。离线时会排队，上线后执行',
    action: '重启',
  },
  screenOff: { title: '关屏', body: '屏幕熄灭但终端保持在线，可随时远程开屏', action: '关屏' },
}

export function DeviceActions({ device, onSent }: { device: Device; onSent?: () => void }) {
  const has = useHasAll()
  const client = useQueryClient()
  const { toast } = useToast()
  const stepUp = useStepUp('这项操作会让终端断开连接')
  const [pending, setPending] = useState<Pending | null>(null)
  const [level, setLevel] = useState(50)
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5, 6, 7])
  const [on, setOn] = useState('08:00')
  const [off, setOff] = useState('18:00')
  const [busy, setBusy] = useState(false)
  if (device.lifecycle !== 'active') return null

  const allowed = (kind: DeviceCommandKind) => has(commandPermissions(kind))
  const send = async (kind: DeviceCommandKind, params: Record<string, unknown> = {}) => {
    setBusy(true)
    try {
      const c = await api.deviceCommand.create(
        { deviceId: device.id, kind, params },
        { context: { idempotencyKey: crypto.randomUUID() } },
      )
      toast({
        title: `已下发「${COMMAND_LABEL[kind]}」`,
        description:
          c.status === 'queued' && device.status !== 'online'
            ? '设备离线，上线后自动执行'
            : '回执会显示在「指令」里',
        tone: 'success',
      })
      setPending(null)
      onSent?.()
      void client.invalidateQueries({ queryKey: keys.commands(device.id) })
    } catch (e) {
      const u = toUserFacingError(e)
      toast({ title: u.reason, description: u.action, tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }
  const dispose = async (what: 'revoke' | 'retire') => {
    setBusy(true)
    try {
      await stepUp.run(() =>
        what === 'revoke'
          ? api.device.revoke({ id: device.id })
          : api.device.retire({ id: device.id }),
      )
      toast({
        title: what === 'revoke' ? '已吊销，终端会立即断开' : '已退役，设备位回到待安装',
        tone: 'success',
      })
      setPending(null)
      void client.invalidateQueries({ queryKey: ['device'] })
      void client.invalidateQueries({ queryKey: ['deviceSlot'] })
    } catch (e) {
      if (e instanceof Error && e.message === '已取消二次验证') return
      const u = toUserFacingError(e)
      toast({ title: u.reason, description: u.action, tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const more = [
    ...(allowed('setVolume')
      ? [
          {
            label: '调音量',
            icon: <Volume2 {...icon} aria-hidden />,
            onSelect: () => openLevel('setVolume'),
          },
          {
            label: '调亮度',
            icon: <Sun {...icon} aria-hidden />,
            onSelect: () => openLevel('setBrightness'),
          },
        ]
      : []),
    ...(allowed('screenOn')
      ? [
          {
            label: '开屏',
            icon: <Monitor {...icon} aria-hidden />,
            onSelect: () => void send('screenOn'),
          },
          {
            label: '关屏',
            icon: <MonitorOff {...icon} aria-hidden />,
            onSelect: () => setPending({ kind: 'confirm', command: 'screenOff' }),
          },
          {
            label: '定时开关机',
            icon: <Timer {...icon} aria-hidden />,
            onSelect: () => setPending({ kind: 'schedule' }),
          },
        ]
      : []),
    ...(has(['device.unit.revoke']) || has(['device.unit.retire'])
      ? [{ type: 'separator' as const }]
      : []),
    ...(has(['device.unit.revoke'])
      ? [
          {
            label: '吊销凭据',
            danger: true,
            icon: <Ban {...icon} aria-hidden />,
            onSelect: () => setPending({ kind: 'revoke' }),
          },
        ]
      : []),
    ...(has(['device.unit.retire'])
      ? [
          {
            label: '退役设备',
            danger: true,
            icon: <Trash2 {...icon} aria-hidden />,
            onSelect: () => setPending({ kind: 'retire' }),
          },
        ]
      : []),
  ]
  function openLevel(command: 'setVolume' | 'setBrightness') {
    const t = device.telemetry
    setLevel((command === 'setVolume' ? t?.volume : t?.brightness) ?? 50)
    setPending({ kind: 'level', command })
  }

  const canReboot = allowed('reboot')
  const canShot = allowed('screenshot')
  if (!canReboot && !canShot && more.length === 0) return null
  const danger = pending?.kind === 'confirm' ? DANGER_COPY[pending.command] : undefined

  return (
    <div className="flex w-full items-center gap-2">
      {canReboot && (
        <Button
          variant="secondary"
          className="flex-1"
          leading={<RotateCw {...icon} aria-hidden />}
          onClick={() => setPending({ kind: 'confirm', command: 'reboot' })}
        >
          重启
        </Button>
      )}
      {canShot && (
        <Button
          variant="secondary"
          className="flex-1"
          loading={busy && pending === null}
          leading={<Camera {...icon} aria-hidden />}
          onClick={() => void send('screenshot', { maxWidth: 1280, uploadUrl: null })}
        >
          截屏
        </Button>
      )}
      {more.length > 0 && (
        <Menu
          aria-label="更多指令"
          align="end"
          side="top"
          items={more}
          trigger={
            <IconButton label="更多指令" variant="secondary">
              <Ellipsis {...icon} aria-hidden />
            </IconButton>
          }
        />
      )}

      <Dialog
        open={Boolean(danger)}
        onOpenChange={(o) => !o && setPending(null)}
        title={danger ? `${danger.title}「${device.name}」？` : ''}
        description={danger?.body}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPending(null)}>
              取消
            </Button>
            <Button
              variant="danger"
              loading={busy}
              leading={<Power {...icon} aria-hidden />}
              onClick={() => pending?.kind === 'confirm' && void send(pending.command)}
            >
              {danger?.action}
            </Button>
          </>
        }
      />

      <Dialog
        open={pending?.kind === 'level'}
        onOpenChange={(o) => !o && setPending(null)}
        title={pending?.kind === 'level' ? COMMAND_LABEL[pending.command] : ''}
        description="终端收到后立即生效，并在下一次心跳里回报"
        footer={
          <>
            <Button variant="ghost" onClick={() => setPending(null)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={() => pending?.kind === 'level' && void send(pending.command, { level })}
            >
              下发
            </Button>
          </>
        }
      >
        <div className="flex items-center gap-4 pb-1">
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={level}
            aria-label="数值"
            onChange={(e) => setLevel(Number(e.target.value))}
            className="h-2 flex-1 accent-(--zj-text-primary)"
          />
          <span className="w-12 text-right font-mono text-title tabular-nums">{level}</span>
        </div>
      </Dialog>

      <Dialog
        open={pending?.kind === 'schedule'}
        onOpenChange={(o) => !o && setPending(null)}
        title="定时开关机"
        description="按项目时区（北京时间）执行；终端离线时也按本地时钟照常开关"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() =>
                void send('setPowerSchedule', { timezone: 'Asia/Shanghai', rules: [] })
              }
            >
              取消定时
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={days.length === 0 || on === off}
              onClick={() =>
                void send('setPowerSchedule', {
                  timezone: 'Asia/Shanghai',
                  rules: [{ days: [...days].sort(), on, off }],
                })
              }
            >
              下发
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4 pb-1">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-small text-text-secondary">哪几天</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {['一', '二', '三', '四', '五', '六', '日'].map((d, i) => (
                <Checkbox
                  key={d}
                  label={`周${d}`}
                  checked={days.includes(i + 1)}
                  onCheckedChange={(v) =>
                    setDays((prev) => (v ? [...prev, i + 1] : prev.filter((x) => x !== i + 1)))
                  }
                />
              ))}
            </div>
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <Field label="开机">
              <Input
                type="time"
                value={on}
                onChange={(e) => setOn(e.target.value)}
                className="font-mono tabular-nums"
              />
            </Field>
            <Field label="关机">
              <Input
                type="time"
                value={off}
                onChange={(e) => setOff(e.target.value)}
                className="font-mono tabular-nums"
              />
            </Field>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={pending?.kind === 'revoke' || pending?.kind === 'retire'}
        onOpenChange={(o) => !o && setPending(null)}
        title={
          pending?.kind === 'revoke' ? `吊销「${device.name}」的凭据？` : `退役「${device.name}」？`
        }
        description={
          pending?.kind === 'revoke'
            ? '终端立即断开且无法重连；要恢复需在终端上重新激活'
            : '解绑设备位并吊销凭据；设备位回到待安装，位置和朝向保留，换新机后重新激活即可'
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setPending(null)}>
              取消
            </Button>
            <Button
              variant="danger"
              loading={busy}
              onClick={() =>
                (pending?.kind === 'revoke' || pending?.kind === 'retire') &&
                void dispose(pending.kind)
              }
            >
              {pending?.kind === 'revoke' ? '吊销' : '退役'}
            </Button>
          </>
        }
      >
        <Notice tone="warning">需要再验证一次身份</Notice>
      </Dialog>
      {stepUp.dialog}
    </div>
  )
}

/** 面板标题下的一句：项目 · 空间 */
export function rowSubtitle(projectName: string | undefined, space: Space | undefined): string {
  const s = space?.name.zh
  if (!s) return projectName ?? ''
  if (!projectName || projectName === s) return s
  return `${projectName} · ${s}`
}
