import { QueryClientProvider } from '@tanstack/react-query'
import { Outlet } from '@tanstack/react-router'
import { ZjProvider } from '@zhijing/ui'
import { queryClient } from './api/query-client.ts'
import { useSettings } from './settings.ts'

/**
 * 根布局：组件库（动效、提示、Toast）与数据层。登录页、后台外壳、/_design 都在它之内。
 * 单独成包按需加载，主包只留 React、路由与入口。
 */
export function Providers() {
  const { motion } = useSettings()
  return (
    <ZjProvider motion={motion}>
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    </ZjProvider>
  )
}
