import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import {
  CUSTOMIZE_FIELD_KEYS,
  CUSTOMIZE_FIELDS,
  CUSTOMIZE_GROUPS,
  type CustomizeOverview,
  type CustomizeScopeKind,
  customizeLayers,
  type Device,
  type DeviceSlot,
  PLATFORM_CUSTOMIZATION,
  resolveCustomization,
  type Space,
  type TerminalCustomization,
} from '@zhijing/contract'
import { Badge, Button, cx, EmptyState, focusRing, icon, Status, usePresets } from '@zhijing/ui'
import { ArrowLeft, CircleDashed, Cpu, Navigation2 } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useState } from 'react'
import { api, thumbUrl } from '../../api/client.ts'
import {
  useDeviceHardware,
  useDeviceHeartbeats,
  useDeviceSlots,
  useSpaces,
} from '../../api/queries.ts'
import { can, useSession } from '../../auth/session.tsx'
import { LAYER_LABEL, sourceText, valueText } from '../customize/model.ts'
import { appVersionLabel, formatMoment, splitContentVersion, statusLabel } from '../format.ts'
import { screenText } from '../platform/shared.tsx'
import { LoadError, RowsSkeleton } from '../states.tsx'
import { Thumb } from '../thumb.tsx'
import {
  Commands,
  ConfigSync,
  DeviceActions,
  DeviceDangerZone,
  Heartbeats,
  Upkeep,
} from './detail.tsx'
import { formatMb, headingLabel, healthSummary } from './fleet.ts'
import { GoLocateButton, SlotPositionDialog } from './slot-position.tsx'

const ORIENTATION_LABEL = { landscape: '横屏', portrait: '竖屏', auto: '跟随终端' } as const

const keepP = ((prev: Record<string, unknown>) => ({ p: prev.p })) as never

/**
 * 设备状态（S4 返工二）：已退役一律中性灰＋虚线圈，与设备列表 RowStatus 同口径——
 * 此前直接按 status 渲染，刚退役还在在线窗口内的机器会顶着绿勾显示「已退役」。
 */
function DeviceStatus({
  device,
  now,
  size = 'small',
  className,
}: {
  device: Device
  now: Date
  /** 字号档（T3 返工三）：透传给 Status；退役分支同样按档走，不再各自写死 */
  size?: 'small' | 'body'
  className?: string
}) {
  if (device.lifecycle !== 'active')
    return (
      <span
        data-status="retired"
        className={cx(
          'inline-flex items-center gap-1 whitespace-nowrap text-text-muted',
          size === 'body' ? 'text-body' : 'text-small',
          className,
        )}
      >
        <CircleDashed {...icon} aria-hidden />
        已退役
      </span>
    )
  return (
    <Status
      kind={device.status === 'online' ? 'online' : 'offline'}
      label={statusLabel(device, now)}
      size={size}
      className={className}
    />
  )
}

/** 一块：标题写清是什么，副标题一句话 */
function Block({
  id,
  title,
  hint,
  action,
  children,
  className,
}: {
  id: string
  title: string
  hint?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      id={id}
      aria-label={title}
      className={cx(
        'flex min-w-0 scroll-mt-4 flex-col rounded-card border border-line-hairline bg-surface-card',
        className,
      )}
    >
      <header className="flex min-h-(--zj-layout-topbar) items-center justify-between gap-3 px-4 pt-2 tablet:px-6">
        <div className="flex min-w-0 flex-col">
          <h2 className="text-body-large font-medium text-text-primary">{title}</h2>
          {hint && <p className="text-small text-pretty text-text-muted">{hint}</p>}
        </div>
        {action}
      </header>
      <div className="min-w-0 px-4 pb-4 tablet:px-6 tablet:pb-6">{children}</div>
    </section>
  )
}

/** 名称 — 值：PC/平板两列网格，手机单列；值可等宽 */
function Facts({ children }: { children: ReactNode }) {
  return (
    // 按所在卡片的宽度分栏（不是按屏宽）：PC 右侧窄栏里也是一列，不会挤成竖排字
    <div className="@container">
      <dl className="grid grid-cols-1 border-t border-line-hairline @lg:grid-cols-2 [&>*]:border-b [&>*]:border-line-hairline @lg:[&>*:nth-child(odd)]:pr-6">
        {children}
      </dl>
    </div>
  )
}

