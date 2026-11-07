import { Link } from '@tanstack/react-router'
import {
  Avatar,
  type Command,
  CommandPalette,
  cx,
  focusRing,
  IconButton,
  icon,
  iconLg,
  Kbd,
  Menu,
  Tooltip,
  useBreakpoint,
  useCommandPaletteHotkey,
} from '@zhijing/ui'
import {
  Bell,
  ChartLine,
  ChevronsUpDown,
  Cpu,
  Ellipsis,
  FileText,
  FolderKanban,
  LayoutDashboard,
  MapPinned,
  Moon,
  Search,
  Send,
  Settings,
  Sun,
} from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { updateSettings } from '../settings.ts'
import { devices, projects } from './data.ts'

export type PreviewModule =
  | 'home'
  | 'project'
  | 'space'
  | 'content'
  | 'device'
  | 'release'
  | 'insight'
  | 'settings'

interface NavDef {
  id: PreviewModule
  label: string
  short?: string
  icon: typeof LayoutDashboard
  to?: '/_preview' | '/_preview/devices'
  count?: number
}

const NAV: readonly NavDef[] = [
  { id: 'home', label: '工作台', icon: LayoutDashboard, to: '/_preview' },
  { id: 'project', label: '项目', icon: FolderKanban },
  { id: 'space', label: '空间与点位', short: '空间', icon: MapPinned },
  { id: 'content', label: '内容', icon: FileText },
  { id: 'device', label: '设备', icon: Cpu, to: '/_preview/devices' },
  { id: 'release', label: '发布', icon: Send, count: 3 },
  { id: 'insight', label: '数据', icon: ChartLine },
]
const SETTINGS: NavDef = { id: 'settings', label: '设置', icon: Settings }

/** 手机底部：5 个常用入口 + 更多 */
const MOBILE: readonly PreviewModule[] = ['home', 'project', 'device', 'content', 'release']

function NavLink({
  def,
  current,
  className,
  children,
  label,
}: {
  def: NavDef
  current: boolean
  className: string
  children: ReactNode
  label?: string
}) {
  const props = {
    'aria-current': current ? ('page' as const) : undefined,
    'aria-label': label,
    className: cx(focusRing, className),
  }
  return def.to ? (
    // 开发期路由是条件注册的，不在类型化路由树里，这里按 '/' 收窄类型
    <Link to={def.to as '/'} {...props}>
      {children}
    </Link>
  ) : (
    <button type="button" {...props}>
      {children}
    </button>
  )
}

function SideItem({ def, current, rail }: { def: NavDef; current: boolean; rail: boolean }) {
  const Icon = def.icon
  const link = (
    <NavLink
      def={def}
      current={current}
      label={rail ? def.label : undefined}
      className={cx(
        'relative flex items-center gap-3 rounded-control text-body transition-colors',
        rail ? 'size-(--zj-control-lg) justify-center' : 'h-(--zj-control-sm) w-full px-3',
        current
          ? 'bg-(--zj-nav-item-selected-bg) text-(--zj-nav-item-selected-fg)'
          : 'text-(--zj-nav-item-fg) hover:bg-surface-hover hover:text-text-primary',
      )}
    >
      {current && (
        <span
          aria-hidden
          className="absolute inset-y-2 left-0 border-l-2 border-(--zj-nav-item-selected-indicator)"
        />
      )}
      <Icon {...(rail ? iconLg : icon)} aria-hidden className="shrink-0" />
      {!rail && <span className="min-w-0 flex-1 truncate text-left">{def.label}</span>}
      {!rail && def.count !== undefined && (
        <span className="text-caption tabular-nums text-text-muted">{def.count}</span>
      )}
    </NavLink>
  )
  return rail ? (
    <Tooltip content={def.label} side="right">
      {link}
    </Tooltip>
  ) : (
    link
  )
}

