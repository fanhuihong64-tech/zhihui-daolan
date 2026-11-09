import { QueryClient } from '@tanstack/react-query'
import { createZhijingClient } from '@zhijing/sdk'

/**
 * API 根地址：默认同源（开发与预览构建由 Vite 把 /v1 代理到 API，见 vite.config.ts）；
 * 部署到独立域名时用 VITE_API_URL 指定。
 */
const baseUrl = import.meta.env.VITE_API_URL || window.location.origin

export const api = createZhijingClient({ baseUrl })

/** 资源文件（底图、图标）的地址；资源不可变，浏览器按长期缓存处理 */
export function assetUrl(assetId: string): string {
  return new URL(`/v1/assets/${assetId}`, baseUrl).toString()
}

/** 图片缩略图（WebP，服务端按 240/480/960/1600 档缓存）：列表、卡片、预览一律用它，别把原图塞进 <img> */
export function thumbUrl(assetId: string, width = 480): string {
  return new URL(`/v1/assets/${assetId}/thumb?w=${width}`, baseUrl).toString()
}

/** 平台视角的项目封面缩略图（任一客户的项目） */
export function coverUrl(projectId: string, width = 480): string {
  return new URL(`/v1/platform/projects/${projectId}/cover?w=${width}`, baseUrl).toString()
}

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
