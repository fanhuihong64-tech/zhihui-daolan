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
  Badge,
  Checkbox,
  cx,
  Dialog,
  Field,
  Input,
  icon,
  Menu,
  Notice,
  useToast,
} from '@zhijing/ui'
import {
  Ban,
  Camera,
  Check,
  CircleCheck,
  CircleDashed,
  Copy,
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
  useDevices,
} from '../../api/queries.ts'
import { can, useSession } from '../../auth/session.tsx'
import { useStepUp } from '../../auth/step-up.tsx'
import { MediaThumb } from '../../media/media-thumb.tsx'
import { MediaViewer, type ViewerItem } from '../../media/media-viewer.tsx'
import { Button } from '../../objects/button.tsx'
import { ObjButton } from '../../objects/components.tsx'
import { ObjectTabs } from '../../objects/tabs.tsx'
import { appVersionLabel, formatMoment, splitContentVersion } from '../format.ts'
import { AssistCapability, capabilityDetail } from './assist-capability.tsx'
import {
  CONFIG_SYNC_LABEL,
  type ConfigSyncState,
  configCommandFacts,
  deleteDeviceCopy,
  deleteSlotBoundCopy,
  deleteSlotCopy,
  desiredConfigOf,
  deviceConfigState,
} from './field.ts'
import { deleteDevice, deleteSlot, PERM_DEVICE_DELETE } from './field-actions.ts'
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
  formatCode,
  formatMb,
  headingLabel,
  healthSummary,
  isFinalStatus,
  nextRotation,
  refreshResultText,
} from './fleet.ts'
import { ScreenshotDialog } from './screenshot.tsx'
import { GoLocateButton } from './slot-position.tsx'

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

/**
 * 重新激活本位置（第七件 8）：换机、重装系统后，新终端输入这个设备位的激活码，
 * 就接回本位置的内容与配置，旧设备自动退役。已有未用过的码只显示末 4 位
 * （明文只在生成时出现一次），忘了就重发——重发自动作废旧码。
 */
