import type { Device, Space } from '@zhijing/contract'
import {
  Button,
  type Column,
  DataTable,
  EmptyState,
  IconButton,
  Input,
  icon,
  Select,
  Sheet,
  Status,
  Tooltip,
  useBreakpoint,
} from '@zhijing/ui'
import { Copy, Cpu, Info, Plus, RotateCw, Search, Upload, X } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { useDevices, useSpaces } from '../api/queries.ts'
import { useCurrentProject } from '../shell/project.ts'
import { useRegisterSelection } from '../shell/selection.ts'
import {
  formatContentVersion,
  formatLngLat,
  formatMoment,
  statusKind,
  statusLabel,
} from './format.ts'
import { LoadError } from './states.tsx'

/** 打开页面时可用 ?device=<ID> 直接打开一台（⌘K 里选设备会带上） */
function initialDeviceId(): string | null {
  if (typeof window === 'undefined') return null
  const raw = new URLSearchParams(window.location.search).get('device')
  return raw ? raw.replace(/^"|"$/g, '') : null
}

/** 列定义；属性面板打开的那台，名称用朱砂标出"当前选中" */
function makeColumns(openId: string | null, now: Date): readonly Column<Device>[] {
  return [
    {
      key: 'name',
      header: '设备',
      grow: 2.4,
      mobile: 'title',
      cell: (d) => (
        <span className="flex min-w-0 items-baseline gap-2">
          <span
            className={d.id === openId ? 'truncate font-medium text-accent-primary' : 'truncate'}
          >
            {d.name}
          </span>
          {d.assetTag && (
            <span className="shrink-0 font-mono text-small text-text-muted">{d.assetTag}</span>
          )}
        </span>
      ),
    },
    {
      key: 'status',
      header: '状态',
      grow: 1.4,
      mobile: 'trailing',
      cell: (d) => <Status kind={statusKind[d.status]} label={statusLabel(d, now)} />,
    },
    {
      key: 'software',
      header: '软件版本',
      grow: 0.9,
      mono: true,
      cell: (d) => d.softwareVersion ?? '—',
    },
    {
      key: 'content',
      header: '内容版本',
      grow: 1.7,
      mono: true,
      cell: (d) => (d.contentVersion ? formatContentVersion(d.contentVersion) : '—'),
    },
    {
      key: 'seen',
      header: '最后在线',
      grow: 1.4,
      mono: true,
      cell: (d) => (d.lastSeenAt ? formatMoment(d.lastSeenAt, now) : '从未'),
    },
  ]
}

function Prop({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="grid grid-cols-3 gap-3 py-2">
      <dt className="text-small text-text-muted">{label}</dt>
      <dd
        className={
          mono
            ? 'col-span-2 min-w-0 font-mono text-small break-all'
            : 'col-span-2 min-w-0 text-small'
        }
      >
        {children}
      </dd>
    </div>
  )
}

function DeviceDetail({ d, space, now }: { d: Device; space: Space | undefined; now: Date }) {
  const outside =
    d.geo && space?.georef
      ? !(
          d.geo.lng >= Math.min(space.georef.topLeft.lng, space.georef.bottomRight.lng) &&
          d.geo.lng <= Math.max(space.georef.topLeft.lng, space.georef.bottomRight.lng) &&
          d.geo.lat >= Math.min(space.georef.topLeft.lat, space.georef.bottomRight.lat) &&
          d.geo.lat <= Math.max(space.georef.topLeft.lat, space.georef.bottomRight.lat)
        )
      : false
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <Status kind={statusKind[d.status]} label={statusLabel(d, now)} />
        <span className="text-small text-text-muted">
          {d.lastSeenAt ? (
            <>
              最后在线 <span className="font-mono">{formatMoment(d.lastSeenAt, now)}</span>
            </>
          ) : (
            '从未上线'
          )}
        </span>
      </div>
      {d.assetTag && (
        <div className="flex flex-col gap-2 rounded-control border border-line-hairline bg-surface-page p-4">
          <p className="text-small text-text-muted">资产编号</p>
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-headline text-text-primary">{d.assetTag}</span>
            <IconButton
              label="复制资产编号"
              size="sm"
              onClick={() => void navigator.clipboard?.writeText(d.assetTag ?? '')}
            >
              <Copy {...icon} aria-hidden />
            </IconButton>
          </div>
        </div>
      )}
      <dl className="flex flex-col [&>*+*]:border-t [&>*+*]:border-line-hairline">
        <Prop label="型号">{d.model ?? '—'}</Prop>
        <Prop label="序列号" mono>
          {d.serialNumber ?? '—'}
        </Prop>
        <Prop label="软件版本" mono>
          {d.softwareVersion ?? '—'}
        </Prop>
        <Prop label="内容版本" mono>
          {d.contentVersion ? formatContentVersion(d.contentVersion) : '—'}
        </Prop>
        <Prop label="IP 地址" mono>
          {d.ipAddress ?? '—'}
        </Prop>
        <Prop label="系统">{d.os ?? '未上报'}</Prop>
        <Prop label="位置">
          {space ? space.name.zh : '未摆放'}
          {d.position && (
            <span className="text-text-muted">
              {' · 底图 '}
              <span className="font-mono tabular-nums">
                {Math.round(d.position.pixel.x)}, {Math.round(d.position.pixel.y)}
              </span>
            </span>
          )}
        </Prop>
        <Prop label="经纬度">
          {d.geo ? (
            <span className="flex flex-col gap-1">
              <span className="font-mono tabular-nums">{formatLngLat(d.geo)}</span>
              <span
                className={
                  outside ? 'text-caption text-status-warning' : 'text-caption text-text-muted'
                }
              >
                WGS-84{outside ? ' · 不在底图范围内，需现场核对' : ''}
              </span>
            </span>
          ) : (
            '—'
          )}
        </Prop>
      </dl>
    </div>
  )
}

