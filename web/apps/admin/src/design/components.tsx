import {
  Avatar,
  Badge,
  Button,
  Checkbox,
  type Column,
  Combobox,
  ContextMenu,
  cx,
  DataTable,
  Dialog,
  DialogClose,
  EmptyState,
  Field,
  floatingSurface,
  IconButton,
  Input,
  icon,
  iconLg,
  Kbd,
  Menu,
  menuItem,
  menuPanel,
  Popover,
  RadioGroup,
  Select,
  Sheet,
  Skeleton,
  SkeletonList,
  Status,
  Switch,
  Tabs,
  Textarea,
  ToastCard,
  Tooltip,
  useToast,
} from '@zhijing/ui'
import {
  Copy,
  Download,
  Ellipsis,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { type Device, devices, people, projectOptions, spotOptions } from './data.ts'
import { Meta, Section, Specimen } from './section.tsx'

/* ---------- 按钮 ---------- */

function Buttons() {
  return (
    <div className="grid gap-4 desktop:grid-cols-3">
      <Specimen label="外观" className="desktop:col-span-2">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary">保存</Button>
          <Button variant="accent" leading={<Send {...icon} aria-hidden />}>
            发布（3）
          </Button>
          <Button variant="secondary" leading={<Upload {...icon} aria-hidden />}>
            导入平面图
          </Button>
          <Button variant="ghost">取消</Button>
          <Button variant="danger" leading={<Trash2 {...icon} aria-hidden />}>
            删除点位
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" loading>
            保存
          </Button>
          <Button variant="secondary" disabled>
            已停用
          </Button>
          <Tooltip content="复制设备码" shortcut={['mod', 'C']}>
            <IconButton label="复制设备码" variant="secondary">
              <Copy {...icon} aria-hidden />
            </IconButton>
          </Tooltip>
          <IconButton label="刷新">
            <RefreshCw {...icon} aria-hidden />
          </IconButton>
          <IconButton label="正在同步" loading>
            <RefreshCw {...icon} aria-hidden />
          </IconButton>
        </div>
      </Specimen>
      <Specimen label="尺寸 32 / 36 / 44">
        <div className="flex flex-wrap items-end gap-3">
          <Button size="sm" variant="primary">
            小
          </Button>
          <Button size="md" variant="primary">
            默认
          </Button>
          <Button size="lg" variant="primary">
            触控
          </Button>
        </div>
        <p className="text-small text-text-muted">
          平板与手机上的主要操作用 44，触控目标不小于 44px。
        </p>
      </Specimen>
    </div>
  )
}

/* ---------- 表单 ---------- */

function Forms() {
  const [spot, setSpot] = useState<string | null>('b2e')
  return (
    <div className="grid gap-4 tablet:grid-cols-2">
      <Specimen label="输入">
        <Field label="点位名称" hint="游客在屏幕上看到的名字">
          <Input defaultValue="柳叶湖东门游客中心" />
        </Field>
        <Field label="设备编号" error="这个编号已被 B2-东出口 使用">
          <Input defaultValue="7KQM-4HXP" className="font-mono" />
        </Field>
        <Field label="备注" optional>
          <Textarea placeholder="安装位置、朝向、注意事项" />
        </Field>
      </Specimen>
      <Specimen label="选择">
        <Field label="项目">
          <Select options={projectOptions} defaultValue="cd-hsr" />
        </Field>
        <Field label="设备位" hint="输入名称或编号搜索">
          <Combobox options={spotOptions} value={spot} onValueChange={setSpot} />
        </Field>
        <Input
          aria-label="搜索设备"
          placeholder="搜索设备"
          leading={<Search {...icon} aria-hidden />}
          trailing={<Kbd keys={['/']} />}
        />
        <Field label="内容版本">
          <Input disabled defaultValue="v12（已锁定）" />
        </Field>
      </Specimen>
    </div>
  )
}

/* ---------- 选择与开关 ---------- */

function Toggles() {
  const [sync, setSync] = useState(true)
  return (
    <div className="grid gap-4 tablet:grid-cols-3">
      <Specimen label="复选框">
        <Checkbox label="同时推送到全部终端" defaultChecked />
        <Checkbox label="只看告警设备" />
        <Checkbox checked="indeterminate" label="已选 3 / 12 个点位" />
        <Checkbox label="已归档项目" disabled />
      </Specimen>
      <Specimen label="开关">
        <Switch
          label="夜间自动降低亮度"
          description="22:00 至次日 6:00"
          checked={sync}
          onCheckedChange={setSync}
        />
        <Switch label="离线时播放本地内容" />
        <Switch label="远程关机" disabled />
      </Specimen>
      <Specimen label="单选">
        <RadioGroup
          aria-label="播放模式"
          defaultValue="loop"
          options={[
            { value: 'loop', label: '循环播放', description: '内容播完从头开始' },
            { value: 'once', label: '播放一次' },
            { value: 'touch', label: '触摸唤醒', disabled: true },
          ]}
        />
      </Specimen>
    </div>
  )
}

/* ---------- 标签页 ---------- */

function TabsDemo() {
  const counts = useMemo(() => {
    const by = (k: Device['status']) => devices.filter((d) => d.status === k).length
    return {
      all: devices.length,
      online: by('online'),
      warning: by('warning') + by('fault'),
      offline: by('offline'),
    }
  }, [])
  return (
    <Specimen>
      <Tabs
        aria-label="设备筛选"
        items={[
          {
            value: 'all',
            label: '全部',
            count: counts.all,
            content: <p className="text-body text-text-secondary">三个项目的全部终端。</p>,
          },
          {
            value: 'online',
            label: '在线',
            count: counts.online,
            content: <p className="text-body text-text-secondary">最近 5 分钟内有心跳的终端。</p>,
          },
          {
            value: 'warning',
            label: '告警',
            count: counts.warning,
            content: (
              <p className="text-body text-text-secondary">温度过高、屏幕异常或存储将满。</p>
            ),
          },
          {
            value: 'offline',
            label: '离线',
            count: counts.offline,
            content: <p className="text-body text-text-secondary">超过 5 分钟没有心跳。</p>,
          },
        ]}
      />
    </Specimen>
  )
}

/* ---------- 浮层 ---------- */

const MENU_ITEMS = [
  { label: '编辑点位', icon: <Pencil {...icon} aria-hidden />, shortcut: ['E'] },
  { label: '复制点位', icon: <Copy {...icon} aria-hidden />, shortcut: ['mod', 'D'] },
  { label: '在平面图中定位', icon: <MapPin {...icon} aria-hidden /> },
  { type: 'separator' as const },
  { label: '删除点位', icon: <Trash2 {...icon} aria-hidden />, danger: true },
]

function Overlays() {
  const [dialog, setDialog] = useState(false)
  const [sheet, setSheet] = useState(false)
  return (
    <div className="grid gap-4 desktop:grid-cols-3">
      <Specimen label="交互（点按钮或用键盘打开）" className="desktop:col-span-2">
        <div className="flex flex-wrap items-center gap-3">
          <Tooltip content="复制设备码">
            <Button variant="secondary">提示</Button>
          </Tooltip>
          <Popover
            title="筛选设备"
            trigger={
              <Button variant="secondary" leading={<SlidersHorizontal {...icon} aria-hidden />}>
                弹出面板
              </Button>
            }
          >
            <div className="flex flex-col gap-3">
              <Checkbox label="只看告警" />
              <Checkbox label="包含离线超过 7 天的设备" />
            </div>
          </Popover>
          <Menu
            aria-label="点位操作"
            trigger={
              <Button variant="secondary" trailing={<Ellipsis {...icon} aria-hidden />}>
                菜单
              </Button>
            }
            items={MENU_ITEMS}
          />
          <Button variant="secondary" onClick={() => setDialog(true)}>
            对话框
          </Button>
          <Button variant="secondary" onClick={() => setSheet(true)}>
            属性面板
          </Button>
        </div>
        <ContextMenu
          aria-label="点位操作"
          items={MENU_ITEMS}
          className="flex h-24 items-center justify-center rounded-control border border-dashed border-line-strong text-small text-text-muted"
        >
          在这里点右键（或长按）打开右键菜单
        </ContextMenu>
        <Dialog
          open={dialog}
          onOpenChange={setDialog}
          title="删除 B2-东出口？"
          description="终端会在下次同步时移除这个点位，相关讲解内容保留在内容库。"
          footer={
            <>
              <DialogClose asChild>
                <Button variant="ghost">取消</Button>
              </DialogClose>
              <Button variant="danger" onClick={() => setDialog(false)}>
                删除
              </Button>
            </>
          }
        />
        <Sheet
          open={sheet}
          onOpenChange={setSheet}
          title="B2-东出口"
          description="常德高铁站 · 竖屏 55 寸"
          footer={
            <>
              <Button variant="ghost" onClick={() => setSheet(false)}>
                取消
              </Button>
              <Button variant="primary" onClick={() => setSheet(false)}>
                保存
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <Field label="点位名称">
              <Input defaultValue="B2-东出口" />
            </Field>
            <Field label="朝向">
              <Select
                defaultValue="n"
                options={[
                  { value: 'n', label: '朝北（面向出站口）' },
                  { value: 's', label: '朝南' },
                ]}
              />
            </Field>
            <Switch label="夜间自动降低亮度" defaultChecked />
          </div>
        </Sheet>
      </Specimen>
      <Specimen label="浮层样张（静态）">
        <div className="flex flex-col items-start gap-4">
          <div className="rounded-tag bg-surface-inverse px-2 py-1 text-caption text-text-inverse">
            复制设备码
          </div>
          <div className={cx(menuPanel, 'w-full')}>
            {MENU_ITEMS.map((m, i) =>
              m.type === 'separator' ? (
                <div key={i} className="-mx-1 my-1 h-px bg-line-hairline" />
              ) : (
                <div
                  key={m.label}
                  data-highlighted={i === 0 ? '' : undefined}
                  className={cx(
                    menuItem,
                    m.danger && 'text-status-danger [&_svg]:text-status-danger',
                  )}
                >
                  {m.icon}
                  <span className="truncate">{m.label}</span>
                  {m.shortcut && <Kbd keys={m.shortcut} className="ml-auto pl-4" />}
                </div>
              ),
            )}
          </div>
          <div className={cx(floatingSurface, 'w-full rounded-panel p-4')}>
            <p className="text-body font-medium text-text-primary">筛选设备</p>
            <p className="text-small text-text-secondary">弹出面板：圆角 16，内边距 16</p>
          </div>
        </div>
      </Specimen>
    </div>
  )
}

/* ---------- 通知 ---------- */

function Toasts() {
  const { toast } = useToast()
  const [count, setCount] = useState(12)
  return (
    <div className="grid gap-4 tablet:grid-cols-2">
      <Specimen label="触发">
        <p className="text-body text-text-secondary">
          柳叶湖景区剩余点位 <span className="font-mono text-text-primary">{count}</span> 个
        </p>
        <div className="flex flex-wrap gap-3">
          <Button
            variant="secondary"
            leading={<Trash2 {...icon} aria-hidden />}
            disabled={count < 3}
            onClick={() => {
              setCount((c) => c - 3)
              toast({
                title: '已删除 3 个点位',
                description: '终端会在下次同步时移除',
                tone: 'success',
                onUndo: () => setCount((c) => c + 3),
              })
            }}
          >
            删除 3 个点位
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              toast({
                title: '同步失败',
                description: 'B2-东出口 离线，恢复后自动重试',
                tone: 'danger',
              })
            }
          >
            同步失败
          </Button>
        </div>
      </Specimen>
      <Specimen label="样张（静态）">
        <ToastCard
          static
          item={{
            title: '已删除 3 个点位',
            description: '终端会在下次同步时移除',
            tone: 'success',
            onUndo: () => {},
          }}
          onDismiss={() => {}}
        />
        <ToastCard
          static
          item={{ title: '内容已提交审核', tone: 'neutral' }}
          onDismiss={() => {}}
        />
      </Specimen>
    </div>
  )
}

/* ---------- 表格 ---------- */

const columns: Column<Device>[] = [
  { key: 'spot', header: '设备位', cell: (d) => d.spot, grow: 2, mobile: 'title' },
  { key: 'project', header: '项目', cell: (d) => d.project, grow: 1.4 },
  { key: 'code', header: '设备码', cell: (d) => d.code, mono: true, grow: 1.2 },
  { key: 'status', header: '状态', cell: (d) => <Status kind={d.status} />, mobile: 'trailing' },
  { key: 'seen', header: '最后在线', cell: (d) => d.lastSeen, grow: 1.2 },
  { key: 'version', header: '版本', cell: (d) => d.version, mono: true, align: 'end', grow: 0.6 },
]

function TableDemo() {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(['dev-2', 'dev-3']))
  const [open, setOpen] = useState<Device | null>(null)
  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-(--zj-control-md) flex-wrap items-center gap-3">
        <p className="text-body text-text-secondary">
          共 <span className="font-mono text-text-primary">{devices.length}</span> 台
          {selected.size > 0 && (
            <>
              ，已选 <span className="font-mono text-accent-primary">{selected.size}</span> 台
            </>
          )}
        </p>
        {selected.size > 0 && (
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="secondary" leading={<RefreshCw {...icon} aria-hidden />}>
              重启
            </Button>
            <Button size="sm" variant="secondary" leading={<Download {...icon} aria-hidden />}>
              导出
            </Button>
          </div>
        )}
      </div>
      <DataTable
        aria-label="设备列表"
        rows={devices}
        columns={columns}
        getRowId={(d) => d.id}
        selectable
        selected={selected}
        onSelectedChange={setSelected}
        onRowOpen={setOpen}
      />
      <p className="text-small text-text-muted">
        <Kbd keys={['up']} /> <Kbd keys={['down']} /> 移动，
        <Kbd keys={['space']} /> 选中，
        <Kbd keys={['shift', 'down']} /> 扩选，
        <Kbd keys={['enter']} /> 打开属性面板。手机宽度自动变成卡片列表。
      </p>
      <Sheet
        open={open !== null}
        onOpenChange={(o) => !o && setOpen(null)}
        title={open?.spot ?? ''}
        description={open?.project}
      >
        {open && (
          <dl className="grid grid-cols-3 gap-y-3 text-body">
            <dt className="text-text-muted">设备码</dt>
            <dd className="col-span-2 font-mono">{open.code}</dd>
            <dt className="text-text-muted">状态</dt>
            <dd className="col-span-2">
              <Status kind={open.status} />
            </dd>
            <dt className="text-text-muted">最后在线</dt>
            <dd className="col-span-2">{open.lastSeen}</dd>
            <dt className="text-text-muted">内容版本</dt>
            <dd className="col-span-2 font-mono">{open.version}</dd>
          </dl>
        )}
      </Sheet>
    </div>
  )
}