export function ReactivateSection({ slot, now }: { slot: DeviceSlot; now: Date }) {
  const has = useHasAll()
  const client = useQueryClient()
  const { toast } = useToast()
  const [issued, setIssued] = useState<IssuedActivationCode | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  if (!has(['device.slot.manage'])) return null
  const existing = slot.activationCode
  const usable = existing && !existing.usedAt && new Date(existing.expiresAt) >= now

  const run = async (key: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key)
    try {
      await fn()
      toast({ title: done, tone: 'success' })
      void client.invalidateQueries({ queryKey: ['deviceSlot'] })
    } catch (e) {
      const u = toUserFacingError(e)
      toast({ title: u.reason, description: u.action, tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }
  const reissue = () =>
    void (async () => {
      setBusy('reissue')
      try {
        const code = await api.deviceSlot.reissueCode({ id: slot.id })
        setIssued(code)
        setCopied(false)
        void client.invalidateQueries({ queryKey: ['deviceSlot'] })
      } catch (e) {
        const u = toUserFacingError(e)
        toast({ title: u.reason, description: u.action, tone: 'danger' })
      } finally {
        setBusy(null)
      }
    })()

  return (
    <section
      aria-label="重新激活本位置"
      className="flex flex-col gap-2 rounded-card border border-line-hairline bg-surface-page p-4"
    >
      <span className="text-small font-medium text-text-primary">重新激活本位置</span>
      <p className="text-small text-text-muted">
        在新终端上输入此码，即可接回本位置的内容与配置。换机、重装系统后用它恢复，旧设备在新终端激活成功后自动退役
      </p>
      {issued ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span
              data-testid="reactivate-code"
              className="font-mono text-title font-medium text-accent-primary tabular-nums"
            >
              {formatCode(issued.code)}
            </span>
            <Button
              size="sm"
              variant="secondary"
              leading={copied ? <Check {...icon} aria-hidden /> : <Copy {...icon} aria-hidden />}
              onClick={() => {
                void navigator.clipboard?.writeText(formatCode(issued.code))
                setCopied(true)
              }}
            >
              {copied ? '已复制' : '复制'}
            </Button>
          </div>
          <p className="text-small text-text-muted">
            有效期至{' '}
            <span className="font-mono tabular-nums">{formatMoment(issued.expiresAt, now)}</span>
            ；明文只显示这一次，关掉详情就只能重发
          </p>
        </div>
      ) : usable ? (
        <div className="flex flex-col gap-2">
          <p className="text-small text-text-secondary">
            已有一个未用过的激活码（末 4 位{' '}
            <span className="font-mono tabular-nums">{existing.hint}</span>），
            {formatMoment(existing.expiresAt, now)}
            前有效。明文只在生成时出现过一次，忘了就重发（旧码自动作废）
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" loading={busy === 'reissue'} onClick={reissue}>
              重发新码
            </Button>
            <Button
              size="sm"
              variant="ghost"
              loading={busy === 'void'}
              onClick={() =>
                void run('void', () => api.deviceSlot.voidCode({ id: slot.id }), '激活码已作废')
              }
            >
              作废这个码
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-small text-text-secondary">
            {existing ? '上一个激活码已过期或已用过。' : '这个设备位现在没有可用的激活码。'}
          </p>
          <Button
            size="sm"
            variant="secondary"
            className="self-start"
            loading={busy === 'reissue'}
            onClick={reissue}
          >
            生成激活码
          </Button>
        </div>
      )}
    </section>
  )
}

export function SlotDetail({
  slot,
  space,
  now,
  onRequestPosition,
  projectSpaceCount,
}: {
  slot: DeviceSlot
  space: Space | undefined
  now: Date
  /** R13：「调整位置」交给宿主在页面级打开弹窗（弹窗不挂在详情抽屉里，避免小屏两层弹层叠加） */
  onRequestPosition?: ((slot: DeviceSlot) => void) | undefined
  /** F5：「去标注/先建空间」口径要看项目里有没有空间，由宿主用已加载的空间列表给出 */
  projectSpaceCount: number
}) {
  const has = useHasAll()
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
            <span className="flex flex-col items-start gap-2">
              <Badge tone="danger">未标位置</Badge>
              <span className="text-text-muted">
                还没在底图上标位置，终端不知道自己在哪，「您在这里」不会显示
              </span>
              <span className="flex flex-wrap gap-2">
                <GoLocateButton slot={slot} projectSpaceCount={projectSpaceCount} />
                {has(['device.slot.manage']) && (
                  <Button size="sm" variant="ghost" onClick={() => onRequestPosition?.(slot)}>
                    调整位置
                  </Button>
                )}
              </span>
            </span>
          )}
        </Prop>
        <Prop label="屏幕朝向">{headingLabel(slot.heading)}</Prop>
        <Prop label="屏幕方向">{ORIENTATION_LABEL[slot.orientation]}</Prop>
        <Prop label="新建于" mono>
          {formatMoment(slot.createdAt, now)}
        </Prop>
      </dl>
      {slot.position && has(['device.slot.manage']) && (
        <div>
          <Button size="sm" variant="secondary" onClick={() => onRequestPosition?.(slot)}>
            调整位置
          </Button>
        </div>
      )}
      <ReactivateSection slot={slot} now={now} />
    </div>
  )
}

/** 删除设备位（按钮＋确认弹窗）：未绑定直接删；绑着在役设备走「退役并删除」一步完成。
 * 绑定时与服务端 R1 同口径：device.slot.manage 与 device.unit.retire 两项权限都有才
 * 显示，且确认后走二次验证。设备抽屉（在役设备行）与设备位操作区共用这一个入口。 */