function Fact({
  label,
  children,
  mono = false,
  wide = false,
}: {
  label: string
  children: ReactNode
  mono?: boolean
  wide?: boolean
}) {
  return (
    <div className={cx('flex min-w-0 items-baseline gap-3 py-3', wide && '@lg:col-span-2')}>
      <dt className="w-24 shrink-0 text-small text-text-muted">{label}</dt>
      <dd
        className={cx(
          'min-w-0 flex-1 text-body text-text-primary',
          mono && 'font-mono break-all tabular-nums',
        )}
      >
        {children}
      </dd>
    </div>
  )
}

const missing = <span className="text-text-muted">未上报</span>

// ── 位置小地图：底图缩略 + 「您在这里」+ 朝向箭头 ──

function MiniMap({ slot, space }: { slot: DeviceSlot; space: Space | undefined }) {
  const basemap = space?.basemap
  if (!basemap || !slot.position)
    return (
      <p className="rounded-control border border-line-hairline bg-surface-page p-4 text-small text-text-muted">
        {basemap ? '还没在底图上点选位置' : '这个空间还没有底图'}
      </p>
    )
  const { width, height } = basemap
  const { x, y } = slot.position.pixel
  return (
    <div
      role="img"
      aria-label={`终端在底图上的位置：${x}, ${y}，${headingLabel(slot.heading)}`}
      className="overflow-hidden rounded-control border border-line-hairline"
    >
      <Thumb
        src={thumbUrl(basemap.assetId, 960)}
        width={width}
        height={height}
        fit="contain"
        label="底图缩略图"
        imgClassName="saturate-50"
      >
        <span
          className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
          style={{ left: `${(x / width) * 100}%`, top: `${(y / height) * 100}%` }}
        >
          <span className="flex size-8 items-center justify-center rounded-round bg-map-you-are-here text-accent-on-fill shadow-sm ring-2 ring-surface-card">
            {slot.heading === null ? (
              <span className="size-2 rounded-round bg-surface-card" />
            ) : (
              <Navigation2
                {...icon}
                aria-hidden
                className="fill-current"
                style={{ transform: `rotate(${slot.heading}deg)` }}
              />
            )}
          </span>
          <span className="mt-1 rounded-tag bg-surface-card px-2 py-1 text-caption whitespace-nowrap text-accent-primary shadow-sm">
            您在这里
          </span>
        </span>
      </Thumb>
    </div>
  )
}

// ── 生效的定制：每项的值与它来自哪一层 ──

function EffectiveCustomization({ device, projectId }: { device: Device; projectId: string }) {
  const session = useSession()
  const allowed =
    session.features.includes('release') &&
    (can(session, 'release.version.read') || can(session, 'release.customize.edit'))
  const overview = useQuery({
    // 与终端定制页同一个缓存键
    queryKey: ['customize', 'overview', projectId] as const,
    queryFn: () => api.customize.overview({ projectId }),
    enabled: allowed,
  })
  if (!allowed) return <p className="text-small text-text-muted">当前套餐或角色看不到终端定制</p>
  if (overview.error)
    return <LoadError error={overview.error} onRetry={() => void overview.refetch()} />
  const o = overview.data
  if (!o) return <RowsSkeleton rows={3} />
  const resolved = resolveCustomization(layersFor(o, device.id), {
    ...PLATFORM_CUSTOMIZATION,
    ...o.platform,
  } as TerminalCustomization)
  const names = {
    templates: new Map(o.templates.map((t) => [t.id, t.name])),
    groups: new Map(o.groups.map((g) => [g.id, g.name])),
    devices: new Map(o.devices.map((d) => [d.id, d.name])),
    deviceTypes: new Map(o.deviceTypes.map((t) => [t.id, t.name])),
    slots: new Map(o.slots.map((x) => [x.id, x.name])),
  }
  const own = CUSTOMIZE_FIELD_KEYS.filter((k) => resolved.sources[k].layer !== 'platform')
  const chain = [...new Set(CUSTOMIZE_FIELD_KEYS.map((k) => resolved.sources[k].layer))].sort(
    (a, b) => ORDER.indexOf(a) - ORDER.indexOf(b),
  )
  return (
    <div className="flex flex-col gap-4">
      <p className="flex flex-wrap items-center gap-2 text-small text-text-secondary">
        <span>生效层级</span>
        {chain.map((l, i) => (
          <span key={l} className="flex items-center gap-2">
            {i > 0 && <span className="text-text-muted">→</span>}
            <Badge tone={l === 'device' || l === 'slot' ? 'accent' : 'neutral'}>
              {LAYER_LABEL[l]}
            </Badge>
          </span>
        ))}
      </p>
      <p className="text-small text-text-muted">
        {own.length
          ? `${own.length} 项改过默认值，其余用平台默认。下表是已发布、终端上正在用的值`
          : '全部用平台默认值，没有改过'}
      </p>
      <div className="flex flex-col gap-4">
        {CUSTOMIZE_GROUPS.map((g) => {
          const fields = CUSTOMIZE_FIELD_KEYS.filter((k) => CUSTOMIZE_FIELDS[k].group === g.id)
          return (
            <div key={g.id} className="flex flex-col">
              <h3 className="pb-1 text-small font-medium text-text-secondary">{g.label}</h3>
              <dl className="flex flex-col border-t border-line-hairline">
                {fields.map((k) => {
                  const src = resolved.sources[k]
                  return (
                    <div
                      key={k}
                      className="grid grid-cols-1 gap-1 border-b border-line-hairline py-2 tablet:grid-cols-5 tablet:items-baseline tablet:gap-3"
                    >
                      <dt className="text-small text-text-muted tablet:col-span-1">
                        {CUSTOMIZE_FIELDS[k].label}
                      </dt>
                      <dd className="min-w-0 text-body break-words text-text-primary tablet:col-span-3">
                        {valueText(k, resolved.values[k])}
                      </dd>
                      <dd
                        className={cx(
                          'text-small tablet:text-right',
                          src.layer === 'platform' ? 'text-text-muted' : 'text-text-secondary',
                        )}
                      >
                        {sourceText(src, names)}
                      </dd>
                    </div>
                  )
                })}
              </dl>
            </div>
          )
        })}
      </div>
    </div>
  )
}

