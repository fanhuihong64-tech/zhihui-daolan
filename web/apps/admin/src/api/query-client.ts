import { QueryClient } from '@tanstack/react-query'

/**
 * 全局查询客户端（从 client.ts 拆出）：登录前只需要它 + 认证客户端，
 * 不必连类型化 API 客户端（契约整包）一起下载（B2-3）。
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // 后台数据以"打开页面时拉最新"为主；实时推送（D8）接入后改为按事件精确失效
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})