export function DeleteSlotButton({
  slot,
  boundDeviceName,
  onDeleted,
}: {
  slot: DeviceSlot
  boundDeviceName?: string | null
  onDeleted?: () => void
}) {
  const has = useHasAll()
  const client = useQueryClient()
  const { toast } = useToast()
  const stepUpDelete = useStepUp('这项操作会让终端断开连接')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const bound = !!slot.currentDeviceId
  const manage = has(['device.slot.manage'])
  const canRetire = has(['device.unit.retire'])
  if (!manage || (bound && !canRetire)) return null
  const copy = bound
    ? deleteSlotBoundCopy(slot, boundDeviceName ?? '当前绑定的设备')
    : deleteSlotCopy(slot)
  return (
    <>
      <Button variant="dangerGhost" size="sm" onClick={() => setConfirmDelete(true)}>
        删除设备位
      </Button>
      <Dialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={copy.title}
        description={
          copy.lines ? (
            <span className="flex flex-col gap-2">
              {copy.lines.map((line) => (
                <span key={line}>{line}</span>
              ))}
            </span>
          ) : (
            copy.body
          )
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              取消
            </Button>
            <Button
              variant="danger"
              loading={busy}
              onClick={() => {
                setConfirmDelete(false)
                void (async () => {
                  setBusy(true)
                  try {
                    if (bound) {
                      // 绑着设备：退役是敏感动作，走二次验证；服务端同事务退役＋删位
                      await stepUpDelete.run(() => deleteSlot(slot.id, { retireBoundDevice: true }))
                      toast({ title: '设备已退役，设备位已删除', tone: 'success' })
                    } else {
                      await deleteSlot(slot.id)
                      toast({ title: '设备位已删除', tone: 'success' })
                    }
                    void client.invalidateQueries({ queryKey: ['deviceSlot'] })
                    void client.invalidateQueries({ queryKey: ['device'] })
                    onDeleted?.()
                  } catch (e) {
                    if (e instanceof Error && e.message === '已取消二次验证') return
                    const u = toUserFacingError(e)
                    toast({ title: u.reason, description: u.action, tone: 'danger' })
                  } finally {
                    setBusy(false)
                  }
                })()
              }}
            >
              {copy.action}
            </Button>
          </>
        }
      />
      {stepUpDelete.dialog}
    </>
  )
}

