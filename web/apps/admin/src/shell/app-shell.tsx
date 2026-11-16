import {
  Link,
  Outlet,
  useMatches,
  useNavigate,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'
import type { Intent, Session } from '@zhijing/contract'
import type { FrecencyStore } from '@zhijing/intent'
import { toUserFacingError } from '@zhijing/sdk'
import {
  Avatar,
  cx,
  focusRing,
  IconButton,
  icon,
  iconLg,
  Kbd,
  Menu,
  Sheet,
  Tooltip,
  useBreakpoint,
  useCommandPaletteHotkey,
  useToast,
} from '@zhijing/ui'
import { ChevronRight, Ellipsis, Leaf, LogOut, Moon, Search, Sun } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { api } from '../api/client.ts'
import { queryClient } from '../api/query-client.ts'
import { deniedSystemRoute, levelTarget } from '../auth/access.ts'
import { sessionKey } from '../auth/apply-session.ts'
import { useLogout, usePreview, useSession } from '../auth/session.tsx'
import { ObjButton } from '../objects/components.tsx'
import { LogoMark } from '../objects/logo-mark.tsx'
import {
  nextTheme,
  resolvedMotion,
  resolvedTheme,
  updateSettings,
  useSettings,
} from '../settings.ts'
import { UploadProvider } from '../upload/UploadTray.tsx'
import { AssistAlert } from './assist-alert.tsx'
import { BUILD, buildLabel } from './build-info.ts'
import { NoProjectLanding, NoSystemAccess } from './layer-states.tsx'
import { LayerSwitch } from './layer-switch.tsx'
import {
  type Access,
  accessOf,
  isPlatformNavId,
  isPlatformSession,
  MOBILE_PLATFORM,
  MOBILE_PRIMARY,
  MOBILE_SYSTEM,
  type ModuleId,
  moduleLayer,
  NAV_INTENTS,
  type NavDef,
  navForLayer,
  SETTINGS_NAV,
  settingsEntry,
  splitMobileNav,
  visibleNav,
} from './nav.ts'
import { NotificationBell, NotificationDrawer, useMarkRead } from './notifications.tsx'
import { useIntentContext } from './palette/context.ts'
import { execute } from './palette/execute.ts'
import { IntentPalette, loadIntentEngine } from './palette/intent-palette.tsx'
import { pushRecent, setProjectScope, useCurrentProject, useSwitchProject } from './project.ts'
import { useRealtime } from './realtime.ts'
import { UnitBar } from './unit-bar.tsx'

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    /** 面包屑：模块名 + 页面名 */
    crumbs?: readonly string[]
    module?: ModuleId
  }
}

/** 当前路由的模块与面包屑（来自路由的 staticData） */
function useRouteMeta(): { module: ModuleId; crumbs: readonly string[] } {
  const matches = useMatches()
  const leaf = [...matches].reverse().find((m) => m.staticData?.module)
  return { module: leaf?.staticData.module ?? 'home', crumbs: leaf?.staticData.crumbs ?? [] }
}

/** 站内跳转：保留当前项目 p */
function NavLink({
  def,
  current,
  className,
  children,
  label,
  access,
}: {
  def: NavDef
  current: boolean
  className: string
  children: ReactNode
  label?: string | undefined
  access: Access
}) {
  if (access.state === 'denied') {
    return (
      <Tooltip content={access.reason} side="right">
        <button
          type="button"
          aria-disabled
          aria-label={label ? `${label}（无权限）` : undefined}
          className={cx(focusRing, className, 'cursor-not-allowed opacity-50')}
        >
          {children}
        </button>
      </Tooltip>
    )
  }
  return (
    <Link
      to={def.to as never}
      search={((prev: Record<string, unknown>) => ({ p: prev.p })) as never}
      aria-current={current ? 'page' : undefined}
      aria-label={label}
      className={cx(focusRing, className)}
    >
      {children}
    </Link>
  )
}

