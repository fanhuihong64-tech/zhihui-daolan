import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
} from '@tanstack/react-router'
import { LoginPage, ResetPasswordPage } from './auth/login-page.tsx'
import { HomePage } from './routes/home.tsx'

/**
 * 组件预览页 /_design 与后台样张 /_preview 只在开发环境与 --mode design 的预览构建里注册；
 * 生产构建会把这段连同页面一起摇掉（scripts/check-prod-bundle.ts 校验）
 */
export const DESIGN_ENABLED = import.meta.env.DEV || import.meta.env.MODE === 'design'

const rootRoute = createRootRoute({ component: Outlet })

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: HomePage,
})

/** 查询参数直接从地址读：这两页没有别的状态，不必进类型化路由树的 search 校验 */
const queryParam = (name: string) =>
  new URLSearchParams(window.location.search).get(name) ?? undefined

/** 登录与找回密码：生产构建也有（其余后台页面在 D8 外壳接入后迁出 /_preview） */
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: () => <LoginPage next={queryParam('next')} />,
})

const resetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reset-password',
  component: () => <ResetPasswordPage token={queryParam('token')} />,
})

const routes = [homeRoute, loginRoute, resetRoute] as unknown as (typeof homeRoute)[]

if (DESIGN_ENABLED) {
  routes.push(
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/_design',
      component: lazyRouteComponent(() => import('./design/design-page.tsx'), 'DesignPage'),
    }) as unknown as typeof homeRoute,
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/_preview',
      component: lazyRouteComponent(() => import('./preview/dashboard.tsx'), 'PreviewDashboard'),
    }) as unknown as typeof homeRoute,
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/_preview/space',
      component: lazyRouteComponent(() => import('./preview/space.tsx'), 'PreviewSpace'),
    }) as unknown as typeof homeRoute,
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/_preview/devices',
      component: lazyRouteComponent(() => import('./preview/devices.tsx'), 'PreviewDevices'),
    }) as unknown as typeof homeRoute,
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/_preview/settings/members',
      component: lazyRouteComponent(
        () => import('./preview/settings/members.tsx'),
        'SettingsMembers',
      ),
    }) as unknown as typeof homeRoute,
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/_preview/settings/roles',
      component: lazyRouteComponent(() => import('./preview/settings/roles.tsx'), 'SettingsRoles'),
    }) as unknown as typeof homeRoute,
    createRoute({
      getParentRoute: () => rootRoute,
      path: '/_preview/settings/audit',
      component: lazyRouteComponent(() => import('./preview/settings/audit.tsx'), 'SettingsAudit'),
    }) as unknown as typeof homeRoute,
  )
}

export const router = createRouter({
  routeTree: rootRoute.addChildren(routes),
  defaultPreload: 'intent',
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
