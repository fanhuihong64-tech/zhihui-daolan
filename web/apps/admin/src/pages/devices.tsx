import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useRouterState, useSearch } from '@tanstack/react-router'
import type { Device, DeviceSlot, IssuedActivationCode, Space } from '@zhijing/contract'
import { formatZjVersion } from '@zhijing/core'
import {
  Badge,
  Button,
  buttonClass,
  type Column,
  cx,
  DataTable,
  EmptyState,
  IconButton,
  Input,
  icon,
  Select,
  Sheet,
  Skeleton,
  Status,
  Tabs,
  useBreakpoint,
  useToast,
} from '@zhijing/ui'
import {
  Camera,
  CircleDashed,
  Cpu,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  X,
} from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useDeviceSlots, useDevices, useSpaces } from '../api/queries.ts'
import { can, useSession } from '../auth/session.tsx'
import { useCurrentProject } from '../shell/project.ts'
import { useRegisterSelection } from '../shell/selection.ts'
import { PreviewDeviceLink } from './device-preview/entry.tsx'
import { AssistCapability } from './devices/assist-capability.tsx'
import { BatchCommandDialog } from './devices/batch.tsx'
import { ClaimDialog } from './devices/claim-dialog.tsx'
import { CreateSlotsDialog, IssuedCodesDialog } from './devices/create-slots.tsx'
import {
  DeleteSlotButton,
  DeviceActions,
  DeviceDetail,
  rowSubtitle,
  SlotActions,
  SlotDetail,
} from './devices/detail.tsx'
import { configAnomaly, rowUnplaced } from './devices/field.ts'
import {
  BATCH_KINDS,
  type BatchKind,
  COMMAND_LABEL,
  commandPermissions,
  countByFilter,
  FILTER_LABEL,
  type FleetFilter,
  type FleetRow,
  filterFromStatus,
  matchesFilter,
  matchesQuery,
  mergeFleet,
  type RowState,
  rowState,
} from './devices/fleet.ts'
import { SlotPositionDialog } from './devices/slot-position.tsx'
import { DISPLAY_TIME_ZONE, formatMoment, shortAppVersion, splitContentVersion } from './format.ts'
import { LoadError, RowsSkeleton } from './states.tsx'
import { deviceStateMatchesTodo, parseTodo, TODO_FILTER_LABEL } from './todo-filter.ts'

const BATCH_ICON: Record<BatchKind, typeof RotateCw> = {
  reboot: RotateCw,
  refreshContent: RefreshCw,
  screenshot: Camera,
  rotateCredentials: KeyRound,
}

const FILTERS: FleetFilter[] = ['all', 'pending', 'online', 'offline', 'alert', 'retired']

const dateFmt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: DISPLAY_TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
})
const formatDate = (iso: string) => dateFmt.format(new Date(iso))

function search(): URLSearchParams {
  return new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search)
}
const clean = (v: string | null) => (v ? v.replace(/^"|"$/g, '') : null)

function RowStatus({ row, now }: { row: FleetRow; now: Date }) {
  const d = row.device
  if (d && d.lifecycle !== 'active')
    return (
      <span
        data-status="retired"
        className="inline-flex items-center gap-1 text-small whitespace-nowrap text-text-muted"
      >
        <CircleDashed {...icon} aria-hidden />
        已退役
      </span>
    )
  if (row.state === 'pending' || !d)
    return (
      <span
        data-status="pending"
        className="inline-flex items-center gap-1 text-small whitespace-nowrap text-text-muted"
      >
        <CircleDashed {...icon} aria-hidden />
        待安装
      </span>
    )
  const kind: Record<Exclude<RowState, 'pending'>, 'online' | 'offline' | 'warning' | 'fault'> = {
    online: 'online',
    warning: 'warning',
    fault: 'fault',
    offline: 'offline',
    never: 'offline',
  }
  const label =
    row.state === 'never'
      ? '从未上线'
      : row.state === 'offline' && d.lastSeenAt
        ? `离线 · ${formatMoment(d.lastSeenAt, now)}`
        : undefined
  return <Status kind={kind[row.state]} {...(label ? { label } : {})} />
}