function SideItem({
  def,
  current,
  rail,
  access,
  child = false,
}: {
  def: NavDef
  current: boolean
  rail: boolean
  access: Access
  /** 挂在上一个入口下的子项（缩进、小一号字） */
  child?: boolean
}) {
  const Icon = def.icon
  const link = (
    <NavLink
      def={def}
      current={current}
      access={access}
      label={rail ? def.label : undefined}
      className={cx('zj-obj-nav', rail && 'zj-obj-nav--rail', child && 'zj-obj-nav--child')}
    >
      {(rail || !child) && <Icon {...iconLg} aria-hidden className="zj-obj-nav__icon" />}
      {!rail && <span className="zj-obj-nav__label">{def.label}</span>}
    </NavLink>
  )
  return rail && access.state === 'ok' ? (
    <Tooltip content={def.label} side="right">
      {link}
    </Tooltip>
  ) : (
    link
  )
}

function Sidebar({ module, rail }: { module: ModuleId; rail: boolean }) {
  const session = useSession()
  const nav = navForLayer(session)
  const settings = settingsEntry(session)
  const items = visibleNav(session, nav.items)
  const path = useRouterState({ select: (s) => s.location.pathname })
  const showSettings = nav.system && settings.access.state === 'ok'
  return (
    <nav aria-label="主导航" className={cx('zj-sidebar', rail && 'zj-sidebar--rail')}>
      <div className={cx('zj-sidebar__brand', rail && 'zj-sidebar__brand--rail')}>
        <LogoMark className="zj-sidebar__logo" />
        {!rail && <span className="zj-sidebar__brand-name">知径</span>}
      </div>
      <div className="zj-sidebar__layer">
        <LayerSwitch rail={rail} />
      </div>
      <div className="zj-sidebar__nav">
        {items.map((d) => (
          <SideItem
            key={d.id}
            def={d}
            current={d.id === module}
            rail={rail}
            access={{ state: 'ok' }}
            child={Boolean(d.parent)}
          />
        ))}
      </div>
      <div className="zj-sidebar__foot">
        {showSettings && (
          <SideItem
            def={
              nav.system && isPlatformSession(session)
                ? { ...settings.def, label: '账号与权限' }
                : settings.def
            }
            current={module === 'settings' && rail}
            rail={rail}
            access={settings.access}
          />
        )}
        {!rail && nav.system && module === 'settings' && (
          <div className="zj-sidebar__subnav">
            {SETTINGS_NAV.map((d) => {
              const access = accessOf(session, d)
              if (access.state !== 'ok') return null
              const current = path.startsWith(d.to)
              return (
                <NavLink
                  key={d.id}
                  def={d}
                  current={current}
                  access={access}
                  className="zj-obj-nav zj-obj-nav--child"
                >
                  <span className="zj-obj-nav__label">{d.label}</span>
                </NavLink>
              )
            })}
          </div>
        )}
        {!rail && (
          <div className="zj-sidebar__person">
            <strong>{session.user.displayName}</strong>
            <span>
              {session.onBehalf && session.platform
                ? session.platform.role.name
                : session.role.name}
            </span>
          </div>
        )}
        <BuildStamp rail={rail} />
      </div>
    </nav>
  )
}