/* ---------- 状态与反馈 ---------- */

function Feedback() {
  return (
    <div className="grid gap-4 desktop:grid-cols-3">
      <Specimen label="空状态：说明 + 下一步" className="desktop:col-span-2">
        <EmptyState
          icon={<MapPin {...iconLg} aria-hidden />}
          title="这个项目还没有导览点位"
          description="先导入平面图，再在图上放置点位；每个点位可以绑定一台终端和一组讲解内容。"
          action={
            <Button variant="primary" leading={<Plus {...icon} aria-hidden />}>
              新建点位
            </Button>
          }
          secondaryAction={<Button variant="ghost">导入平面图</Button>}
        />
      </Specimen>
      <Specimen label="加载占位">
        <SkeletonList rows={3} />
        <Skeleton shape="block" className="h-16 w-full" />
      </Specimen>
      <Specimen label="头像">
        <ul className="flex flex-col gap-3">
          {people.map((p, i) => (
            <li key={p.name} className="flex items-center gap-3">
              <Avatar name={p.name} size={i === 0 ? 'lg' : 'md'} />
              <span className="flex flex-col">
                <span className="text-body text-text-primary">{p.name}</span>
                <span className="text-small text-text-muted">{p.role}</span>
              </span>
            </li>
          ))}
        </ul>
      </Specimen>
      <Specimen label="徽标与状态">
        <div className="flex flex-wrap gap-2">
          <Badge>草稿</Badge>
          <Badge tone="warning">待审核</Badge>
          <Badge tone="success">已发布</Badge>
          <Badge tone="accent">待发布 3</Badge>
          <Badge tone="danger">已过期</Badge>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <Status kind="online" />
          <Status kind="warning" label="告警 2" />
          <Status kind="fault" />
          <Status kind="offline" label="离线 3 小时" />
        </div>
      </Specimen>
      <Specimen label="关键数字与键帽">
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-display text-accent-primary">96.4%</span>
          <span className="text-small text-text-muted">在线率，较上周 +1.2%</span>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-small text-text-secondary">
          <span className="inline-flex items-center gap-2">
            命令面板 <Kbd keys={['mod', 'K']} />
          </span>
          <span className="inline-flex items-center gap-2">
            保存 <Kbd keys={['mod', 'S']} />
          </span>
          <Meta>Esc 关闭</Meta>
        </div>
      </Specimen>
    </div>
  )
}