/** 品牌标：一枚方印，取"印章"意象，与朱砂同源但只用墨色 */
function Mark() {
  return (
    <span
      aria-hidden
      className="inline-flex size-6 items-center justify-center rounded-tag bg-surface-inverse text-caption font-medium text-text-inverse"
    >
      径
    </span>
  )
}

function Sidebar({ current, rail }: { current: PreviewModule; rail: boolean }) {
  return (
    <nav
      aria-label="主导航"
      className={cx(
        'flex shrink-0 flex-col border-r border-line-hairline bg-(--zj-nav-bg)',
        rail ? 'w-(--zj-layout-rail) items-center' : 'w-(--zj-layout-sidebar)',
      )}
    >
      <div
        className={cx(
          'flex h-(--zj-layout-topbar) shrink-0 items-center gap-2',
          rail ? 'justify-center' : 'px-6',
        )}
      >
        <Mark />
        {!rail && <span className="text-body-large font-medium text-text-primary">知径</span>}
      </div>
      <div className={cx('flex flex-1 flex-col gap-1', rail ? 'items-center px-2' : 'px-3')}>
        {NAV.map((d) => (
          <SideItem key={d.id} def={d} current={d.id === current} rail={rail} />
        ))}
      </div>
      <div
        className={cx(
          'flex flex-col gap-3 border-t border-line-hairline py-3',
          rail ? 'items-center px-2' : 'px-3',
        )}
      >
        <SideItem def={SETTINGS} current={current === 'settings'} rail={rail} />
        {!rail && (
          <div className="flex flex-col gap-1 px-3 pb-1">
            <p className="truncate text-small text-text-secondary">伟达智慧标识</p>
            <p className="text-caption text-text-muted">
              设备授权 <span className="tabular-nums">134 / 200</span>
            </p>
          </div>
        )}
      </div>
    </nav>
  )
}

function BottomNav({ current }: { current: PreviewModule }) {
  return (
    <nav
      aria-label="主导航"
      className="grid h-(--zj-layout-bottom-nav) shrink-0 grid-cols-6 border-t border-line-hairline bg-(--zj-nav-bg)"
    >
      {MOBILE.map((id) => {
        const def = NAV.find((n) => n.id === id)
        if (!def) return null
        const Icon = def.icon
        const selected = id === current
        return (
          <NavLink
            key={id}
            def={def}
            current={selected}
            className={cx(
              'flex flex-col items-center justify-center gap-1 text-caption transition-colors',
              selected ? 'text-accent-primary' : 'text-text-muted hover:text-text-primary',
            )}
          >
            <Icon {...iconLg} aria-hidden />
            {def.short ?? def.label}
          </NavLink>
        )
      })}
      <button
        type="button"
        className={cx(
          focusRing,
          'flex flex-col items-center justify-center gap-1 text-caption text-text-muted transition-colors hover:text-text-primary',
        )}
      >
        <Ellipsis {...iconLg} aria-hidden />
        更多
      </button>
    </nav>
  )
}

function ProjectSwitcher({ compact }: { compact: boolean }) {
  const [value, setValue] = useState('全部项目')
  return (
    <Menu
      aria-label="切换项目"
      items={[
        { type: 'label', label: '项目' },
        { label: '全部项目', onSelect: () => setValue('全部项目') },
        ...projects.map((p) => ({ label: p.name, onSelect: () => setValue(p.name) })),
      ]}
      trigger={
        <button
          type="button"
          className={cx(
            focusRing,
            'inline-flex h-(--zj-control-sm) min-w-0 items-center gap-2 rounded-control px-2 text-body font-medium text-text-primary transition-colors hover:bg-surface-hover',
          )}
        >
          <span className="truncate">{value}</span>
          {!compact && <span className="text-small tabular-nums text-text-muted">134</span>}
          <ChevronsUpDown {...icon} aria-hidden className="shrink-0 text-text-muted" />
        </button>
      }
    />
  )
}

