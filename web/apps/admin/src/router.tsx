import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from '@tanstack/react-router'
import { queryClient } from './api/query-client.ts'
import { sessionKey } from './auth/apply-session.ts'
import { pageLoaders, warmLoginChunk, warmRouteChunks } from './auth/route-warm.ts'
import { checkSession, hasSignInTrace } from './auth/session-check.ts'
import { BootSkeleton } from './shell/boot-skeleton.tsx'
import { RouteError } from './shell/route-error.tsx'

/**
 * 路由（TanStack Router，类型化）：
 * - 根：Providers（组件库 + 数据层），按需加载
 * - /login、/reset-password：公开
 * - app 布局：后台外壳（未登录跳登录页），当前项目在 ?p=
 * - /_design：组件预览页，只在开发环境与 --mode design 的预览构建里有页面；生产构建这条路由显示"不存在"，
 *   页面代码被摇掉（scripts/check-prod-bundle.ts 校验）
 * 每个页面单独成包（lazyRouteComponent），主包只有 React、路由、入口与路由错误页。
 * 错误页不能按需加载：它要处理的正是"发版后旧标签页的页面包载入失败"，那时再去要新文件同样会失败。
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
  // R3 返工四：根布局分包没回来之前渲染启动骨架（与 index.html 静态骨架
  // 同一套样子），不等 300ms——静态骨架被 React 换掉的那一刻它就得接上，
  // 否则中间约 0.5s 整屏空白。
  // P1 返工五：pendingMinMs 必须同时设 0。路由器默认下限 500ms——pending
  // 组件一旦显示至少挂 500ms 才许撤，骨架一出来登录表单就被硬拖后约
  // 0.5s（复验逐帧实测：骨架与表单出现时刻正好差约 560ms，可交互反而
  // 比没有骨架时更慢）。这里只要接续、不防闪，下限归零。
  pendingComponent: BootSkeleton,
  pendingMs: 0,
  pendingMinMs: 0,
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

/** 物件样板页 /_objects（2A-1）：与 /_design 一样只在开发与 design 构建里存在 */
const objectsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/_objects',
  component: DESIGN_ENABLED
    ? lazyRouteComponent(() => import('./objects/objects-page.tsx'), 'ObjectsPage')
    : notFound,
})

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  validateSearch: (s: Record<string, unknown>) => pick(s, ['p'] as const),
  // R10-1：路由层先验会话，未登录直接跳登录页——确认登录前不触发外壳与
  // 受保护页面分包的加载（概览分包及其静态依赖 client-*.js 不再白下）
  // 返工二 P2-1：门问到的会话对象直接写进 react-query 会话缓存，外壳的
  // useSessionQuery 在 staleTime 内用这份缓存，不再重复请求 /v1/auth/session
  // 返工二 P2-2：有登录痕迹时不等会话结论——先并行把外壳与当前页分包下起来，
  // 结论回来照旧放行/跳转
  // 返工三 Q2-3：没有痕迹时改为并行预热登录页分包（大概率正要去登录页，
  // 分包小；只是已登录但痕迹丢失时白下一次），不再等未登录结论回来才下
  beforeLoad: async ({ location }) => {
    const pending = checkSession()
    // 有痕迹：并行预热外壳与当前页（P2-2）；没痕迹：大概率去登录页，
    // 让登录分包与会话检查并行（Q2-3），不要等未登录结论回来才下
    if (hasSignInTrace()) warmRouteChunks(location.pathname)
    else warmLoginChunk()
    const session = await pending
    if (session === null) {
      // Q1 返工三：页面内跳登录页之前先整表清缓存。会话在服务端失效后，
      // 门把用户带到登录页但页面不刷新，上一个账号的查询数据还留在缓存里，
      // 下一个登录的人会先看到它（login-page 的 done 还会再清一次，双保险）。
      queryClient.clear()
      throw redirect({
        to: '/login',
        search: { next: `${location.pathname}${location.searchStr}` },
      })
    }
    if (session) queryClient.setQueryData(sessionKey, session)
  },
  component: lazyRouteComponent(() => import('./shell/session-gate.tsx'), 'SessionGate'),
})

