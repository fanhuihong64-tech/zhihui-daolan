import { defineConfig } from 'vite'

/**
 * 扫码带走 H5。开发与预览把 /v1 代理到本地 API（ZJ_API_URL，默认 http://127.0.0.1:3000）；
 * 部署时由 h5 静态服务（infra/compose 的 h5，Caddy）同域反代 /v1，手机只连一个地址。
 * 首屏只有 index + 入口脚本 + 样式（scripts/check-size.ts 守 60 KB gzip）；MapLibre GL JS 与 PMTiles 在点「看底图」时才下载。
 */
const api = {
  '/v1': { target: process.env.ZJ_API_URL || 'http://127.0.0.1:3000', changeOrigin: true },
}

export default defineConfig({
  // 资源放在 /t/assets/ 下：部署时后台入口（admin 的 Caddy）把 /t/* 整个转给 h5 服务，和后台的 /assets/ 互不相干
  base: '/t/',
  server: { host: '127.0.0.1', port: 4473, proxy: api },
  preview: { host: '127.0.0.1', port: 4473, proxy: api },
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 1200 },
})
