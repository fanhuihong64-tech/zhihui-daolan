import {
  Button,
  type Column,
  DataTable,
  IconButton,
  Input,
  icon,
  Menu,
  Select,
  Sheet,
  Status,
  useBreakpoint,
} from '@zhijing/ui'
import {
  Copy,
  Ellipsis,
  FolderInput,
  Plus,
  RotateCw,
  ScrollText,
  Search,
  Send,
  Upload,
  X,
} from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { type Device, devices, fleet, latestVersion, projects } from './data.ts'
import { PreviewShell } from './shell.tsx'

function Version({ d }: { d: Device }) {
  const behind = latestVersion[d.project] !== d.version
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <span className="font-mono text-small">{d.version}</span>
      {behind && <span className="text-caption text-status-warning">待更新</span>}
    </span>
  )
}

function RowMenu({ d }: { d: Device }) {
  return (
    // 菜单按钮在行内：阻止冒泡，免得同时打开属性面板
    // biome-ignore lint/a11y/noStaticElementInteractions: 只拦截冒泡，交互在内部按钮上
    // biome-ignore lint/a11y/useKeyWithClickEvents: 同上
    <span onClick={(e) => e.stopPropagation()}>
      <Menu
        aria-label={`${d.spot} 的操作`}
        align="end"
        items={[
          { label: '远程重启', icon: <RotateCw {...icon} aria-hidden /> },
          { label: '推送内容', icon: <Upload {...icon} aria-hidden /> },
          { label: '查看日志', icon: <ScrollText {...icon} aria-hidden /> },
          { type: 'separator' },
          { label: '移动到其他项目', icon: <FolderInput {...icon} aria-hidden /> },
        ]}
        trigger={
          <IconButton label={`${d.spot} 的操作`} size="sm">
            <Ellipsis {...icon} aria-hidden />
          </IconButton>
        }
      />
    </span>
  )
}

/** 列定义；属性面板打开的那台，设备位名用朱砂标出"当前选中" */
const makeColumns = (openId: string | null): readonly Column<Device>[] => [
  {
    key: 'spot',
    header: '设备位',
    grow: 2,
    mobile: 'title',
    cell: (d) =>
      d.id === openId ? (
        <span className="min-w-0 truncate font-medium text-accent-primary">{d.spot}</span>
      ) : (
        d.spot
      ),
  },
  { key: 'project', header: '项目', grow: 2, cell: (d) => d.project },
  {
    key: 'status',
    header: '状态',
    grow: 1,
    mobile: 'trailing',
    cell: (d) => <Status kind={d.status} />,
  },
  { key: 'version', header: '内容版本', grow: 1.2, cell: (d) => <Version d={d} /> },
  { key: 'seen', header: '最后在线', grow: 1.2, cell: (d) => d.lastSeen },
  {
    key: 'ops',
    header: '操作',
    grow: 0.6,
    align: 'end',
    mobile: 'hidden',
    cell: (d) => <RowMenu d={d} />,
  },
]

function Prop({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="grid grid-cols-3 gap-3 py-2">
      <dt className="text-small text-text-muted">{label}</dt>
      <dd className={mono ? 'col-span-2 font-mono text-small' : 'col-span-2 text-small'}>
        {children}
      </dd>
    </div>
  )
}

function DeviceDetail({ d }: { d: Device }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <Status kind={d.status} label={d.status === 'warning' ? '存储不足' : undefined} />
        <span className="text-small text-text-muted">最后在线 {d.lastSeen}</span>
      </div>
      <div className="flex flex-col gap-2 rounded-control border border-line-hairline bg-surface-page p-4">
        <p className="text-small text-text-muted">设备码</p>
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-headline text-text-primary">{d.code}</span>
          <IconButton label="复制设备码" size="sm">
            <Copy {...icon} aria-hidden />
          </IconButton>
        </div>
      </div>
      <dl className="flex flex-col [&>*+*]:border-t [&>*+*]:border-line-hairline">
        <Prop label="内容版本">
          <Version d={d} />
          <span className="text-text-muted">
            {latestVersion[d.project] === d.version
              ? ' · 已是最新'
              : ` · 最新 ${latestVersion[d.project]}`}
          </span>
        </Prop>
        <Prop label="型号">{d.model}</Prop>
        <Prop label="屏幕">{d.screen}</Prop>
        <Prop label="序列号" mono>
          {d.serial}
        </Prop>
        <Prop label="IP 地址" mono>
          {d.ip}
        </Prop>
        <Prop label="系统">{d.os}</Prop>
        <Prop label="存储">
          <span className="tabular-nums">{d.storage}</span>
        </Prop>
      </dl>
    </div>
  )
}

function DetailActions() {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Button variant="secondary" leading={<RotateCw {...icon} aria-hidden />}>
        远程重启
      </Button>
      <Button variant="primary" leading={<Upload {...icon} aria-hidden />}>
        推送内容
      </Button>
    </div>
  )
}