export function SlotActions({
  slot,
  onIssued,
  onClaim,
  onDeleted,
}: {
  slot: DeviceSlot
  onIssued: (codes: IssuedActivationCode[]) => void
  onClaim: () => void
  onDeleted?: () => void
}) {
  const has = useHasAll()
  const client = useQueryClient()
  const { toast } = useToast()
  const stepUp = useStepUp('停用设备位会作废激活码')
  const [confirmRetire, setConfirmRetire] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const manage = has(['device.slot.manage'])
  const activate = has(['device.unit.activate'])
  // 绑着设备时删除走「退役并删除」一步完成（B2-1）：先查出绑定设备名，弹窗里写清后果
  const boundDevices = useDevices(slot.currentDeviceId ? slot.projectId : undefined)
  const boundDevice = slot.currentDeviceId
    ? boundDevices.data?.find((d) => d.id === slot.currentDeviceId)
    : undefined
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
          <DeleteSlotButton
            slot={slot}
            boundDeviceName={boundDevice?.name ?? null}
            onDeleted={onDeleted}
          />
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

/** 终端回传的内联截屏（data:)；没有时返回 null */
export function commandImage(c: DeviceCommand): string | null {
  return c.kind === 'screenshot' &&
    typeof c.result?.image === 'string' &&
    c.result.image.startsWith('data:image/')
    ? c.result.image
    : null
}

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
  onViewImage,
}: {
  c: DeviceCommand
  now: Date
  onCancel?: () => void
  onView?: () => void
  onViewImage?: () => void
}) {
  const image = commandImage(c)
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
        <MediaThumb
          src={image}
          ratio="auto"
          alt={`截屏（${formatMoment(at, now)}）`}
          label="截屏"
          surface="none"
          transparent={false}
          className="max-w-full self-start rounded-control bg-surface-page"
          style={{ maxHeight: 'min(60vh, 520px)' }}
          onClick={onViewImage}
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
  const [viewShot, setViewShot] = useState<number | null>(null)
  if (!readable) return <p className="text-small text-text-muted">当前角色看不到指令记录</p>
  if (commands.error)
    return (
      <div className="flex flex-col items-start gap-2">
        <Notice tone="danger">指令记录没读出来，检查网络后重试</Notice>
        <Button size="sm" variant="secondary" onClick={() => void commands.refetch()}>
          重试
        </Button>
      </div>
    )
  const items = commands.data ?? []
  if (commands.isPending) return <p className="text-small text-text-muted">读取中</p>
  if (items.length === 0)
    return (
      <p className="text-small text-text-muted">
        还没有下发过指令。下方按钮可重启、截屏、调音量亮度
      </p>
    )
  const shotItems: ViewerItem[] = items.flatMap((c) => {
    const img = commandImage(c)
    if (!img) return []
    return [
      {
        id: c.id,
        title: `截屏（${formatMoment(c.completedAt ?? c.createdAt, now)}）`,
        kind: 'image' as const,
        src: img,
        thumb: img,
        width: null,
        height: null,
        note: device.name,
      },
    ]
  })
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
            onViewImage={() => setViewShot(shotItems.findIndex((x) => x.id === c.id))}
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
      <MediaViewer
        open={viewShot !== null}
        items={shotItems}
        index={viewShot ?? 0}
        onIndexChange={setViewShot}
        onClose={() => setViewShot(null)}
        label="截屏"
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
        <ObjectTabs
          label="指标"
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
  failed: 'text-status-danger',
  unknown: 'text-text-secondary',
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
  // S4 返工二：已退役的机器不会再自动轮换凭据，不显示「X月X日 自动轮换」
  const next =
    device.lifecycle === 'active'
      ? nextRotation(rotatedAt ?? device.activatedAt, DEVICE_CREDENTIAL_ROTATE_DAYS)
      : null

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
          <span
            className={cx(
              'text-small',
              state ? STATE_TONE[state] : content.error ? 'text-status-danger' : 'text-text-muted',
            )}
          >
            {state ? CONTENT_STATE_LABEL[state] : content.error ? '读取失败' : '读取中'}
          </span>
          {content.error && (
            <Button
              size="sm"
              variant="ghost"
              className="self-start"
              onClick={() => void content.refetch()}
            >
              重试
            </Button>
          )}
          {status && (
            <span className="truncate font-mono text-caption text-text-muted tabular-nums">
              当前{' '}
              {status.currentSeq ? `v${status.currentSeq}` : status.current?.trim() || '未上报'}
              {status.desired && ` · 应为 v${status.desired.releaseSeq}`}
            </span>
          )}
          {state === 'failed' && status?.desired && (
            <span className="text-caption text-status-danger" data-testid="content-failure-reason">
              {status.desired.targetErrorMessage ??
                status.desired.targetErrorCode ??
                '自动重发已用尽，请重新下发'}
            </span>
          )}
          {running('refreshContent')}
        </div>
        {canSend &&
          (state === 'failed' ? (
            <Button
              size="sm"
              variant="primary"
              loading={busy === 'refreshContent'}
              leading={<RefreshCw {...icon} aria-hidden />}
              onClick={() => void send('refreshContent')}
            >
              重新下发
            </Button>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              loading={busy === 'refreshContent'}
              leading={<RefreshCw {...icon} aria-hidden />}
              onClick={() => void send('refreshContent')}
            >
              刷新内容
            </Button>
          ))}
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

const CONFIG_TONE: Record<ConfigSyncState, 'success' | 'info' | 'danger' | 'warning'> = {
  synced: 'success',
  syncing: 'info',
  failed: 'danger',
  pending_online: 'warning',
}

/**
 * 配置同步（第七件 11）：期望配置（后台设定，0029 起挂在设备位、设备读口径带出）与
 * 终端实际值并列，状态徽标已生效 / 同步中 / 失败；失败可一键按期望值重下。
 * 服务端没给期望、且没有配置指令在路上或失败时不渲染（未纳管设备保持现状）。
 */
export function ConfigSync({ device }: { device: Device }) {
  const has = useHasAll()
  const client = useQueryClient()
  const { toast } = useToast()
  const commands = useDeviceCommands(device.id, has(['device.command.read']))
  const [busy, setBusy] = useState(false)
  const desired = desiredConfigOf(device)
  const facts = configCommandFacts(commands.data ?? [])
  const state = deviceConfigState(device, facts)
  const t = device.telemetry
  if (!desired && !facts.inflight && !facts.failed) return null

  const rows = [
    {
      key: 'volume' as const,
      label: '音量',
      kind: 'setVolume' as const,
      want: desired?.volume ?? null,
      actual: t?.volume ?? null,
    },
    {
      key: 'brightness' as const,
      label: '亮度',
      kind: 'setBrightness' as const,
      want: desired?.brightness ?? null,
      actual: t?.brightness ?? null,
    },
  ].filter((r) => r.want !== null || r.actual !== null)
  const mismatched = rows.filter((r) => r.want !== null && r.actual !== r.want)
  const canRetry =
    state === 'failed' &&
    mismatched.length > 0 &&
    device.lifecycle === 'active' &&
    has(['device.command.create'])

  const retry = async () => {
    setBusy(true)
    try {
      for (const r of mismatched) {
        await api.deviceCommand.create(
          { deviceId: device.id, kind: r.kind, params: { level: r.want as number } },
          { context: { idempotencyKey: crypto.randomUUID() } },
        )
      }
      toast({ title: '已按期望值重新下发', tone: 'success' })
      void client.invalidateQueries({ queryKey: keys.commands(device.id) })
    } catch (e) {
      const u = toUserFacingError(e)
      toast({ title: u.reason, description: u.action, tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      aria-label="配置同步"
      className="flex flex-col gap-3 rounded-card border border-line-hairline bg-surface-page p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-small font-medium text-text-primary">终端配置</span>
        {state && <Badge tone={CONFIG_TONE[state]}>{CONFIG_SYNC_LABEL[state]}</Badge>}
      </div>
      <dl className="flex flex-col gap-1">
        {rows.map((r) => (
          <div key={r.key} className="flex items-baseline justify-between gap-3 text-small">
            <dt className="text-text-muted">{r.label}</dt>
            <dd className="font-mono tabular-nums">
              {r.want !== null ? (
                <>
                  期望 <span className="text-text-primary">{r.want}</span>
                  {' · '}实际{' '}
                  <span
                    className={r.actual !== r.want ? 'text-status-danger' : 'text-text-primary'}
                  >
                    {r.actual ?? '未上报'}
                  </span>
                </>
              ) : (
                <span className="text-text-primary">实际 {r.actual ?? '未上报'}</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {facts.inflight && <p className="text-caption text-text-muted">指令已下发，等终端回执</p>}
      {state === 'pending_online' && (
        <p className="text-caption text-text-muted">
          设备离线，指令已过期作废；上线后自动按期望值重新下发
        </p>
      )}
      {state === 'failed' && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-caption text-text-muted">上次下发没成功，终端可能离线或拒绝执行</p>
          {canRetry && (
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void retry()}>
              重试
            </Button>
          )}
        </div>
      )}
    </section>
  )
}

function Overview({
  device,
  space,
  now,
  typeName,
  slot,
  onRequestPosition,
  projectSpaceCount,
}: {
  device: Device
  space: Space | undefined
  now: Date
  typeName?: string | undefined
  /** 绑定的设备位（位置、重新激活都挂在设备位上） */
  slot?: DeviceSlot | null | undefined
  /** R13：同 SlotDetail，「调整位置」由宿主在页面级打开 */
  onRequestPosition?: ((slot: DeviceSlot) => void) | undefined
  /** F5：同 SlotDetail，项目空间数（「去标注/先建空间」口径） */
  projectSpaceCount: number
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

      <ConfigSync device={device} />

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
        <Prop label="位置">
          {slot ? (
            slot.position ? (
              <span className="font-mono tabular-nums">
                底图 {Math.round(slot.position.pixel.x)}, {Math.round(slot.position.pixel.y)}
              </span>
            ) : device.lifecycle !== 'active' ? (
              // S4 返工二：已退役的机器不再标注位置，只留事实
              <span className="text-text-muted">未标位置</span>
            ) : (
              <span className="flex flex-col items-start gap-2">
                <Badge tone="danger">未标位置</Badge>
                <span className="text-text-muted">终端不知道自己在哪，「您在这里」不会显示</span>
                <span className="flex flex-wrap gap-2">
                  <GoLocateButton slot={slot} projectSpaceCount={projectSpaceCount} />
                  <Button size="sm" variant="ghost" onClick={() => onRequestPosition?.(slot)}>
                    调整位置
                  </Button>
                </span>
              </span>
            )
          ) : device.position ? (
            <span className="font-mono tabular-nums">
              底图 {Math.round(device.position.pixel.x)}, {Math.round(device.position.pixel.y)}
            </span>
          ) : (
            '未标位置'
          )}
        </Prop>
        <Prop label="型号">{device.model ?? '—'}</Prop>
        <Prop label="序列号" mono>
          {device.serialNumber ?? '—'}
        </Prop>
        {/* 终端实际装的版本（心跳上报），与下方「应为」的期望版本分开看；显示走 ZJ 口径（B2-2） */}
        <Prop label="实际 App 版本" mono>
          {appVersionLabel(device.softwareVersion ?? t?.appVersion) ?? '未上报'}
        </Prop>
        <Prop label="实际内容版本" mono>
          {contentVersionText(device.contentVersion ?? t?.contentVersion)}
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

      {slot && <ReactivateSection slot={slot} now={now} />}
    </div>
  )
}

export function DeviceDetail({
  device,
  space,
  now,
  typeName,
  slot,
  onDeleted,
  onRequestPosition,
  projectSpaceCount,
}: {
  device: Device
  space: Space | undefined
  now: Date
  /** 设备位的设备类型名 */
  typeName?: string | undefined
  /** 绑定的设备位（位置与重新激活的入口） */
  slot?: DeviceSlot | null | undefined
  /** 删除设备成功后回调（关详情面板等） */
  onDeleted?: () => void
  /** R13：「调整位置」由宿主在页面级打开（透传给 Overview） */
  onRequestPosition?: ((slot: DeviceSlot) => void) | undefined
  /** F5：项目空间数，透传给 Overview 的「去标注」口径 */
  projectSpaceCount: number
}) {
  const [tab, setTab] = useState('overview')
  return (
    <div className="flex flex-col gap-4">
      <Link
        to="/devices/$deviceId"
        params={{ deviceId: device.id }}
        search={((prev: Record<string, unknown>) => ({ p: prev.p })) as never}
        className={cx('zj-obj-btn', 'self-start')}
        data-variant="secondary"
        data-size="sm"
      >
        <PanelTopOpen {...icon} aria-hidden />
        查看完整配置
      </Link>
      <ObjectTabs
        label="设备详情"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: 'overview', label: '概况' },
          { value: 'commands', label: '指令' },
          { value: 'heartbeats', label: '心跳' },
        ]}
      />
      {tab === 'overview' && (
        <Overview
          device={device}
          space={space}
          now={now}
          typeName={typeName}
          slot={slot}
          onRequestPosition={onRequestPosition}
          projectSpaceCount={projectSpaceCount}
        />
      )}
      {tab === 'commands' && <Commands device={device} now={now} />}
      {tab === 'heartbeats' && <Heartbeats device={device} now={now} />}
      <DeviceDangerZone device={device} onDeleted={onDeleted} />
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

export function DeviceActions({
  device,
  onSent,
}: {
  device: Device
  onSent?: () => void
  /** 兼容旧调用点：删除已移至详情底部危险区（DeviceDangerZone），这里不再处理 */
  onDeleted?: () => void
}) {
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
            <ObjButton variant="secondary" ariaLabel="更多指令">
              <Ellipsis {...icon} aria-hidden />
            </ObjButton>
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

/**
 * 危险区（R12）：删除设备不再藏在「更多指令」菜单里，单独放在详情底部：
 * 红色边框区 + 后果说明 + 独立按钮，点后仍走二次确认与二次验证。
 * 服务端先吊销在线设备再删记录、写审计；删完设备位回到待安装（第七件 7）。
 */
export function DeviceDangerZone({
  device,
  onDeleted,
}: {
  device: Device
  onDeleted?: () => void
}) {
  const has = useHasAll()
  const client = useQueryClient()
  const { toast } = useToast()
  const stepUp = useStepUp('这项操作会让终端断开连接')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!has([PERM_DEVICE_DELETE])) return null
  // 已退役设备同样要能删（B2-1）：此前危险区只对在役设备渲染，退役机在界面上无处可删
  const retired = device.lifecycle !== 'active'

  const removeDevice = async () => {
    setBusy(true)
    try {
      await stepUp.run(() => deleteDevice(device.id))
      toast({ title: `已删除设备「${device.name}」`, tone: 'success' })
      setConfirming(false)
      void client.invalidateQueries({ queryKey: ['device'] })
      void client.invalidateQueries({ queryKey: ['deviceSlot'] })
      onDeleted?.()
    } catch (e) {
      if (e instanceof Error && e.message === '已取消二次验证') return
      const u = toUserFacingError(e)
      toast({ title: u.reason, description: u.action, tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }
  const copy = deleteDeviceCopy(retired ? { ...device, slotId: null } : device)

  return (
    <section
      aria-label="危险区"
      className="flex flex-col gap-3 rounded-card border border-status-danger bg-status-danger-subtle p-4"
    >
      <span className="text-small font-medium text-status-danger">危险区</span>
      {retired ? (
        <p className="text-small text-text-secondary">
          这台设备已退役。删除它的记录不可恢复；它的心跳、指令、求助与用量记录会一并清除。
        </p>
      ) : (
        <p className="text-small text-text-secondary">
          删除这台设备的记录{device.status === 'online' ? '，会先吊销凭据、立即断开连接' : ''}
          ，不可恢复；它绑定的设备位会回到待安装，位置与配置保留，换新终端重新激活即可。
        </p>
      )}
      <div>
        <Button
          variant="danger"
          leading={<Trash2 {...icon} aria-hidden />}
          onClick={() => setConfirming(true)}
        >
          删除设备
        </Button>
      </div>
      <Dialog
        open={confirming}
        onOpenChange={(o) => !o && setConfirming(false)}
        title={copy.title}
        description={copy.body}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              取消
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void removeDevice()}>
              {copy.action}
            </Button>
          </>
        }
      >
        <Notice tone="warning">需要再验证一次身份</Notice>
      </Dialog>
      {stepUp.dialog}
    </section>
  )
}

/** 面板标题下的一句：项目 · 空间 */
export function rowSubtitle(projectName: string | undefined, space: Space | undefined): string {
  const s = space?.name.zh
  if (!s) return projectName ?? ''
  if (!projectName || projectName === s) return s
  return `${projectName} · ${s}`
}

/** 「v3 608a2806ea2e」→「v3 · 608a2806ea2e」；没报为「未上报」 */
function contentVersionText(v: string | null | undefined): string {
  const c = splitContentVersion(v)
  if (!c) return '未上报'
  return c.hash ? `${c.label} · ${c.hash}` : c.label
}