/** 各页面的分包加载函数（page() 登记）在 auth/route-warm.ts，预热按路由模板取用。 */
const page = <const P extends string>(
  path: P,
  load: () => Promise<Record<string, unknown>>,
  name: string,
  meta: {
    module: NonNullable<import('@tanstack/react-router').StaticDataRouteOption['module']>
    crumbs: readonly string[]
  },
  searchKeys: readonly string[] = [],
) => {
  pageLoaders.set(path, load)
  return createRoute({
    getParentRoute: () => appRoute,
    path,
    staticData: meta,
    validateSearch: (s: Record<string, unknown>) => pick(s, searchKeys),
    component: lazyRouteComponent(load as never, name as never),
  })
}

const RANGE = ['range', 'from', 'to'] as const

const homeRoute = page('/', () => import('./pages/overview/project-overview.tsx'), 'OverviewPage', {
  module: 'home',
  crumbs: ['概览'],
})
const projectsRoute = page('/projects', () => import('./pages/projects.tsx'), 'ProjectsPage', {
  module: 'project',
  crumbs: ['项目一览'],
})
/** 新建项目向导：单位管理员从项目一览进来；没有创建权限的账号直接打开会落到无权限页 */
const newProjectRoute = page(
  '/projects/new',
  () => import('./pages/new-project/page.tsx'),
  'NewProjectPage',
  { module: 'project', crumbs: ['项目一览', '新建项目'] },
  ['project', 'name'],
)
const spaceRoute = page(
  '/space',
  () => import('./pages/space.tsx'),
  'SpacePage',
  { module: 'space', crumbs: ['空间与点位'] },
  ['poi', 'create', 'space', 'panel', 'lang', 'todo', 'move', 'near', 'name'],
)
/**
 * 「内容与讲解」已并入空间与点位：旧链接重定向过去。旧的 ?tab=voice|import|media 换成
 * /space?panel=…，直接打开空间页「更多」里对应的那一块（批量讲解、导入介绍表、素材库）。
 */
const contentRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/content',
  beforeLoad: ({ search }) => {
    const { tab, ...rest } = search as Record<string, unknown>
    const panel = typeof tab === 'string' && tab !== 'texts' ? tab : undefined
    throw redirect({ to: '/space', search: { ...rest, ...(panel ? { panel } : {}) } as never })
  },
})
/** 原「分类」「点位图标」两页已收进空间页右栏：旧链接回到空间页 */
const poiTypesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/poi-types',
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/space', search: search as never })
  },
})
const poiIconsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/poi-icons',
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/space', search: search as never })
  },
})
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
  ['device', 'status', 'create', 'count', 'claim', 'code', 'todo'],
)
/** 设备完整配置详情：设备位配置、生效定制、内容版本、硬件、健康、指令与日志 */
const deviceRoute = page(
  '/devices/$deviceId',
  () => import('./pages/devices/device-page.tsx'),
  'DevicePage',
  { module: 'device', crumbs: ['设备', '设备详情'] },
  ['tab'],
)
/** 终端屏幕上的二维码直达这里（claimUrl = 后台地址/devices/claim?code=…）：打开认领框并预填设备码 */
const claimRoute = page(
  '/devices/claim',
  () => import('./pages/devices.tsx'),
  'DevicesPage',
  { module: 'device', crumbs: ['设备', '认领设备码'] },
  ['code'],
)
/** 终端预览：?slot= 哪个设备位，?source=published|draft，?orient=portrait|landscape，?debug=0 收起调试 */
const devicePreviewRoute = page(
  '/devices/preview',
  () => import('./pages/device-preview/page.tsx'),
  'DevicePreviewPage',
  { module: 'device', crumbs: ['设备', '终端预览'] },
  ['slot', 'source', 'orient', 'debug'],
)
/** 现场求助：求助记录（?project= ?device= ?status= 筛选，?request= 打开详情）与 ?tab=settings 求助设置 */
const assistRoute = page(
  '/assist',
  () => import('./pages/assist/records.tsx'),
  'AssistPage',
  { module: 'assist', crumbs: ['求助记录'] },
  ['tab', 'project', 'device', 'status', 'request'],
)
const releaseRoute = page(
  '/release',
  () => import('./pages/release.tsx'),
  'ReleasePage',
  { module: 'release', crumbs: ['发布'] },
  [...RANGE, 'rollout', 'publish', 'rollback', 'all', 'notes'],
)
/** 公告：项目级临时通知（闭园、线路封闭、活动），保存后要发布才上大屏 */
const noticesRoute = page(
  '/release/notices',
  () => import('./pages/release/notices.tsx'),
  'NoticesPage',
  { module: 'release', crumbs: ['发布', '公告'] },
  ['notice', 'create'],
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
// ── 平台总控（会话租户是平台方时；外壳会把客户会话挡回项目一览）──
const platformRoute = page(
  '/platform',
  () => import('./pages/platform/overview.tsx'),
  'PlatformOverviewPage',
  { module: 'platform', crumbs: ['项目一览'] },
)
const platformCustomersRoute = page(
  '/platform/customers',
  () => import('./pages/platform/customers.tsx'),
  'PlatformCustomersPage',
  { module: 'platform-customers', crumbs: ['客户与项目'] },
  ['create'],
)
const platformCustomerRoute = page(
  '/platform/customers/$id',
  () => import('./pages/platform/customer.tsx'),
  'PlatformCustomerPage',
  { module: 'platform-customers', crumbs: ['客户与项目', '客户'] },
)
const platformDevicesRoute = page(
  '/platform/devices',
  () => import('./pages/platform/devices.tsx'),
  'PlatformDevicesPage',
  { module: 'platform-devices', crumbs: ['设备总表'] },
)
const platformTypesRoute = page(
  '/platform/device-types',
  () => import('./pages/platform/device-types.tsx'),
  'PlatformDeviceTypesPage',
  { module: 'platform-types', crumbs: ['设备类型'] },
)
const platformTemplatesRoute = page(
  '/platform/templates',
  () => import('./pages/platform/templates.tsx'),
  'PlatformTemplatesPage',
  { module: 'platform-templates', crumbs: ['模板库'] },
)
const platformSystemRoute = page(
  '/platform/system',
  () => import('./pages/platform/system.tsx'),
  'PlatformSystemPage',
  { module: 'platform-system', crumbs: ['系统'] },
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
  objectsRoute,
  appRoute.addChildren([
    homeRoute,
    projectsRoute,
    newProjectRoute,
    spaceRoute,
    poiTypesRoute,
    poiIconsRoute,
    contentRoute,
    knowledgeRoute,
    translateIndexRoute,
    phrasesRoute,
    devicesRoute,
    claimRoute,
    deviceRoute,
    devicePreviewRoute,
    assistRoute,
    releaseRoute,
    noticesRoute,
    customizeRoute,
    insightRoute,
    platformRoute,
    platformCustomersRoute,
    platformCustomerRoute,
    platformDevicesRoute,
    platformTypesRoute,
    platformTemplatesRoute,
    platformSystemRoute,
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
  // 页面出错（含发版后页面包失效）时的中文错误页，替换路由库自带的英文页
  defaultErrorComponent: RouteError,
  // 页面包加载超过 300ms 才显示骨架，避免快速切换时闪一下
  defaultPendingMs: 300,
  // P2 返工五：不设 defaultPendingComponent。返工四曾把 BootSkeleton 设为
  // 默认 pending 组件，所有页面路由都继承——登录后冷切页时内容区会冒出
  // 整屏启动骨架（第二个朱砂 Logo＋品牌文字，还带 500ms 下限），切页总
  // 耗时被拖长约 800ms，390 宽下更是整屏盖住、外壳消失。启动骨架的职责
  // 只是接住 index.html 的静态骨架，只有根路由用（见 rootRoute）；应用内
  // 切页保持不设 pending 组件的旧行为（等新页时保留当前页、外壳不动）。
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