export function Components({ onOpenPalette }: { onOpenPalette: () => void }) {
  return (
    <>
      <Section
        id="button"
        title="按钮"
        description="主操作墨底白字；朱砂只给发布。悬停改变面明度，按下缩到 0.98。"
      >
        <Buttons />
      </Section>
      <Section
        id="form"
        title="表单"
        description="标签、说明与错误自动关联；错误同时用图标和文字表达。"
      >
        <Forms />
      </Section>
      <Section
        id="toggle"
        title="选择与开关"
        description="立即生效的设置用开关，需要保存的用复选框。"
      >
        <Toggles />
      </Section>
      <Section id="tabs" title="标签页" description="选中指示是一条朱砂细线，在标签之间滑动。">
        <TabsDemo />
      </Section>
      <Section
        id="overlay"
        title="浮层"
        description="提示、弹出面板、菜单、右键菜单、对话框与属性面板；全部可用键盘操作，Esc 关闭。"
      >
        <Overlays />
      </Section>
      <Section id="toast" title="通知" description="删除类操作给撤销，而不是先弹确认。">
        <Toasts />
      </Section>
      <Section id="table" title="表格" description="只生成看得见的行，几千台设备也不卡。">
        <TableDemo />
      </Section>
      <Section id="feedback" title="状态与反馈">
        <Feedback />
      </Section>
      <Section id="palette" title="命令面板" description="任何页面按 ⌘K（Windows 上 Ctrl+K）打开。">
        <Specimen>
          <button
            type="button"
            onClick={onOpenPalette}
            className="flex h-(--zj-control-lg) w-full max-w-(--zj-layout-palette) items-center gap-3 rounded-control border border-line-hairline bg-surface-raised px-3 text-body text-text-muted transition-colors hover:border-line-strong outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            <Search {...icon} aria-hidden />
            <span className="flex-1 text-left">搜索项目、点位、设备或命令</span>
            <Kbd keys={['mod', 'K']} />
          </button>
        </Specimen>
      </Section>
    </>
  )
}