const ORDER = ['platform', 'template', 'project', 'device_type', 'group', 'device', 'slot'] as const

/** 这台设备正在用的定制：模板 → 项目 → 设备类型 → 设备组 → 单台（按设备）→ 单台（设备位），只取已发布的 */
function layersFor(o: CustomizeOverview, deviceId: string) {
  const scheme = (kind: CustomizeScopeKind, ref: string | null) =>
    o.schemes.find((s) => s.scopeKind === kind && (s.scopeId ?? null) === ref)
  const project = scheme('project', null)
  const slot = o.slots.find((x) => x.deviceId === deviceId)
  const typeId = slot?.deviceTypeId ?? null
  return customizeLayers({
    templateId: project?.publishedTemplateId ?? null,
    project: project?.published ?? null,
    deviceType: typeId
      ? { id: typeId, patch: scheme('device_type', typeId)?.published ?? null }
      : null,
    groups: o.groups
      .filter((g) => g.deviceIds.includes(deviceId))
      .map((g) => ({ id: g.id, patch: scheme('group', g.id)?.published ?? null })),
    device: { id: deviceId, patch: scheme('device', deviceId)?.published ?? null },
    slot: slot ? { id: slot.id, patch: scheme('slot', slot.id)?.published ?? null } : null,
  })
}

// ── 健康 ──