/** 远程操作要等设备接入知径网关（M1）：按钮在，但先禁用并说清原因 */
function DetailActions() {
  const reason = '设备接入知径网关（M1）后可用'
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-3">
        <Tooltip content={reason}>
          <span className="flex">
            <Button
              variant="secondary"
              className="w-full"
              disabled
              leading={<RotateCw {...icon} aria-hidden />}
            >
              远程重启
            </Button>
          </span>
        </Tooltip>
        <Tooltip content={reason}>
          <span className="flex">
            <Button
              variant="primary"
              className="w-full"
              disabled
              leading={<Upload {...icon} aria-hidden />}
            >
              推送内容
            </Button>
          </span>
        </Tooltip>
      </div>
      <p className="text-caption text-text-muted">{reason}</p>
    </div>
  )
}

/** 详情副标题：项目名 · 空间名；单空间项目里两者常常同名，同名只写一次 */
function detailSubtitle(project: string | undefined, space: string): string {
  if (!project || project === space) return space
  return `${project} · ${space}`
}

const STATUS_OPTIONS = [
  { value: 'all', label: '全部状态' },
  { value: 'online', label: '在线' },
  { value: 'offline', label: '离线' },
  { value: 'never', label: '从未上线' },
]

function Devices() {
  const bp = useBreakpoint()
  const desktop = bp === 'desktop'
  const current = useCurrentProject()
  const projectId = current.project?.id
  const devices = useDevices(projectId)
  const spaces = useSpaces(projectId)
  // ⌘K「列出离线设备」带来 ?status=offline
  const [status, setStatus] = useState(() => {
    const raw = new URLSearchParams(window.location.search).get('status')
    return STATUS_OPTIONS.some((o) => o.value === raw) ? (raw as string) : 'all'
  })
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // undefined = 还没选过：PC 默认打开第一台，让第一屏就看到属性面板；手机、平板点行才打开抽屉
  const [openId, setOpenId] = useState<string | null | undefined>(
    () => initialDeviceId() ?? undefined,
  )

  const now = new Date(devices.dataUpdatedAt || Date.now())
  const all = devices.data ?? []
  const spaceById = useMemo(
    () => new Map((spaces.data ?? []).map((s) => [s.id, s] as const)),
    [spaces.data],
  )
  const spaceName = (id: string | null) => (id ? (spaceById.get(id)?.name.zh ?? '—') : '未摆放')

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return all.filter(
      (d) =>
        (status === 'all' || d.status === status) &&
        (!q ||
          d.name.toLowerCase().includes(q) ||
          (d.assetTag ?? '').toLowerCase().includes(q) ||
          (d.serialNumber ?? '').toLowerCase().includes(q)),
    )
  }, [all, status, query])

  const effectiveOpenId = openId === undefined ? (desktop ? (all[0]?.id ?? null) : null) : openId
  const open = all.find((d) => d.id === effectiveOpenId) ?? null
  const columns = makeColumns(effectiveOpenId, now)
  const online = all.filter((d) => d.status === 'online').length
  const openSpace = open?.spaceId ? spaceById.get(open.spaceId) : undefined
  // 选中的设备给 ⌘K 当默认对象（「重启它」）
  useRegisterSelection(open ? { type: 'device', id: open.id, name: open.name } : undefined)

  let body: ReactNode
  if (devices.error || current.error) {
    body = (
      <LoadError
        error={devices.error ?? current.error}
        onRetry={() => {
          current.refetch()
          void devices.refetch()
        }}
      />
    )
  } else if (devices.data && all.length === 0) {
    body = (
      <EmptyState
        icon={<Cpu {...icon} aria-hidden />}
        title="这个项目还没有设备"
        description="终端装好知径安卓壳并用激活码激活后，会自动登记到这里。设备网关与激活码随 M1 上线。"
        action={
          <Tooltip content="M1 上线后可用">
            <span className="flex">
              <Button variant="secondary" disabled leading={<Plus {...icon} aria-hidden />}>
                生成激活码
              </Button>
            </span>
          </Tooltip>
        }
      />
    )
  } else {
    body = (
      <div className="flex min-h-0 flex-1 gap-6">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <DataTable
            aria-label="设备列表"
            rows={rows}
            columns={columns}
            getRowId={(d) => d.id}
            selectable
            selected={selected}
            onSelectedChange={setSelected}
            onRowOpen={(d) => setOpenId(d.id)}
            viewportClassName="min-h-0 flex-1"
          />
        </div>
        {desktop && open && (
          <aside
            aria-label="设备详情"
            className="flex w-(--zj-layout-sheet) shrink-0 flex-col rounded-card border border-line-hairline bg-surface-card"
          >
            <header className="flex items-start justify-between gap-3 px-6 pt-6 pb-4">
              <div className="flex min-w-0 flex-col gap-1">
                <h2 className="truncate text-title text-text-primary">{open.name}</h2>
                <p className="truncate text-small text-text-muted">
                  {detailSubtitle(current.project?.name, spaceName(open.spaceId))}
                </p>
              </div>
              <IconButton label="关闭详情" size="sm" onClick={() => setOpenId(null)}>
                <X {...icon} aria-hidden />
              </IconButton>
            </header>
            <div className="min-h-0 flex-1 overflow-auto px-6 pb-6">
              <DeviceDetail d={open} space={openSpace} now={now} />
            </div>
            <footer className="border-t border-line-hairline p-4">
              <DetailActions />
            </footer>
          </aside>
        )}
      </div>
    )
  }

  return (
    <>
      <main className="mx-auto flex h-full max-w-(--zj-layout-content) flex-col gap-4 p-4 tablet:gap-6 tablet:p-6 desktop:px-8">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-headline text-text-primary">设备</h1>
          <p className="text-small text-text-muted">
            {current.project?.name ?? '—'} · 共{' '}
            <span className="font-mono tabular-nums">{all.length}</span> 台 · 在线{' '}
            <span className="font-mono tabular-nums">{online}</span> 台
          </p>
        </div>

        {all.length > 0 && (
          <p className="flex items-start gap-2 text-small text-text-secondary">
            <Info {...icon} aria-hidden className="mt-1 shrink-0 text-text-muted" />
            这些设备还没有接入知径设备网关，在线状态按导入时记录的最后在线时间判断（5
            分钟内为在线）。
          </p>
        )}

        {all.length > 0 && (
          <div className="flex flex-col gap-2 tablet:flex-row tablet:items-center tablet:gap-3">
            <div className="tablet:w-(--zj-layout-menu)">
              <Select
                aria-label="状态"
                value={status}
                onValueChange={setStatus}
                options={STATUS_OPTIONS}
              />
            </div>
            <div className="tablet:w-(--zj-layout-popover)">
              <Input
                aria-label="搜索设备"
                placeholder="名称、资产编号或序列号"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                leading={<Search {...icon} aria-hidden />}
              />
            </div>
          </div>
        )}

        {body}
      </main>
      {!desktop && (
        <Sheet
          open={open !== null}
          onOpenChange={(o) => !o && setOpenId(null)}
          title={open?.name ?? ''}
          description={
            open ? detailSubtitle(current.project?.name, spaceName(open.spaceId)) : undefined
          }
          footer={<DetailActions />}
        >
          {open && <DeviceDetail d={open} space={openSpace} now={now} />}
        </Sheet>
      )}
    </>
  )
}

export { Devices as DevicesPage }