function makeColumns(
  openId: string | null,
  now: Date,
  spaceName: (id: string | null) => string,
  withSpace: boolean,
): Column<FleetRow>[] {
  const cols: Column<FleetRow>[] = [
    {
      key: 'name',
      header: '设备位',
      grow: 2,
      // B1-1c：详情抽屉打开时列表变窄，名称列保底宽度，名字单行省略（悬停看全名），不再折成两三行
      // 返工二 P3：抽屉打开时降到 160——各列最小宽之和还要算上表格行内边距
      // （px-2 共 16px）与边框，176 时 1280 宽下仍溢出 6px（实测坐实）
      minWidth: openId ? '160px' : '224px',
      mobile: 'title',
      cell: (r) => (
        <span className="flex min-w-0 items-center gap-2">
          <span
            title={r.name}
            className={cx(
              // R7 返工：手机卡片标题最多两行（line-clamp-2），单行省略只用在 ≥tablet 的表格
              'min-w-0 max-tablet:line-clamp-2 tablet:truncate',
              r.id === openId && 'font-medium text-accent-primary',
            )}
          >
            {r.name}
          </span>
          {rowUnplaced(r) &&
            (openId ? (
              // T4 返工三：抽屉打开时列表变窄，整块徽标会把设备位名挤到只剩
              // 约 4 个字——缩成一个小圆点，含义靠 title/aria-label 说清，
              // 颜色仍跟 T2 口径（在役红、退役中性灰）
              <span
                role="img"
                aria-label="未标位置"
                title="未标位置"
                className={cx(
                  'size-2 shrink-0 rounded-full',
                  r.device && r.device.lifecycle !== 'active'
                    ? 'bg-text-muted'
                    : 'bg-status-danger',
                )}
              />
            ) : (
              <Badge
                // T2 返工三：已退役的行不再用红色危险徽标——机器已经退役，
                // 没标位置不是待办警报，与状态列的中性灰口径一致
                tone={r.device && r.device.lifecycle !== 'active' ? 'neutral' : 'danger'}
                className="shrink-0"
              >
                未标位置
              </Badge>
            ))}
        </span>
      ),
    },
    {
      key: 'status',
      header: '状态',
      grow: 2,
      // R7 返工：「离线 · 11月9日 08:36」整串放得下，不再溢出压到求助列
      // 返工二 P3：抽屉打开时降到 136（状态串本体约 110px，够用），给总宽松绑
      minWidth: openId ? '136px' : '152px',
      mobile: 'trailing',
      cell: (r) => <RowStatus row={r} now={now} />,
    },
    {
      key: 'health',
      header: '健康',
      grow: 1.4,
      cell: (r) => {
        const main = !r.device ? (
          <span className="text-text-muted">
            {r.slot?.activationCode ? (
              <>
                激活码 …<span className="font-mono tabular-nums">{r.slot.activationCode.hint}</span>
              </>
            ) : (
              '无激活码'
            )}
          </span>
        ) : r.device.healthIssues[0] ? (
          <span className="truncate text-text-secondary">{r.device.healthIssues[0].message}</span>
        ) : (
          <span className="text-text-muted">{r.device.health === 'ok' ? '正常' : '—'}</span>
        )
        // 配置同步失败是可处置的异常，露在关键列里（口径见 field.ts configAnomaly）
        if (r.device && configAnomaly(r.device))
          return (
            <span className="flex min-w-0 flex-col gap-1">
              {main}
              <span className="text-status-danger">配置同步失败</span>
            </span>
          )
        return main
      },
    },
    {
      key: 'assist',
      header: '求助能力',
      grow: 1,
      // R7 返工：图标＋文案（仅求助/语音/视频）整串放得下
      minWidth: '104px',
      mobile: 'meta',
      cell: (r) => (r.device ? <AssistCapability tier={r.device.assistTier} /> : '—'),
    },
    {
      key: 'type',
      header: '类型',
      grow: 1,
      mobile: 'meta',
      cell: (r) => r.slot?.deviceType.name ?? '—',
    },
    {
      key: 'space',
      header: '空间',
      grow: 1.2,
      mobile: 'hidden',
      cell: (r) => spaceName(r.slot?.spaceId ?? r.device?.spaceId ?? null),
    },
    {
      key: 'version',
      // 终端实际装的（心跳上报），不是后台期望下发的
      header: '实际版本',
      grow: 1.3,
      // B1-1d：「App 0.8.0 · 内容 v3」一行放得下，不再被压成「App 0.2.…」
      // 返工二 P3：抽屉打开时降到 140（单元格本身 truncate＋title 全串，见 ActualVersion）
      minWidth: openId ? '140px' : '176px',
      mono: true,
      // 手机卡片放次行（一行排开），现场拿手机也能核对终端装的是哪一版
      mobile: 'meta',
      cell: (r) => <ActualVersion device={r.device} />,
    },
  ]
  // 空间列只在宽屏且项目有多个空间时有信息量
  let out = withSpace ? cols : cols.filter((c) => c.key !== 'space')
  // B1-1c：详情抽屉打开时列表只剩一半宽，次要列（健康、类型）先让位，名称与版本保底
  // R7 返工：空间列也算次要列，一起隐藏——此前它留下把求助能力列挤到约 50px 压字
  // 返工二 P3：求助能力同样让位——四列最小宽之和（224+152+104+176）加勾选列
  // 与内边距超过抽屉态表格宽，「实际版本」整列被边框切掉（1440 实测超 22px）
  if (openId)
    out = out.filter(
      (c) => c.key !== 'health' && c.key !== 'type' && c.key !== 'space' && c.key !== 'assist',
    )
  return out
}