function Health({ device, now }: { device: Device; now: Date }) {
  const beats = useDeviceHeartbeats(device.id)
  const t = device.telemetry
  const h = healthSummary(device)
  const upSince = t ? new Date(now.getTime() - t.uptimeSeconds * 1000) : null
  const storageUsed =
    t?.storageTotalMb && t.storageFreeMb !== null
      ? Math.round(((t.storageTotalMb - t.storageFreeMb) / t.storageTotalMb) * 100)
      : null
  const lastBeat = beats.data?.reduce<string | null>(
    (m, b) => (m === null || b.receivedAt > m ? b.receivedAt : m),
    null,
  )
  return (
    <div className="flex flex-col gap-4">
      <p
        className={cx(
          'text-body',
          h.tone === 'ok'
            ? 'text-status-success'
            : h.tone === 'critical'
              ? 'text-status-danger'
              : h.tone === 'warning'
                ? 'text-status-warning'
                : 'text-text-muted',
        )}
      >
        {h.text}
      </p>
      {device.healthIssues.length > 0 && (
        <ul className="flex flex-col gap-2">
          {device.healthIssues.map((i) => (
            <li
              key={i.code}
              className={cx(
                'text-small',
                i.level === 'critical' ? 'text-status-danger' : 'text-text-primary',
              )}
            >
              {i.message}
            </li>
          ))}
        </ul>
      )}
      <Facts>
        <Fact label="状态">
          <DeviceStatus device={device} now={now} />
        </Fact>
        <Fact label="上次心跳" mono>
          {(lastBeat ?? device.lastSeenAt)
            ? formatMoment((lastBeat ?? device.lastSeenAt) as string, now)
            : '从未'}
        </Fact>
        <Fact label="在线时长" mono>
          {t && upSince
            ? `${Math.floor(t.uptimeSeconds / 3600)} 小时 ${Math.floor((t.uptimeSeconds % 3600) / 60)} 分`
            : '—'}
        </Fact>
        <Fact label="存储" mono>
          {t?.storageFreeMb != null
            ? `剩 ${formatMb(t.storageFreeMb)} / ${formatMb(t.storageTotalMb)}${storageUsed !== null ? ` · 已用 ${storageUsed}%` : ''}`
            : '—'}
        </Fact>
        <Fact label="温度" mono>
          {t?.temperatureC != null ? `${t.temperatureC.toFixed(1)} ℃` : '终端没报'}
        </Fact>
        <Fact label="CPU / 内存" mono>
          {t
            ? `${t.cpuPercent != null ? `${Math.round(t.cpuPercent)}%` : '—'} / ${t.memoryFreeMb != null ? `剩 ${formatMb(t.memoryFreeMb)}` : '—'}`
            : '—'}
        </Fact>
        <Fact label="屏幕" mono>
          {t
            ? `${t.screenOn === false ? '已关屏' : '亮屏'} · 音量 ${t.volume ?? '—'} · 亮度 ${t.brightness ?? '—'}`
            : '—'}
        </Fact>
        <Fact label="网络">
          {t
            ? `${{ ethernet: '有线', wifi: 'Wi-Fi', cellular: '移动网络', unknown: '未知' }[t.network.type]}${t.network.signal !== null ? ` · 信号 ${t.network.signal}` : ''}`
            : '—'}
        </Fact>
      </Facts>
    </div>
  )
}

// ── 硬件 ──

function Hardware({ device }: { device: Device }) {
  const hw = useDeviceHardware(device.id)
  const h = hw.data?.hardware
  return (
    <Facts>
      <Fact label="厂商">{h?.manufacturer ?? missing}</Fact>
      <Fact label="型号">{device.model ?? h?.model ?? missing}</Fact>
      <Fact label="序列号" mono>
        {device.serialNumber ?? h?.serialNumber ?? missing}
      </Fact>
      <Fact label="MAC" mono>
        {device.macAddress ?? h?.macAddress ?? missing}
      </Fact>
      <Fact label="系统">{device.os ?? h?.osVersion ?? missing}</Fact>
      <Fact label="实际 App 版本" mono>
        {appVersionLabel(device.softwareVersion ?? device.telemetry?.appVersion ?? h?.appVersion) ??
          missing}
      </Fact>
      <Fact label="实际内容版本" mono>
        {splitContentVersion(device.contentVersion ?? device.telemetry?.contentVersion)?.label ??
          missing}
      </Fact>
      <Fact label="屏幕" mono>
        {h?.screen
          ? `${screenText(h.screen)}${h.screen.densityDpi ? ` · ${h.screen.densityDpi} dpi` : ''}`
          : missing}
      </Fact>
      <Fact label="IP" mono>
        {device.ipAddress ?? device.telemetry?.network.ip ?? missing}
      </Fact>
      <Fact label="资产编号" mono>
        {device.assetTag ?? <span className="text-text-muted">没填</span>}
      </Fact>
      <Fact label="激活于" mono>
        {device.activatedAt ? formatMoment(device.activatedAt) : '—'}
      </Fact>
    </Facts>
  )
}

// ── 设备位配置 ──

