import { QueryClientProvider } from '@tanstack/react-query'
import { Outlet, useLocation } from '@tanstack/react-router'
import { type MotionPreference, ZjLightProvider } from '@zhijing/ui/provider-base'
import { lazy, type ReactNode, Suspense } from 'react'
import { queryClient } from './api/query-client.ts'
import { useSettings } from './settings.ts'

/**
 * 根布局：组件库（动效、提示、Toast）与数据层。登录页、后台外壳、/_design 都在它之内。
 * 单独成包按需加载，主包只留 React、路由与入口。
 * R10-4：完整版 ZjProvider 依赖 motion/react（MotionConfig＋Toast），登录页
 * 用轻量版 ZjLightProvider 并按需懒加载完整版——登录首屏不下整包 motion。
 * 懒加载未到位时先用轻量版顶着（外壳有会话骨架，这一瞬用户看不到差别）。
 */
const FullProvider = lazy(() =>
  import('@zhijing/ui/provider').then((m) => ({
    default: ({ motion, children }: { motion: MotionPreference; children: ReactNode }) => (
      <m.ZjProvider motion={motion}>{children}</m.ZjProvider>
    ),
  })),
)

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
    <Suspense fallback={<ZjLightProvider motion={motion}>{inner}</ZjLightProvider>}>
      <FullProvider motion={motion}>{inner}</FullProvider>
    </Suspense>
  )
}