/** 手机底部：5 个常用入口 + 更多（其余模块、设置、主题）；入口按当前层取 */
function BottomNav({
  module,
  onMore,
  blocked,
}: {
  module: ModuleId
  onMore: () => void
  blocked: boolean
}) {
  const session = useSession()
  const nav = navForLayer(session)
  const shown = visibleNav(session, [...nav.items, ...nav.settings])
  const ids = nav.system
    ? isPlatformSession(session)
      ? MOBILE_PLATFORM
      : MOBILE_SYSTEM
    : MOBILE_PRIMARY
  const { primary } = splitMobileNav(shown, ids)
  return (
    <nav
      aria-label="主导航"
      data-testid="zj-bottom-nav"
      className="zj-bottom-nav"
      // 列数随可见入口变化；底部留出全面屏手势条的安全区
      style={{
        gridTemplateColumns: `repeat(${primary.length + 1}, minmax(0, 1fr))`,
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {primary.map((def) => {
        const Icon = def.icon
        const selected = def.id === module
        return (
          <NavLink
            key={def.id}
            def={def}
            current={selected}
            access={accessOf(session, def)}
            className="zj-obj-nav"
          >
            <Icon {...iconLg} aria-hidden />
            {def.short ?? def.label}
          </NavLink>
        )
      })}
      <button
        type="button"
        onClick={onMore}
        className={cx(focusRing, 'zj-obj-nav')}
        aria-current={!blocked && !primary.some((d) => d.id === module) ? 'page' : undefined}
      >
        <Ellipsis {...iconLg} aria-hidden />
        更多
      </button>
    </nav>
  )
}

/**
 * 左下角的后台版本与构建提交（发版后核对线上是不是这一次构建）。窄栏只放短提交，悬停看全。
 */
function BuildStamp({ rail }: { rail: boolean }) {
  const label = buildLabel(BUILD)
  return (
    <p
      data-testid="zj-build-stamp"
      title={label}
      className={cx(
        'truncate font-mono text-caption text-text-muted tabular-nums',
        rail ? 'pt-2 text-center' : 'px-3 pt-1',
      )}
    >
      {rail ? (BUILD.commit ?? BUILD.version) : label}
    </p>
  )
}

function ThemeSwitch() {
  const settings = useSettings()
  const mode = resolvedTheme(settings)
  const next = nextTheme(settings.theme, mode)
  const name = { light: '浅色', sepia: '护眼', dark: '深色' }[mode]
  const nextName = { light: '浅色', sepia: '护眼', dark: '深色' }[next]
  // 形状即用法：太阳＝浅色、叶子＝护眼、月＝深色；一按轮换，不靠文字
  const Glyph = mode === 'sepia' ? Leaf : mode === 'dark' ? Moon : Sun
  const reduced = resolvedMotion(settings) === 'reduce'
  return (
    <IconButton
      label={`主题：${name}，点按切换到${nextName}`}
      size="sm"
      data-testid="zj-theme-switch"
      data-theme-mode={mode}
      data-next-mode={next}
      onClick={() => updateSettings({ theme: next })}
    >
      <span
        key={mode}
        className={cx('zj-theme-switch__glyph', !reduced && 'zj-theme-switch__glyph--turn')}
      >
        <Glyph {...icon} aria-hidden />
      </span>
    </IconButton>
  )
}

function MoreSheet({
  open,
  onOpenChange,
  module,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  module: ModuleId
}) {
  const session = useSession()
  const nav = navForLayer(session)
  const ids = nav.system
    ? isPlatformSession(session)
      ? MOBILE_PLATFORM
      : MOBILE_SYSTEM
    : MOBILE_PRIMARY
  const { rest: navRest } = splitMobileNav(
    visibleNav(session, [...nav.items, ...nav.settings]),
    ids,
  )
  const rest = navRest
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="更多">
      <ul className="flex flex-col gap-1" aria-label="更多入口">
        {rest.map((d) => {
          const Icon = d.icon
          const access = accessOf(session, d)
          return (
            // 点进入口后收起面板（导航本身由链接完成）；置灰项点了不关，便于读原因
            // biome-ignore lint/a11y/useKeyWithClickEvents: 只是冒泡收起，键盘激活链接同样触发 click
            <li key={d.id} onClick={() => access.state === 'ok' && onOpenChange(false)}>
              <NavLink def={d} current={d.id === module} access={access} className="zj-obj-nav">
                <Icon {...icon} aria-hidden className="zj-obj-nav__icon" />
                <span className="zj-obj-nav__label">{d.label}</span>
              </NavLink>
            </li>
          )
        })}
      </ul>
      <p
        data-testid="zj-build-stamp"
        className="mt-4 border-t border-line-hairline pt-4 font-mono text-caption text-text-muted tabular-nums"
      >
        {buildLabel(BUILD)}
      </p>
    </Sheet>
  )
}

function Breadcrumbs({ crumbs }: { crumbs: readonly string[] }) {
  if (crumbs.length === 0) return null
  return (
    <nav aria-label="面包屑" className="flex min-w-0 items-center gap-1 text-small text-text-muted">
      <ChevronRight {...icon} aria-hidden className="shrink-0" />
      <ol className="flex min-w-0 items-center gap-1">
        {crumbs.map((c, i) => (
          <li key={c} className="flex min-w-0 items-center gap-1">
            {i > 0 && <ChevronRight {...icon} aria-hidden className="shrink-0" />}
            <span
              aria-current={i === crumbs.length - 1 ? 'page' : undefined}
              className={cx('truncate', i === crumbs.length - 1 && 'text-text-secondary')}
            >
              {c}
            </span>
          </li>
        ))}
      </ol>
    </nav>
  )
}

function AccountMenu() {
  const session = useSession()
  const logout = useLogout()
  const settings = useSettings()
  return (
    <Menu
      aria-label="账户"
      align="end"
      items={[
        { type: 'label', label: session.user.displayName },
        {
          type: 'label',
          label: session.onBehalf
            ? `${session.tenant.name} · 以平台身份管理`
            : `${session.tenant.name} · ${session.role.name}`,
        },
        { type: 'separator' },
        {
          type: 'submenu',
          label: '主题',
          items: [
            {
              type: 'checkbox',
              label: '跟随系统',
              checked: settings.theme === 'system',
              onCheckedChange: () => updateSettings({ theme: 'system' }),
            },
            {
              type: 'checkbox',
              label: '浅色',
              checked: settings.theme === 'light',
              onCheckedChange: () => updateSettings({ theme: 'light' }),
            },
            {
              type: 'checkbox',
              label: '护眼',
              checked: settings.theme === 'sepia',
              onCheckedChange: () => updateSettings({ theme: 'sepia' }),
            },
            {
              type: 'checkbox',
              label: '深色',
              checked: settings.theme === 'dark',
              onCheckedChange: () => updateSettings({ theme: 'dark' }),
            },
          ],
        },
        {
          type: 'checkbox',
          label: '减弱动效',
          checked: settings.motion === 'reduce',
          onCheckedChange: (v) => updateSettings({ motion: v ? 'reduce' : 'system' }),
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

/** 角色视角预览中：顶部一条说明与退出入口 */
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
      <ObjButton size="sm" disabled={stop.isPending} onPress={() => stop.mutate()}>
        退出预览
      </ObjButton>
    </div>
  )
}

/** 按账号 + 单位存 frecency */
function useFrecency(session: Session): FrecencyStore | undefined {
  const [store, setStore] = useState<FrecencyStore>()
  const key = `zj.frecency.${session.user.id}.${session.tenant.id}`
  useEffect(() => {
    let alive = true
    void loadIntentEngine().then(({ mod }) => {
      if (!alive) return
      setStore(
        new mod.FrecencyStore({
          load: () => {
            try {
              return JSON.parse(localStorage.getItem(key) ?? '[]')
            } catch {
              return []
            }
          },
          save: (entries) => {
            try {
              localStorage.setItem(key, JSON.stringify(entries))
            } catch {}
          },
        }),
      )
    })
    return () => {
      alive = false
    }
  }, [key])
  return store
}

/** 空输入时的建议：可进的页面 + 常用设置（按当前层给，见 navForLayer） */
function useSuggestions(session: Session, projectName: string | undefined): Intent[] {
  return useMemo(() => {
    const out: Intent[] = []
    const nav = (action: string, object: Intent['object'], explanation: string) =>
      out.push({
        action,
        verb: 'open',
        object,
        slots: {},
        confidence: 1,
        explanation,
        sources: ['rules'],
      })
    const layer = navForLayer(session)
    // 平台页面没有对应意图（NAV_INTENTS 只穷举项目与设置模块）
    for (const d of visibleNav(session, layer.items)) {
      const id = d.id
      if (id === 'settings' || isPlatformNavId(id)) continue
      const [action, object] = NAV_INTENTS[id]
      nav(
        action,
        object,
        projectName && d.id !== 'home' && d.id !== 'project'
          ? `${d.label} · ${projectName}`
          : d.label,
      )
    }
    for (const d of layer.settings) {
      const id = d.id
      if (id === 'settings' || isPlatformNavId(id) || accessOf(session, d).state !== 'ok') continue
      const [action, object] = NAV_INTENTS[id]
      nav(action, object, `设置 · ${d.label}`)
    }
    out.push(
      {
        action: 'theme.set',
        verb: 'set',
        object: 'theme',
        slots: { value: 'dark' },
        confidence: 1,
        explanation: '切换到深色主题',
        sources: ['rules'],
      },
      {
        action: 'theme.set',
        verb: 'set',
        object: 'theme',
        slots: { value: 'light' },
        confidence: 1,
        explanation: '切换到浅色主题',
        sources: ['rules'],
      },
      {
        action: 'motion.set',
        verb: 'set',
        object: 'motion',
        slots: { value: 'reduce' },
        confidence: 1,
        explanation: '减弱动效',
        sources: ['rules'],
      },
    )
    return out
  }, [session, projectName])
}

function Shell() {
  const session = useSession()
  const scope = `${session.user.id}.${session.tenant.id}`
  setProjectScope(scope)
  const bp = useBreakpoint()
  const mobile = bp === 'mobile'
  const navigate = useNavigate()
  const { toast } = useToast()
  const { module, crumbs } = useRouteMeta()
  const current = useCurrentProject(scope)
  const switchProject = useSwitchProject(scope)
  const markRead = useMarkRead()
  const path = useRouterState({ select: (s) => s.location.pathname })
  const [palette, setPalette] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [more, setMore] = useState(false)
  useCommandPaletteHotkey(() => setPalette((o) => !o))
  // 实时通道按单位订阅：切换单位后要换一条（旧的那条服务端 30 秒内复核会话时会以「未登录」结束，客户端就跳去登录页）
  useRealtime(true, session.tenant.id)
  const frecency = useFrecency(session)
  const ctx = useIntentContext(session, current, frecency, palette)
  const suggestions = useSuggestions(session, current.project?.name)

  // 层与路由对齐：系统账号在项目层页面（刷新 / 手输网址）→ 回系统首页；
  // 旧会话没有 access 时照旧按平台方 / 客户单位跳。
  const platform = isPlatformSession(session)
  const access = session.access
  const routeLayer = moduleLayer(module)
  const target = levelTarget(session)
  const blocked = deniedSystemRoute(session, routeLayer)
  const platformOnly = module.startsWith('platform') && !isPlatformSession(session)
  const redirecting =
    Boolean(access) &&
    !blocked &&
    ((target.kind === 'system' && routeLayer === 'project') || platformOnly)
  useEffect(() => {
    // 切换单位 / 返回系统时，新会话先写进缓存、紧接着跳路由；这一帧拿到的 session 可能还是旧的。
    // 缓存里已有更新的会话就先不纠偏，等下一帧用新会话再判断——否则「返回系统」回平台总控时，
    // 会用旧的客户单位会话把刚到的 /platform 又打回 /projects。
    const latest = queryClient.getQueryData<Session>(sessionKey)
    if (latest && latest !== session) return
    if (access) {
      const next = levelTarget(session)
      if (next.kind === 'system' && moduleLayer(module) === 'project') {
        void navigate({ to: next.to, search: next.search, replace: true } as never)
        return
      }
      // 客户单位的系统账号打开平台总控的网址：回系统首页；项目管理员由 blocked 落空状态
      if (
        module.startsWith('platform') &&
        !isPlatformSession(session) &&
        !deniedSystemRoute(session, 'system')
      ) {
        void navigate(
          (next.kind === 'empty' ? { to: '/' } : { to: next.to, search: next.search }) as never,
        )
      }
      return
    }
    const inPlatform = module.startsWith('platform')
    if (platform && !inPlatform && module !== 'settings')
      void navigate({ to: '/platform', replace: true } as never)
    else if (!platform && inPlatform) void navigate({ to: '/', replace: true } as never)
  }, [access, session, module, navigate, platform])

  // 当前项目记进"最近使用"
  useEffect(() => {
    if (current.project) pushRecent(scope, current.project.id)
  }, [current.project, scope])

  // 外壳空闲时预取意图引擎，第一次按 ⌘K 不用等
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((fn: () => void) => setTimeout(fn, 1500))
    idle(() => void loadIntentEngine())
  }, [])

  // 外壳预取主要页面分包（R10-3；返工二 P2-4 改排队纪律）：此前外壳挂载
  // 1.5 秒一到就把四页的分包一齐下下来，跟概览自己的数据与分包抢带宽
  // （登录后 143 个请求、最后一个 JS 到 3.7s 才下完）。现在改为：
  // 当前页首屏数据真正回完（react-query isFetching 归零并持续 800ms，
  // 期间有新请求就重新计时——外壳刚挂载、页面查询还没发出的空窗不算数）
  // 之后，再在浏览器空闲时逐个预取（一个下完才下一个），空间页
  // （maplibre 最重）放最后；侧栏 hover/focus 的 intent 预加载框架自带，
  // 照旧叠加。平台会话不预取项目页。
  const router = useRouter()
  useEffect(() => {
    if (platform) return
    let cancelled = false
    let scheduled = false
    let sawFetching = false
    let quietTimer: number | undefined
    let idleId: number | undefined
    const kick = async () => {
      for (const to of ['/devices', '/content', '/release', '/space'] as const) {
        if (cancelled) return
        await router.preloadRoute({ to } as never).catch(() => {})
      }
    }
    const schedule = () => {
      if (cancelled || scheduled) return
      scheduled = true
      unsubscribe()
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(() => void kick(), { timeout: 3000 })
      } else {
        void kick()
      }
    }
    const onCacheEvent = () => {
      if (cancelled || scheduled) return
      if (queryClient.isFetching() > 0) {
        sawFetching = true
        if (quietTimer !== undefined) {
          window.clearTimeout(quietTimer)
          quietTimer = undefined
        }
        return
      }
      if (!sawFetching) return
      if (quietTimer === undefined) {
        quietTimer = window.setTimeout(schedule, 800)
      }
    }
    const unsubscribe = queryClient.getQueryCache().subscribe(onCacheEvent)
    return () => {
      cancelled = true
      unsubscribe()
      if (quietTimer !== undefined) window.clearTimeout(quietTimer)
      if (idleId !== undefined && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId)
      }
    }
  }, [platform, router])

  const run = (intent: Intent) =>
    execute(intent, {
      go: (to, search = {}, projectId) =>
        void navigate({
          to,
          search: ((prev: Record<string, unknown>) => ({
            p: projectId ?? prev.p,
            ...Object.fromEntries(Object.entries(search).filter(([, v]) => v !== undefined)),
          })) as never,
        } as never),
      switchProject,
      openNotifications: () => setDrawer(true),
      markAllRead: () =>
        markRead.mutate(
          {},
          {
            onSuccess: (r) =>
              toast({ title: r.updated ? `已把 ${r.updated} 条通知标为已读` : '没有未读通知' }),
          },
        ),
      setTheme: (theme) => updateSettings({ theme }),
      setMotion: (motion) => updateSettings({ motion }),
      rebootDevice: (deviceId, name, projectId) => {
        api.deviceCommand
          .create(
            { deviceId, kind: 'reboot', params: {} },
            { context: { idempotencyKey: crypto.randomUUID() } },
          )
          .then((c) => {
            toast({
              title: `已向「${name}」下发重启`,
              description:
                c.status === 'queued' ? '设备离线，上线后自动执行' : '回执会显示在设备详情里',
              tone: 'success',
            })
            void navigate({
              to: '/devices',
              search: ((prev: Record<string, unknown>) => ({
                p: projectId ?? prev.p,
                device: deviceId,
              })) as never,
            } as never)
          })
          .catch((e: unknown) => {
            const err = toUserFacingError(e)
            toast({
              title: '重启没有下发',
              description: `${err.reason}。${err.action}`,
              tone: 'danger',
            })
          })
      },
    })

  // 没有任何可进入的项目：整页空状态（只有退出登录），侧栏与顶栏都不出现
  if (access && access.landing === null) return <NoProjectLanding />

  return (
    <div data-testid="zj-shell" className="zj-objects zj-shell">
      {!mobile && <Sidebar module={module} rail={bp === 'tablet'} />}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="zj-topbar">
          {mobile && <LogoMark className="zj-topbar__logo" />}
          <UnitBar compact={mobile} />
          {mobile && <LayerSwitch compact />}
          {bp === 'desktop' && <Breadcrumbs crumbs={crumbs} />}
          <div className="zj-topbar__actions">
            {mobile ? (
              <ObjButton
                variant="secondary"
                size="sm"
                ariaLabel="搜索与命令"
                onPress={() => setPalette(true)}
              >
                <Search {...icon} aria-hidden />
              </ObjButton>
            ) : (
              <button
                type="button"
                data-testid="zj-palette-trigger"
                onClick={() => setPalette(true)}
                className={cx(
                  focusRing,
                  'zj-obj-field zj-obj-field--trigger mr-2',
                  bp === 'desktop' ? 'w-(--zj-layout-popover)' : '',
                )}
              >
                <Search {...icon} aria-hidden />
                <span className="zj-obj-field__text">搜索或说一句话</span>
                {/* mod：苹果设备显示 ⌘，Windows / Linux 显示 Ctrl */}
                <Kbd keys={['mod', 'K']} />
              </button>
            )}
            <ThemeSwitch />
            <NotificationBell onOpen={() => setDrawer(true)} />
            <AccountMenu />
          </div>
        </header>
        <PreviewBanner />
        <div className="zj-content" data-testid="zj-main">
          {/* 页面切换：新页面淡入并上移几像素（CSS zj-rise，与 motion rise 预设同口径，
              减弱动效时只淡入）；不做退场，避免两段等待 */}
          {blocked ? (
            <NoSystemAccess />
          ) : redirecting ? null : (
            <div key={path} className="zj-rise h-full">
              <Outlet />
            </div>
          )}
        </div>
        {mobile && <BottomNav module={module} onMore={() => setMore(true)} blocked={blocked} />}
      </div>
      <IntentPalette
        open={palette}
        onOpenChange={setPalette}
        ctx={ctx}
        frecency={frecency}
        suggestions={suggestions}
        onExecute={run}
      />
      <NotificationDrawer open={drawer} onOpenChange={setDrawer} />
      <AssistAlert />
      {mobile && <MoreSheet open={more} onOpenChange={setMore} module={module} />}
      <span className="sr-only" aria-live="polite">
        {current.project ? `当前项目：${current.project.name}` : ''}
      </span>
    </div>
  )
}

/** 已登录的后台外壳（路由布局）：会话门在 shell/session-gate，会话上下文已就绪 */
export function AppShell() {
  return (
    <UploadProvider>
      <Shell />
    </UploadProvider>
  )
}