function SlotConfig({
  slot,
  space,
  spaces,
  deviceRetired = false,
}: {
  slot: DeviceSlot | undefined
  space: Space | undefined
  spaces: readonly Space[]
  /** S4 返工：退役设备的页面不再给「调整位置 / 去标注」（位置属于设备位，退役机不该再动） */
  deviceRetired?: boolean
}) {
  const session = useSession()
  const [positionOpen, setPositionOpen] = useState(false)
  if (!slot)
    return (
      <p className="text-small text-text-muted">
        这台终端没有绑定设备位（早期登记的设备）。在设备页给它建一个设备位后，类型、规格、位置等配置会显示在这里
      </p>
    )
  const canManage = can(session, 'device.slot.manage')
  return (
    <div className="grid grid-cols-1 gap-4 desktop:grid-cols-2 desktop:gap-6">
      <Facts>
        <Fact label="设备位" wide>
          {slot.name}
        </Fact>
        <Fact label="类型" wide>
          {slot.deviceType.name}
        </Fact>
        <Fact label="规格" wide>
          {slot.screen ? screenText(slot.screen) : <span className="text-text-muted">没填</span>}
        </Fact>
        <Fact label="横竖屏" wide>
          {ORIENTATION_LABEL[slot.orientation]}
        </Fact>
        <Fact label="朝向" wide>
          {headingLabel(slot.heading)}
        </Fact>
        <Fact label="所属空间" wide>
          {space?.name.zh ?? <span className="text-text-muted">暂未指定</span>}
        </Fact>
        <Fact label="标签" wide>
          {slot.tags.length ? (
            <span className="flex flex-wrap gap-1">
              {slot.tags.map((t) => (
                <Badge key={t}>{t}</Badge>
              ))}
            </span>
          ) : (
            <span className="text-text-muted">没有</span>
          )}
        </Fact>
      </Facts>
      <div className="flex flex-col gap-2">
        <p className="text-small text-text-muted">位置（终端上「您在这里」标在这）</p>
        <MiniMap slot={slot} space={space} />
        <div className="flex flex-wrap items-center gap-2">
          {!slot.position && <Badge tone={deviceRetired ? 'neutral' : 'danger'}>未标位置</Badge>}
          {canManage && !deviceRetired && (
            <Button size="sm" variant="secondary" onClick={() => setPositionOpen(true)}>
              调整位置
            </Button>
          )}
          {!slot.position && !deviceRetired && (
            <GoLocateButton slot={slot} projectSpaceCount={spaces.length} />
          )}
        </div>
        <SlotPositionDialog
          slot={slot}
          spaces={spaces}
          open={positionOpen}
          onOpenChange={setPositionOpen}
        />
      </div>
    </div>
  )
}

const SECTIONS = [
  { id: 'slot', label: '设备位配置' },
  { id: 'health', label: '健康' },
  { id: 'content', label: '内容版本' },
  { id: 'hardware', label: '硬件信息' },
  { id: 'customize', label: '生效的定制' },
  { id: 'logs', label: '指令与日志' },
] as const

/**
 * 设备完整配置详情（/devices/:id）：
 * 设备位配置（类型、规格、横竖屏、朝向、位置小地图、标签、空间）· 健康 · 内容版本 · 硬件 · 生效的定制与来源层级 · 最近指令与心跳日志。
 * PC 两列（左宽右窄），平板与手机一列；顶部是操作按钮与分区跳转。
 */
