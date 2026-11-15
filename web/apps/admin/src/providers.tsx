import { QueryClientProvider } from '@tanstack/react-query'
import { Outlet, useLocation } from '@tanstack/react-router'
import { type MotionPreference, ZjLightProvider } from '@zhijing/ui/provider-base'
import { lazy, type ReactNode, Suspense } from 'react'
import { queryClient } from './api/query-client.ts'
import { useSettings } from './settings.ts'
import { BootSkeleton } from './shell/boot-skeleton.tsx'

/**
 * 根布局：组件库（动效、提示、Toast）与数据层。登录页、后台外壳、/_design 都在它之内。
 * 单独成包按需加载，主包只留 React、路由与入口。
 * R10-4：完整版 ZjProvider 依赖 motion/react（MotionConfig＋Toast），登录页
 * 用轻量版 ZjLightProvider 并按需懒加载完整版——登录首屏不下整包 motion。
 */
const FullProvider = lazy(() =>
  import('@zhijing/ui/provider').then((m) => ({
    default: ({ motion, children }: { motion: MotionPreference; children: ReactNode }) => (
      <m.ZjProvider motion={motion}>{children}</m.ZjProvider>
    ),
  })),
)

/**
 * 完整版 Provider 还没到位时的兜底：只出启动骨架，不渲染 Outlet 里的页面。
 * 轻量版 ZjLightProvider 不提供 Toast 上下文（R10-4 的取舍：登录首屏不装
 * motion），而概览、设备等页面一挂载就会调 useToast；兜底期把页面一起渲染
 * 会先抛「useToast 需要在 <ZjProvider> 内使用」，React 并发渲染再同步重渲
 * 恢复，生产包里就是 minified React 520。页面与完整版在同一次提交里挂载，
 * 懒包快慢都不会出现「页面先于 Provider」的瞬间。
 */
export function ProvidersFallback() {
  return <BootSkeleton />
}

export function Providers() {
  const { motion } = useSettings()
  const { pathname } = useLocation()
  const light = pathname === '/login' || pathname === '/reset-password'
  const inner = (
    <QueryClientProvider client={queryClient}>
      <Outlet />
    </QueryClientProvider>
  )
  if (light) return <ZjLightProvider motion={motion}>{inner}</ZjLightProvider>
  return (
    <Suspense fallback={<ProvidersFallback />}>
      <FullProvider motion={motion}>{inner}</FullProvider>
    </Suspense>
  )
}
