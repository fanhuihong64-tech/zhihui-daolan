import { QueryClientProvider } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { Logo, LogoMark } from '@zhijing/icons'
import {
  Avatar,
  Button,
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
  ArrowLeftRight,
  Bell,
  ChartLine,
  ChevronsUpDown,
  Cpu,
  Ellipsis,
  FileText,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  MapPinned,
  Moon,
  Search,
  Send,
  Settings,
  Sun,
} from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { queryClient } from '../api/client.ts'
import { useDevices } from '../api/queries.ts'
import {
  can,
  RequireSession,
  useLogout,
  usePreview,
  useSession,
  useSwitchTenant,
} from '../auth/session.tsx'
import { updateSettings } from '../settings.ts'
import { useCurrentProject } from './current-project.ts'
import { setCurrentProjectId } from './project-store.ts'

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
  to?: '/_preview' | '/_preview/devices' | '/_preview/space' | '/_preview/settings/members'
}

const NAV: readonly NavDef[] = [
  { id: 'home', label: '工作台', icon: LayoutDashboard, to: '/_preview' },
  { id: 'project', label: '项目', icon: FolderKanban },
  { id: 'space', label: '空间与点位', short: '空间', icon: MapPinned, to: '/_preview/space' },
  { id: 'content', label: '内容', icon: FileText },
  { id: 'device', label: '设备', icon: Cpu, to: '/_preview/devices' },
  { id: 'release', label: '发布', icon: Send },
  { id: 'insight', label: '数据', icon: ChartLine },
]
const SETTINGS: NavDef = {
  id: 'settings',
  label: '设置',
  icon: Settings,
  to: '/_preview/settings/members',
}

/** 手机底部：5 个常用入口 + 更多 */
const MOBILE: readonly PreviewModule[] = ['home', 'space', 'device', 'content', 'release']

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