function Devices() {
  const bp = useBreakpoint()
  const desktop = bp === 'desktop'
  const session = useSession()
  const navigate = useNavigate()
  const client = useQueryClient()
  const { toast } = useToast()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const current = useCurrentProject()
  const projectId = current.project?.id
  const projectName = current.project?.name ?? ''
  const canSlots = can(session, 'device.slot.read')
  const canManage = can(session, 'device.slot.manage')
  const canActivate = can(session, 'device.unit.activate')
  const hasAll = (perms: readonly string[]) => perms.every((x) => can(session, x as never))
  const devices = useDevices(projectId)
  const slots = useDeviceSlots(projectId, canSlots)
  const spaces = useSpaces(projectId)

  const [filter, setFilter] = useState<FleetFilter>(() => filterFromStatus(search().get('status')))
  // 待办条「有屏离线」跳过来（R02/R03）：从路由 search 读，同页跳转也要生效
  const routeSearch = useSearch({ strict: false }) as { todo?: string }
  const todo = parseTodo(routeSearch.todo)
  useEffect(() => {
    if (todo === 'offline') setFilter('offline')
  }, [todo])
  const clearTodo = () =>
    void navigate({
      to: '/devices',
      search: ((prev: Record<string, unknown>) => ({
        ...prev,
        todo: undefined,
        status: undefined,
      })) as never,
    })
  const [typeFilter, setTypeFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [openId, setOpenId] = useState<string | null | undefined>(
    () => clean(search().get('device')) ?? undefined,
  )
  // R13：「调整位置」弹窗挂在页面级（不嵌在详情抽屉/侧栏里），任何屏宽都只有一层弹层
  const [positionSlot, setPositionSlot] = useState<DeviceSlot | null>(null)
  const [creating, setCreating] = useState(() => search().get('create') === '1')
  const [createCount] = useState(() => Number(clean(search().get('count'))) || undefined)
  const [claiming, setClaiming] = useState(
    () => pathname.endsWith('/devices/claim') || search().get('claim') === '1',
  )
  const [claimSlotId, setClaimSlotId] = useState<string | undefined>()
  const [issued, setIssued] = useState<IssuedActivationCode[] | null>(null)
  const [batchKind, setBatchKind] = useState<BatchKind | null>(null)
  const claimCode = clean(search().get('code')) ?? undefined

  // 一次性的入口参数（⌘K、二维码）用过就从地址栏拿掉，刷新页面不会再弹
  useEffect(() => {
    if (pathname.endsWith('/devices/claim') || search().has('create') || search().has('claim')) {
      void navigate({
        to: '/devices',
        search: ((prev: Record<string, unknown>) => ({ p: prev.p, device: prev.device })) as never,
        replace: true,
      } as never)
    }
  }, [navigate, pathname])

  const now = new Date(Math.max(devices.dataUpdatedAt, slots.dataUpdatedAt) || Date.now())
  const all = useMemo(
    () => mergeFleet(slots.data ?? [], devices.data ?? []),
    [slots.data, devices.data],
  )
  // R2 返工：已退役设备单独成行（主表 mergeFleet 不列），「已退役」页签里能找到并删掉
  const retiredRows = useMemo<FleetRow[]>(
    () =>
      (devices.data ?? [])
        .filter((d) => d.lifecycle === 'retired')
        .map((d) => ({
          id: d.id,
          name: d.name,
          slot: (slots.data ?? []).find((x) => x.id === d.slotId) ?? null,
          device: d,
          state: rowState(d),
        })),
    [devices.data, slots.data],
  )
  const counts = useMemo(
    () => ({ ...countByFilter(all), retired: retiredRows.length }),
    [all, retiredRows],
  )
  const spaceById = useMemo(
    () => new Map((spaces.data ?? []).map((s) => [s.id, s] as const)),
    [spaces.data],
  )
  const spaceName = (id: string | null) => (id ? (spaceById.get(id)?.name.zh ?? '—') : '—')
  const rows = useMemo(
    () =>
      filter === 'retired'
        ? retiredRows.filter((r) => matchesQuery(r, query))
        : all.filter(
            (r) =>
              matchesFilter(r, filter) &&
              deviceStateMatchesTodo(r.state, todo) &&
              matchesQuery(r, query) &&
              (typeFilter === 'all' || r.slot?.deviceType.id === typeFilter),
          ),
    [all, retiredRows, filter, query, typeFilter, todo],
  )

  // 打开的行：按行 ID，或按设备 ID（⌘K、通知带来的是设备 ID）
  const effectiveOpenId = openId === undefined ? (desktop ? (rows[0]?.id ?? null) : null) : openId
  const open =
    [...all, ...retiredRows].find(
      (r) => r.id === effectiveOpenId || r.device?.id === effectiveOpenId,
    ) ?? null
  const openSpace = (() => {
    const sid = open?.slot?.spaceId ?? open?.device?.spaceId
    return sid ? spaceById.get(sid) : undefined
  })()
  const columns = makeColumns(
    open?.id ?? null,
    now,
    spaceName,
    desktop && (spaces.data?.length ?? 0) > 1,
  )
  useRegisterSelection(
    open?.device ? { type: 'device', id: open.device.id, name: open.name } : undefined,
  )

  const pendingSlots = useMemo(
    () => (slots.data ?? []).filter((s) => s.status === 'pending' && !s.currentDeviceId),
    [slots.data],
  )
  const selectedDevices = all
    .filter((r) => selected.has(r.id) && r.device)
    .map((r) => r.device as Device)

  const clearButton = (
    <IconButton label="清除选择" size="sm" onClick={() => setSelected(new Set())}>
      <X {...icon} aria-hidden />
    </IconButton>
  )
  const createButton = canManage && projectId && (
    <Button
      variant="primary"
      leading={<Plus {...icon} aria-hidden />}
      onClick={() => setCreating(true)}
    >
      新建设备位
    </Button>
  )
  const claimButton = canActivate && projectId && (
    <Button
      variant="secondary"
      leading={<Link2 {...icon} aria-hidden />}
      onClick={() => setClaiming(true)}
    >
      认领设备码
    </Button>
  )

  const error = devices.error ?? slots.error ?? current.error
  const loaded = Boolean(devices.data) && (!canSlots || Boolean(slots.data))
  let body: ReactNode
  if (error) {
    body = (
      <LoadError
        error={error}
        onRetry={() => {
          current.refetch()
          void devices.refetch()
          void slots.refetch()
        }}
      />
    )
  } else if (!loaded) {
    // 首屏骨架（第七件 14）：形状与加载后的列表 + 详情一致，数据到了不跳版
    body = (
      <div aria-busy className="flex min-h-0 flex-1 gap-6">
        <div className="min-w-0 flex-1 rounded-card border border-line-hairline bg-surface-card">
          <RowsSkeleton rows={8} />
        </div>
        {desktop && (
          <div className="w-(--zj-layout-sheet) shrink-0 rounded-card border border-line-hairline bg-surface-card">
            <RowsSkeleton rows={6} />
          </div>
        )}
      </div>
    )
  } else if (loaded && all.length === 0) {
    body = (
      <EmptyState
        icon={<Cpu {...icon} aria-hidden />}
        title="这个项目还没有设备位"
        description="先为每个要装终端的位置新建设备位，生成激活码打印成标签；终端开机输入激活码就会出现在这里。也可以直接认领终端屏幕上的设备码"
        action={
          canManage || canActivate ? (
            <div className="flex flex-wrap justify-center gap-2">
              {createButton}
              {claimButton}
            </div>
          ) : undefined
        }
      />
    )
  } else {
    const detailBody = open ? (
      open.device ? (
        <DeviceDetail
          key={open.device.id}
          device={open.device}
          space={openSpace}
          now={now}
          typeName={open.slot?.deviceType.name}
          slot={open.slot}
          onDeleted={() => setOpenId(null)}
          onRequestPosition={setPositionSlot}
          projectSpaceCount={(spaces.data ?? []).length}
        />
      ) : open.slot ? (
        <SlotDetail
          slot={open.slot}
          space={openSpace}
          now={now}
          onRequestPosition={setPositionSlot}
          projectSpaceCount={(spaces.data ?? []).length}
        />
      ) : null
    ) : null
    const previewSlotId = open ? (open.slot?.id ?? open.device?.slotId ?? null) : null
    // S4 返工二：已退役的机器没有可预览的画面，抽屉里不给「预览这台设备」
    const previewLink =
      previewSlotId && !(open?.device && open.device.lifecycle !== 'active') ? (
        <PreviewDeviceLink
          projectId={projectId}
          slotId={previewSlotId}
          className={cx(buttonClass('secondary', 'md'), 'w-full justify-center')}
        />
      ) : null
    const detailActions = open ? (
      open.device ? (
        <div className="flex w-full flex-col gap-3">
          {previewLink}
          <DeviceActions device={open.device} onDeleted={() => setOpenId(null)} />
          {open.slot && open.device.lifecycle === 'active' && (
            <div className="flex justify-end">
              <DeleteSlotButton
                slot={open.slot}
                boundDeviceName={open.device.name}
                onDeleted={() => setOpenId(null)}
              />
            </div>
          )}
        </div>
      ) : open.slot ? (
        <div className="flex w-full flex-col gap-3">
          {previewLink}
          <SlotActions
            slot={open.slot}
            onIssued={setIssued}
            onClaim={() => {
              setClaimSlotId(open.slot?.id)
              setClaiming(true)
            }}
            onDeleted={() => setOpenId(null)}
          />
        </div>
      ) : null
    ) : null
    body = (
      <div className="flex min-h-0 flex-1 gap-6">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          {selected.size > 0 && (
            <div
              role="toolbar"
              aria-label="批量操作"
              className="flex flex-col gap-2 rounded-control border border-line-hairline bg-surface-card px-3 py-2 tablet:flex-row tablet:items-center"
            >
              <div className="flex min-w-0 items-center gap-2 tablet:flex-1">
                <span className="min-w-0 flex-1 text-small text-text-secondary">
                  已选 <span className="font-mono tabular-nums">{selected.size}</span> 个
                  {selectedDevices.length < selected.size && (
                    <span className="text-text-muted">
                      （其中 {selected.size - selectedDevices.length} 个待安装，不下发）
                    </span>
                  )}
                </span>
                {bp === 'mobile' && clearButton}
              </div>
              {selectedDevices.length > 0 && (
                <div className="grid grid-cols-2 gap-2 tablet:flex tablet:items-center">
                  {BATCH_KINDS.filter((k) => hasAll(commandPermissions(k))).map((k) => {
                    const Icon = BATCH_ICON[k]
                    return (
                      <Button
                        key={k}
                        size="sm"
                        variant="secondary"
                        leading={<Icon {...icon} aria-hidden />}
                        onClick={() => setBatchKind(k)}
                      >
                        {COMMAND_LABEL[k]}
                      </Button>
                    )
                  })}
                </div>
              )}
              {bp !== 'mobile' && clearButton}
            </div>
          )}
          <DataTable
            aria-label="设备列表"
            rows={rows}
            columns={columns}
            getRowId={(r) => r.id}
            selectable={filter !== 'retired'}
            selected={selected}
            onSelectedChange={setSelected}
            onRowOpen={(r) => setOpenId(r.id)}
            viewportClassName="min-h-0 flex-1"
            empty={
              <p className="px-4 py-6 text-small text-text-muted">
                没有{filter === 'all' ? '' : FILTER_LABEL[filter]}的设备
                {query ? `匹配「${query}」` : ''}
              </p>
            }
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
                  {rowSubtitle(projectName, openSpace)}
                </p>
              </div>
              <IconButton label="关闭详情" size="sm" onClick={() => setOpenId(null)}>
                <X {...icon} aria-hidden />
              </IconButton>
            </header>
            <div className="min-h-0 flex-1 overflow-auto px-6 pb-6">{detailBody}</div>
            {detailActions && (
              <footer className="border-t border-line-hairline p-4">{detailActions}</footer>
            )}
          </aside>
        )}
        {!desktop && (
          <Sheet
            open={open !== null}
            onOpenChange={(o) => !o && setOpenId(null)}
            title={open?.name ?? ''}
            description={open ? rowSubtitle(projectName, openSpace) : undefined}
            footer={detailActions}
          >
            {detailBody}
          </Sheet>
        )}
        {positionSlot && (
          <SlotPositionDialog
            slot={positionSlot}
            spaces={spaces.data ?? []}
            open
            stacked={!desktop}
            onOpenChange={(o) => {
              if (!o) setPositionSlot(null)
            }}
          />
        )}
      </div>
    )
  }

  // 类型筛选：只列这个项目里实际出现的类型
  const typeOptions = [
    { value: 'all', label: '全部类型' },
    ...[
      ...new Map(
        all.flatMap((r) =>
          r.slot ? [[r.slot.deviceType.id, r.slot.deviceType.name] as const] : [],
        ),
      ),
    ].map(([value, label]) => ({ value, label })),
  ]
  const filterBar = all.length > 0 && (
    <div className="flex flex-col gap-3 tablet:flex-row tablet:items-center tablet:justify-between">
      {bp === 'mobile' ? (
        <Select
          aria-label="按状态筛选"
          value={filter}
          onValueChange={(v) => setFilter(v as FleetFilter)}
          options={FILTERS.map((f) => ({ value: f, label: `${FILTER_LABEL[f]} ${counts[f]}` }))}
        />
      ) : (
        <Tabs
          aria-label="按状态筛选"
          value={filter}
          onValueChange={(v) => setFilter(v as FleetFilter)}
          items={FILTERS.map((f) => ({ value: f, label: FILTER_LABEL[f], count: counts[f] }))}
        />
      )}
      <div className="flex gap-2 tablet:w-auto">
        {typeOptions.length > 2 && (
          <div className="w-(--zj-layout-menu) shrink-0">
            <Select
              aria-label="按类型筛选"
              value={typeFilter}
              onValueChange={setTypeFilter}
              options={typeOptions}
            />
          </div>
        )}
        <div className="min-w-0 flex-1 tablet:w-(--zj-layout-popover) tablet:flex-none">
          <Input
            aria-label="搜索设备"
            placeholder="名称、序列号、IP"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            leading={<Search {...icon} aria-hidden />}
          />
        </div>
      </div>
    </div>
  )

  const spacesList: Space[] = spaces.data ?? []
  return (
    <>
      <main className="mx-auto flex h-full max-w-(--zj-layout-content) flex-col gap-4 p-4 tablet:gap-6 tablet:p-6 desktop:px-8">
        <div className="flex flex-col gap-4 tablet:flex-row tablet:items-end tablet:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-headline text-text-primary">设备</h1>
            {/* R10：计数只在数据真的到了之后显示；加载中/报错时放骨架占位，不再先报「设备位 0 个 · 在线 0 台」 */}
            {loaded && !error ? (
              <p className="text-small text-text-muted">
                {projectName || '—'} · 设备位{' '}
                <span className="font-mono tabular-nums">{counts.all}</span> 个 · 在线{' '}
                <span className="font-mono text-text-primary tabular-nums">{counts.online}</span> 台
                {counts.alert > 0 && (
                  <>
                    {' '}
                    · 告警{' '}
                    <span className="font-mono text-status-warning tabular-nums">
                      {counts.alert}
                    </span>
                  </>
                )}
              </p>
            ) : (
              <Skeleton className="w-1/2" />
            )}
          </div>
          {all.length > 0 && (createButton || claimButton) && (
            <div className="flex shrink-0 gap-2">
              {claimButton}
              {createButton}
            </div>
          )}
        </div>
        {todo === 'offline' && (
          <div className="flex items-center justify-between gap-2 text-small">
            <span className="text-text-secondary">{TODO_FILTER_LABEL.offline}</span>
            <Button variant="ghost" size="sm" onClick={clearTodo}>
              看全部
            </Button>
          </div>
        )}
        {filterBar}
        {body}
      </main>

      {projectId && (
        <>
          <CreateSlotsDialog
            open={creating}
            onOpenChange={setCreating}
            projectId={projectId}
            projectName={projectName}
            spaces={spacesList}
            preset={{ count: createCount }}
            onCreated={(codes) => {
              setCreating(false)
              setIssued(codes)
              setFilter('all')
              void client.invalidateQueries({ queryKey: ['deviceSlot'] })
              // PC 右侧面板顺手打开新建的那个；手机、平板的详情是抽屉，不能和激活码弹窗叠两层
              if (codes.length === 1 && desktop) setOpenId(codes[0]?.slotId ?? null)
            }}
          />
          <ClaimDialog
            open={claiming}
            onOpenChange={(o) => {
              setClaiming(o)
              if (!o) setClaimSlotId(undefined)
            }}
            projectId={projectId}
            pendingSlots={pendingSlots}
            spaces={spacesList}
            initialCode={claimCode}
            initialSlotId={claimSlotId}
            onClaimed={(device) => {
              setClaiming(false)
              setClaimSlotId(undefined)
              toast({
                title: `已认领到「${device.name}」`,
                description: '终端几秒内会显示激活成功并上线',
                tone: 'success',
              })
              void client.invalidateQueries({ queryKey: ['deviceSlot'] })
              void client.invalidateQueries({ queryKey: ['device'] })
              setOpenId(device.id)
            }}
          />
        </>
      )}
      <BatchCommandDialog
        kind={batchKind}
        devices={selectedDevices}
        onClose={() => setBatchKind(null)}
      />
      <IssuedCodesDialog
        codes={issued}
        onClose={() => setIssued(null)}
        projectName={projectName}
        spaceName={(slotId) => {
          const s = (slots.data ?? []).find((x) => x.id === slotId)
          return s?.spaceId ? spaceById.get(s.spaceId)?.name.zh : undefined
        }}
        formatDate={formatDate}
      />
    </>
  )
}

export { Devices as DevicesPage }

/** 设备实际版本一行：App 版本 · 内容版本（心跳上报；完整串与内容哈希在悬停提示里，B1-1d）。
 * App 版本走 ZJ 显示口径（B2-2）：新终端 1.0.0 → ZJ1.0，老终端 0.8.0 照原样 */
function ActualVersion({ device }: { device: Device | null | undefined }) {
  if (!device) return <span className="text-text-muted">—</span>
  const app = device.softwareVersion ?? device.telemetry?.appVersion ?? null
  const content = splitContentVersion(device.contentVersion ?? device.telemetry?.contentVersion)
  if (!app && !content) return <span className="text-text-muted">未上报</span>
  const full = [
    app ? `App ${app}` : null,
    content ? `内容 ${content.label}${content.hash ? ` · 哈希 ${content.hash}` : ''}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const short = app ? shortAppVersion(app) : null
  const appDisplay = short ? (formatZjVersion(short) ?? short) : null
  return (
    <span className="block min-w-0 truncate" title={full}>
      {appDisplay ? `App ${appDisplay}` : 'App —'} · {content ? `内容 ${content.label}` : '内容 —'}
    </span>
  )
}