const STATUS_OPTIONS = [
  { value: 'all', label: '全部状态' },
  { value: 'online', label: '在线' },
  { value: 'offline', label: '离线' },
  { value: 'warning', label: '告警' },
]

export function PreviewDevices() {
  const bp = useBreakpoint()
  const [project, setProject] = useState('all')
  const [status, setStatus] = useState('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // 预览默认打开一台，让第一屏就看到属性面板（PC）；手机、平板点行才打开抽屉
  const [openId, setOpenId] = useState<string | null>(bp === 'desktop' ? 'd02' : null)

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return devices.filter(
      (d) =>
        (project === 'all' || d.project === project) &&
        (status === 'all' || d.status === status) &&
        (!q || d.spot.toLowerCase().includes(q) || d.code.toLowerCase().includes(q)),
    )
  }, [project, status, query])

  const open = devices.find((d) => d.id === openId) ?? null
  const columns = useMemo(() => makeColumns(openId), [openId])
  const desktop = bp === 'desktop'

  return (
    <PreviewShell current="device">
      <main className="mx-auto flex h-full max-w-(--zj-layout-content) flex-col gap-4 p-4 tablet:gap-6 tablet:p-6 desktop:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-headline text-text-primary">设备</h1>
            <p className="text-small text-text-muted">
              共 <span className="tabular-nums">{fleet.total}</span> 台 · 在线{' '}
              <span className="tabular-nums">{fleet.online}</span> 台
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="primary" leading={<Plus {...icon} aria-hidden />}>
              新建设备位
            </Button>
            <Button variant="accent" leading={<Send {...icon} aria-hidden />}>
              发布（3）
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-2 tablet:flex-row tablet:items-center tablet:gap-3">
          <div className="grid grid-cols-2 gap-2 tablet:flex tablet:gap-3">
            <div className="tablet:w-(--zj-layout-menu)">
              <Select
                aria-label="项目"
                value={project}
                onValueChange={setProject}
                options={[
                  { value: 'all', label: '全部项目' },
                  ...projects.map((p) => ({
                    value: p.name,
                    label: p.name,
                    meta: String(p.devices),
                  })),
                ]}
              />
            </div>
            <div className="tablet:w-(--zj-layout-menu)">
              <Select
                aria-label="状态"
                value={status}
                onValueChange={setStatus}
                options={STATUS_OPTIONS}
              />
            </div>
          </div>
          <div className="tablet:w-(--zj-layout-popover)">
            <Input
              aria-label="搜索设备"
              placeholder="设备位或设备码"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              leading={<Search {...icon} aria-hidden />}
            />
          </div>
        </div>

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
            {selected.size > 0 && (
              <div
                role="toolbar"
                aria-label="批量操作"
                className="absolute inset-x-2 bottom-4 z-(--zj-z-sticky) flex items-center gap-1 rounded-card border border-line-hairline bg-surface-card p-2 shadow-lg tablet:inset-x-auto tablet:left-1/2 tablet:-translate-x-1/2"
              >
                <span className="px-2 text-small whitespace-nowrap text-text-secondary">
                  已选 <span className="tabular-nums text-text-primary">{selected.size}</span> 台
                </span>
                <span aria-hidden className="mx-1 h-4 border-l border-line-hairline" />
                <Button size="sm" variant="ghost" leading={<RotateCw {...icon} aria-hidden />}>
                  远程重启
                </Button>
                <Button size="sm" variant="ghost" leading={<Upload {...icon} aria-hidden />}>
                  推送内容
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="hidden tablet:inline-flex"
                  leading={<FolderInput {...icon} aria-hidden />}
                >
                  移动到项目
                </Button>
                <IconButton
                  label="取消选择"
                  size="sm"
                  className="ml-auto tablet:ml-1"
                  onClick={() => setSelected(new Set())}
                >
                  <X {...icon} aria-hidden />
                </IconButton>
              </div>
            )}
          </div>

          {desktop && open && (
            <aside
              aria-label="设备详情"
              className="flex w-(--zj-layout-sheet) shrink-0 flex-col rounded-card border border-line-hairline bg-surface-card"
            >
              <header className="flex items-start justify-between gap-3 px-6 pt-6 pb-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <h2 className="truncate text-title text-text-primary">{open.spot}</h2>
                  <p className="truncate text-small text-text-muted">{open.project}</p>
                </div>
                <IconButton label="关闭详情" size="sm" onClick={() => setOpenId(null)}>
                  <X {...icon} aria-hidden />
                </IconButton>
              </header>
              <div className="min-h-0 flex-1 overflow-auto px-6 pb-6">
                <DeviceDetail d={open} />
              </div>
              <footer className="border-t border-line-hairline p-4">
                <DetailActions />
              </footer>
            </aside>
          )}
        </div>
      </main>
      {!desktop && (
        <Sheet
          open={open !== null}
          onOpenChange={(o) => !o && setOpenId(null)}
          title={open?.spot ?? ''}
          description={open?.project}
          footer={<DetailActions />}
        >
          {open && <DeviceDetail d={open} />}
        </Sheet>
      )}
    </PreviewShell>
  )
}