export function DevicePage() {
  const { deviceId } = useParams({ strict: false }) as { deviceId: string }
  const navigate = useNavigate()
  const p = usePresets()
  const now = new Date()
  const device = useQuery({
    queryKey: ['device', 'get', deviceId] as const,
    queryFn: () => api.device.get({ id: deviceId }),
    refetchInterval: 30_000,
  })
  const d = device.data
  const slots = useDeviceSlots(d?.projectId)
  const spaces = useSpaces(d?.projectId)
  const slot = slots.data?.find((s) => s.id === d?.slotId)
  const space = spaces.data?.find((s) => s.id === (slot?.spaceId ?? d?.spaceId))

  const back = (
    <Link
      to="/devices"
      search={keepP}
      className={cx(
        focusRing,
        'inline-flex items-center gap-1 self-start rounded-control text-small text-text-secondary transition-colors hover:text-text-primary',
      )}
    >
      <ArrowLeft {...icon} aria-hidden />
      全部设备
    </Link>
  )

  if (device.error)
    return (
      <main className="mx-auto flex max-w-(--zj-layout-content) flex-col gap-4 p-4 tablet:p-6 desktop:px-8">
        {back}
        <LoadError error={device.error} onRetry={() => void device.refetch()} />
      </main>
    )
  if (!d)
    return (
      <main className="mx-auto flex max-w-(--zj-layout-content) flex-col gap-4 p-4 tablet:p-6 desktop:px-8">
        {back}
        <RowsSkeleton rows={6} />
      </main>
    )

  return (
    <main className="mx-auto flex max-w-(--zj-layout-content) flex-col gap-4 p-4 tablet:gap-6 tablet:p-6 desktop:px-8">
      <div className="flex flex-col gap-3">
        {back}
        <div className="flex flex-col gap-4 desktop:flex-row desktop:items-end desktop:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="flex min-w-0 items-center gap-3 text-headline text-text-primary">
              <span className="truncate">{d.name}</span>
              <DeviceStatus device={d} now={now} size="body" className="shrink-0" />
            </h1>
            <p className="text-small text-text-muted tablet:truncate">
              {[slot?.deviceType.name, space?.name.zh, d.model].filter(Boolean).join(' · ') ||
                '终端'}
            </p>
          </div>
          {d.lifecycle === 'active' && (
            <div className="min-w-0 desktop:max-w-(--zj-layout-dialog-wide)">
              <DeviceActions
                device={d}
                onSent={() => void device.refetch()}
                onDeleted={() => void navigate({ to: '/devices', search: keepP })}
              />
            </div>
          )}
        </div>
        <nav aria-label="分区" className="-mx-1 flex gap-1 overflow-x-auto pb-1">
          {SECTIONS.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              className={cx(
                focusRing,
                'shrink-0 rounded-control px-3 py-1 text-small whitespace-nowrap text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary',
              )}
            >
              {s.label}
            </a>
          ))}
        </nav>
      </div>

      <motion.div
        variants={p.list}
        initial="hidden"
        animate="visible"
        className="grid grid-cols-1 gap-4 tablet:gap-6 desktop:grid-cols-3"
      >
        <motion.div
          variants={p.listItem}
          className="flex min-w-0 flex-col gap-4 tablet:gap-6 desktop:col-span-2"
        >
          <Block
            id="slot"
            title="设备位配置"
            hint="这个安装位置的类型、屏幕规格、方向与位置；换机不换配置"
          >
            {slots.isPending && d.slotId ? (
              <RowsSkeleton rows={4} />
            ) : (
              <SlotConfig
                slot={slot}
                space={space}
                spaces={spaces.data ?? []}
                deviceRetired={d.lifecycle !== 'active'}
              />
            )}
          </Block>
          <Block
            id="customize"
            title="生效的定制"
            hint="终端外观与行为的每一项，用的是哪一层的设置"
            action={
              // T2 返工三：已退役的机器不再给「改这台的定制」入口（改了也不会再下发到它）
              d.lifecycle === 'active' ? (
                <Link
                  to="/customize"
                  search={
                    ((prev: Record<string, unknown>) => ({
                      p: prev.p,
                      scope: 'device',
                      id: d.id,
                    })) as never
                  }
                  className={cx(
                    focusRing,
                    'shrink-0 rounded-tag text-small whitespace-nowrap text-(--zj-link-fg) hover:text-(--zj-link-hover-fg)',
                  )}
                >
                  改这台的定制
                </Link>
              ) : undefined
            }
          >
            <EffectiveCustomization device={d} projectId={d.projectId} />
          </Block>
          <Block id="logs" title="指令与日志" hint="最近下发的指令与回执、心跳曲线">
            <div className="grid grid-cols-1 gap-6 desktop:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-2">
                <h3 className="text-small font-medium text-text-secondary">最近指令</h3>
                <Commands device={d} now={now} />
              </div>
              <div className="flex min-w-0 flex-col gap-2">
                <h3 className="text-small font-medium text-text-secondary">心跳日志</h3>
                <Heartbeats device={d} now={now} />
              </div>
            </div>
          </Block>
        </motion.div>
        <motion.div
          variants={p.listItem}
          className="flex min-w-0 flex-col gap-4 tablet:gap-6 max-desktop:order-first"
        >
          <Block id="health" title="健康" hint="来自最近一次心跳">
            <Health device={d} now={now} />
          </Block>
          <Block id="content" title="内容版本" hint="终端在用的版本是不是最新、凭据什么时候轮换">
            <div className="flex flex-col gap-4">
              <Upkeep device={d} now={now} />
              <ConfigSync device={d} />
            </div>
          </Block>
          <Block id="hardware" title="硬件信息" hint="终端激活时上报，换机后会变">
            <Hardware device={d} />
          </Block>
        </motion.div>
      </motion.div>
      {d.lifecycle !== 'active' && (
        <EmptyState
          icon={<Cpu {...icon} aria-hidden />}
          title="这台终端已停用"
          description="停用或退役的终端不再接收指令，配置保留在设备位上"
        />
      )}
      <DeviceDangerZone
        device={d}
        onDeleted={() => void navigate({ to: '/devices', search: keepP })}
      />
    </main>
  )
}
