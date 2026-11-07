import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
} from '@tanstack/react-router'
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

const routes = [homeRoute]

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