export function PreviewShell({
  current,
  children,
}: {
  current: PreviewModule
  children: ReactNode
}) {
  const bp = useBreakpoint()
  const [palette, setPalette] = useState(false)
  useCommandPaletteHotkey(() => setPalette((o) => !o))

  const commands = useMemo<Command[]>(
    () => [
      ...projects.map((p) => ({
        id: `p-${p.id}`,
        group: '项目',
        label: p.name,
        icon: <FolderKanban {...icon} aria-hidden />,
        meta: `${p.devices} 台设备`,
        onSelect: () => {},
      })),
      ...devices.slice(0, 4).map((d) => ({
        id: d.id,
        group: '设备',
        label: d.spot,
        icon: <Cpu {...icon} aria-hidden />,
        keywords: [d.code, d.project],
        meta: d.code,
        onSelect: () => {},
      })),
      {
        id: 's-light',
        group: '设置',
        label: '切换到浅色主题',
        icon: <Sun {...icon} aria-hidden />,
        onSelect: () => updateSettings({ theme: 'light' }),
      },
      {
        id: 's-dark',
        group: '设置',
        label: '切换到深色主题',
        icon: <Moon {...icon} aria-hidden />,
        onSelect: () => updateSettings({ theme: 'dark' }),
      },
    ],
    [],
  )

  const mobile = bp === 'mobile'

  return (
    <div data-testid="zj-admin-preview" className="flex h-dvh overflow-hidden bg-surface-page">
      {!mobile && <Sidebar current={current} rail={bp === 'tablet'} />}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-(--zj-layout-topbar) shrink-0 items-center gap-2 border-b border-line-hairline px-4 tablet:gap-3 tablet:px-6">
          {mobile && <Mark />}
          <ProjectSwitcher compact={mobile} />
          {!mobile && (
            <button
              type="button"
              onClick={() => setPalette(true)}
              className={cx(
                focusRing,
                'ml-2 inline-flex h-(--zj-control-sm) w-(--zj-layout-popover) items-center gap-2 rounded-control border border-line-hairline bg-surface-card px-3 text-small text-text-muted transition-colors hover:border-line-strong',
              )}
            >
              <Search {...icon} aria-hidden />
              <span className="flex-1 text-left">搜索项目、设备、内容</span>
              <Kbd keys={['mod', 'K']} />
            </button>
          )}
          <div className="ml-auto flex items-center gap-1">
            {mobile && (
              <IconButton label="搜索" size="sm" onClick={() => setPalette(true)}>
                <Search {...icon} aria-hidden />
              </IconButton>
            )}
            <span className="relative inline-flex">
              <IconButton label="通知，6 条未读" size="sm">
                <Bell {...icon} aria-hidden />
              </IconButton>
              <span
                aria-hidden
                className="pointer-events-none absolute top-1 right-1 size-2 rounded-round border-2 border-surface-page bg-accent-primary"
              />
            </span>
            <Menu
              aria-label="账户"
              align="end"
              items={[
                { type: 'label', label: '范辉鸿 · 平台管理员' },
                {
                  label: '浅色主题',
                  icon: <Sun {...icon} aria-hidden />,
                  onSelect: () => updateSettings({ theme: 'light' }),
                },
                {
                  label: '深色主题',
                  icon: <Moon {...icon} aria-hidden />,
                  onSelect: () => updateSettings({ theme: 'dark' }),
                },
                { type: 'separator' },
                { label: '退出登录' },
              ]}
              trigger={
                <button
                  type="button"
                  aria-label="账户菜单"
                  className={cx(focusRing, 'ml-1 rounded-round')}
                >
                  <Avatar name="范辉鸿" size="md" />
                </button>
              }
            />
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
        {mobile && <BottomNav current={current} />}
      </div>
      <CommandPalette commands={commands} open={palette} onOpenChange={setPalette} />
    </div>
  )
}