function Sidebar({ current, rail }: { current: PreviewModule; rail: boolean }) {
  const session = useSession()
  const showSettings =
    can(session, 'identity.member.read') ||
    can(session, 'identity.role.read') ||
    can(session, 'identity.audit.read')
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
        {rail ? (
          <LogoMark title="知径" className="size-8" />
        ) : (
          <Logo variant="inline" title="知径" className="h-6 w-auto" />
        )}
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
        {showSettings && <SideItem def={SETTINGS} current={current === 'settings'} rail={rail} />}
        {!rail && (
          <div className="flex flex-col gap-1 px-3 pb-1">
            <p className="truncate text-small text-text-secondary">{session.tenant.name}</p>
            <p className="truncate text-caption text-text-muted">{session.role.name}</p>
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
  const { project, projects, isPending, error, refetch } = useCurrentProject()
  // 加载失败和"真的没有项目"要分开说：以前请求失败也显示"还没有项目"，会被当成数据丢了
  const label = project?.name ?? (isPending ? '加载项目…' : error ? '项目加载失败' : '还没有项目')
  return (
    <Menu
      aria-label="切换项目"
      items={[
        { type: 'label', label: projects.length ? `项目 ${projects.length}` : '项目' },
        ...projects.map((p) => ({ label: p.name, onSelect: () => setCurrentProjectId(p.id) })),
        ...(error && !projects.length ? [{ label: '重新加载项目', onSelect: refetch }] : []),
      ]}
      trigger={
        <button
          type="button"
          className={cx(
            focusRing,
            'inline-flex h-(--zj-control-sm) min-w-0 items-center gap-2 rounded-control px-2 text-body font-medium text-text-primary transition-colors hover:bg-surface-hover',
          )}
        >
          <span className="truncate">{label}</span>
          {!compact && project && (
            <span className="font-mono text-small text-text-muted">{project.code}</span>
          )}
          <ChevronsUpDown {...icon} aria-hidden className="shrink-0 text-text-muted" />
        </button>
      }
    />
  )
}

/**
 * 样张页的数据层：数据全部来自知径 API，TanStack Query 缓存是模块级单例，跨页面共享。
 * 所有页面都要登录（开发环境也一样），未登录跳到 /login。
 */
export function withPreviewData(Page: () => ReactNode) {
  return function PreviewPage() {
    return (
      <QueryClientProvider client={queryClient}>
        <RequireSession>
          <Page />
        </RequireSession>
      </QueryClientProvider>
    )
  }
}

/** 角色视角预览中：顶部一条说明与退出入口（预览期间所有写操作都会被服务端拒绝） */
function PreviewBanner() {
  const session = useSession()
  const { stop } = usePreview()
  if (!session.preview) return null
  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-3 border-b border-line-hairline bg-surface-raised px-4 py-2 text-small text-text-secondary tablet:px-6"
    >
      <span className="min-w-0 flex-1 truncate">
        正在以「{session.preview.name}」的视角查看，只读
      </span>
      <Button size="sm" variant="secondary" loading={stop.isPending} onClick={() => stop.mutate()}>
        退出预览
      </Button>
    </div>
  )
}

function AccountMenu() {
  const session = useSession()
  const logout = useLogout()
  const switchTenant = useSwitchTenant()
  const others = session.tenants.filter((t) => t.id !== session.tenant.id)
  return (
    <Menu
      aria-label="账户"
      align="end"
      items={[
        { type: 'label', label: session.user.displayName },
        { type: 'label', label: `${session.tenant.name} · ${session.role.name}` },
        ...(others.length
          ? [
              { type: 'separator' as const },
              { type: 'label' as const, label: '切换单位' },
              ...others.map((t) => ({
                label: t.name,
                icon: <ArrowLeftRight {...icon} aria-hidden />,
                onSelect: () => switchTenant.mutate(t.id),
              })),
            ]
          : []),
        { type: 'separator' },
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
        {
          label: '退出登录',
          icon: <LogOut {...icon} aria-hidden />,
          onSelect: () => logout.mutate(),
        },
      ]}
      trigger={
        <button
          type="button"
          aria-label={`账户菜单：${session.user.displayName}`}
          className={cx(focusRing, 'ml-1 rounded-round')}
        >
          <Avatar name={session.user.displayName} size="md" />
        </button>
      }
    />
  )
}

/** 后台样张外壳（页面须经 withPreviewData 包裹） */
export function PreviewShell({
  current,
  children,
}: {
  current: PreviewModule
  children: ReactNode
}) {
  const bp = useBreakpoint()
  const navigate = useNavigate()
  const { project, projects } = useCurrentProject()
  const devices = useDevices(project?.id).data
  const [palette, setPalette] = useState(false)
  useCommandPaletteHotkey(() => setPalette((o) => !o))

  const commands = useMemo<Command[]>(
    () => [
      ...projects.map((p) => ({
        id: `p-${p.id}`,
        group: '项目',
        label: p.name,
        icon: <FolderKanban {...icon} aria-hidden />,
        meta: p.code,
        onSelect: () => setCurrentProjectId(p.id),
      })),
      ...(devices ?? []).map((d) => ({
        id: `d-${d.id}`,
        group: '设备',
        label: d.name,
        icon: <Cpu {...icon} aria-hidden />,
        keywords: [d.assetTag ?? '', d.serialNumber ?? ''],
        meta: d.assetTag ?? undefined,
        // 开发期路由是条件注册的，不在类型化路由树里，这里按 '/' 收窄类型
        onSelect: () =>
          void navigate({ to: '/_preview/devices' as '/', search: { device: d.id } as never }),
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
    [projects, devices, navigate],
  )

  const mobile = bp === 'mobile'

  return (
    <div data-testid="zj-admin-preview" className="flex h-dvh overflow-hidden bg-surface-page">
      {!mobile && <Sidebar current={current} rail={bp === 'tablet'} />}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-(--zj-layout-topbar) shrink-0 items-center gap-2 border-b border-line-hairline px-4 tablet:gap-3 tablet:px-6">
          {mobile && <LogoMark title="知径" className="size-6 shrink-0" />}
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
              <span className="flex-1 text-left">搜索项目、设备</span>
              <Kbd keys={['mod', 'K']} />
            </button>
          )}
          <div className="ml-auto flex items-center gap-1">
            {mobile && (
              <IconButton label="搜索" size="sm" onClick={() => setPalette(true)}>
                <Search {...icon} aria-hidden />
              </IconButton>
            )}
            <IconButton label="通知" size="sm">
              <Bell {...icon} aria-hidden />
            </IconButton>
            <AccountMenu />
          </div>
        </header>
        <PreviewBanner />
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
        {mobile && <BottomNav current={current} />}
      </div>
      <CommandPalette commands={commands} open={palette} onOpenChange={setPalette} />
    </div>
  )
}
