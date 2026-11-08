import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from '@tanstack/react-router'

/**
 * 路由（TanStack Router，类型化）：
 * - 根：Providers（组件库 + 数据层），按需加载
 * - /login、/reset-password：公开
 * - app 布局：后台外壳（未登录跳登录页），当前项目在 ?p=
 * - /_design：组件预览页，只在开发环境与 --mode design 的预览构建里有页面；生产构建这条路由显示"不存在"，
 *   页面代码被摇掉（scripts/check-prod-bundle.ts 校验）
 * 每个页面单独成包（lazyRouteComponent），主包只有 React、路由与入口。
 */
export const DESIGN_ENABLED = import.meta.env.DEV || import.meta.env.MODE === 'design'

const str = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : undefined)
/** 只保留有值的键：类型上都是可选参数，链接不必每个都带 */
function pick<K extends string>(s: Record<string, unknown>, keys: readonly K[]) {
  const out: Partial<Record<K, string>> = {}
  for (const k of keys) {
    const v = str(s[k])
    if (v !== undefined) out[k] = v
  }
  return out
}

const notFound = lazyRouteComponent(() => import('./pages/not-found.tsx'), 'NotFoundPage')

const rootRoute = createRootRoute({
  component: lazyRouteComponent(() => import('./providers.tsx'), 'Providers'),
  notFoundComponent: notFound,
})

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: (s: Record<string, unknown>) => pick(s, ['next'] as const),
  component: lazyRouteComponent(() => import('./auth/login-route.tsx'), 'LoginRoute'),
})

const resetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reset-password',
  validateSearch: (s: Record<string, unknown>) => pick(s, ['token'] as const),
  component: lazyRouteComponent(() => import('./auth/login-route.tsx'), 'ResetRoute'),
})

const designRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/_design',
  component: DESIGN_ENABLED
    ? lazyRouteComponent(() => import('./design/design-page.tsx'), 'DesignPage')
    : notFound,
})

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  validateSearch: (s: Record<string, unknown>) => pick(s, ['p'] as const),
  component: lazyRouteComponent(() => import('./shell/app-shell.tsx'), 'AppShell'),
})

const page = <const P extends string>(
  path: P,
  load: () => Promise<Record<string, unknown>>,
  name: string,
  meta: {
    module: NonNullable<import('@tanstack/react-router').StaticDataRouteOption['module']>
    crumbs: readonly string[]
  },
  searchKeys: readonly string[] = [],
) =>
  createRoute({
    getParentRoute: () => appRoute,
    path,
    staticData: meta,
    validateSearch: (s: Record<string, unknown>) => pick(s, searchKeys),
    component: lazyRouteComponent(load as never, name as never),
  })

const RANGE = ['range', 'from', 'to'] as const

const homeRoute = page('/', () => import('./pages/workbench.tsx'), 'WorkbenchPage', {
  module: 'home',
  crumbs: ['工作台'],
})
const projectsRoute = page('/projects', () => import('./pages/projects.tsx'), 'ProjectsPage', {
  module: 'project',
  crumbs: ['项目'],
})
const spaceRoute = page(
  '/space',
  () => import('./pages/space.tsx'),
  'SpacePage',
  { module: 'space', crumbs: ['空间与点位'] },
  ['poi', 'create', 'space', 'panel', 'lang'],
)
const contentRoute = page(
  '/content',
  () => import('./pages/content.tsx'),
  'ContentPage',
  { module: 'content', crumbs: ['内容'] },
  ['tab', 'lang'],
)
const knowledgeRoute = page(
  '/knowledge',
  () => import('./pages/knowledge.tsx'),
  'KnowledgePage',
  { module: 'knowledge', crumbs: ['知识库'] },
  ['tab', 'q', 'slot', 'entry'],
)
/** 实时翻译（多语言与语音 §6.4、§8.5）：第一期先有常用短语，测试台随后加在同一模块下 */
const phrasesRoute = page(
  '/translate/phrases',
  () => import('./pages/translate/phrases.tsx'),
  'PhrasesPage',
  { module: 'translate', crumbs: ['实时翻译', '常用短语'] },
)
const translateIndexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/translate',
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/translate/phrases', search: search as never })
  },
})
const devicesRoute = page(
  '/devices',
  () => import('./pages/devices.tsx'),
  'DevicesPage',
  { module: 'device', crumbs: ['设备'] },
  ['device', 'status', 'create', 'count', 'claim', 'code'],
)
/** 终端屏幕上的二维码直达这里（claimUrl = 后台地址/devices/claim?code=…）：打开认领框并预填设备码 */
const claimRoute = page(
  '/devices/claim',
  () => import('./pages/devices.tsx'),
  'DevicesPage',
  { module: 'device', crumbs: ['设备', '认领设备码'] },
  ['code'],
)
const releaseRoute = page(
  '/release',
  () => import('./pages/release.tsx'),
  'ReleasePage',
  { module: 'release', crumbs: ['发布'] },
  [...RANGE, 'rollout', 'publish', 'rollback', 'all'],
)
/** 终端定制：?scope=group|device&id= 编辑哪一层，?group= 分组；⌘K 带 ?set=（定制覆盖 JSON）与 ?device= */
const customizeRoute = page(
  '/customize',
  () => import('./pages/customize.tsx'),
  'CustomizePage',
  { module: 'customize', crumbs: ['终端定制'] },
  ['scope', 'id', 'group', 'set', 'device'],
)
const insightRoute = page(
  '/insight',
  () => import('./pages/insight.tsx'),
  'InsightPage',
  { module: 'insight', crumbs: ['数据'] },
  RANGE,
)
const settingsIndexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/settings',
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/settings/members', search: search as never })
  },
})
const membersRoute = page(
  '/settings/members',
  () => import('./pages/settings/members.tsx'),
  'SettingsMembers',
  { module: 'settings', crumbs: ['设置', '成员'] },
  ['member', 'role', 'invite', 'action'],
)
const rolesRoute = page(
  '/settings/roles',
  () => import('./pages/settings/roles.tsx'),
  'SettingsRoles',
  { module: 'settings', crumbs: ['设置', '角色与权限'] },
)
const auditRoute = page(
  '/settings/audit',
  () => import('./pages/settings/audit.tsx'),
  'SettingsAudit',
  { module: 'settings', crumbs: ['设置', '审计日志'] },
  RANGE,
)
const orgRoute = page('/settings/org', () => import('./pages/settings/org.tsx'), 'SettingsOrg', {
  module: 'settings',
  crumbs: ['设置', '单位信息'],
})

export const routeTree = rootRoute.addChildren([
  loginRoute,
  resetRoute,
  designRoute,
  appRoute.addChildren([
    homeRoute,
    projectsRoute,
    spaceRoute,
    contentRoute,
    knowledgeRoute,
    translateIndexRoute,
    phrasesRoute,
    devicesRoute,
    claimRoute,
    releaseRoute,
    customizeRoute,
    insightRoute,
    settingsIndexRoute,
    membersRoute,
    rolesRoute,
    auditRoute,
    orgRoute,
  ]),
])

export const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
  // 页面包加载超过 300ms 才显示骨架，避免快速切换时闪一下
  defaultPendingMs: 300,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
