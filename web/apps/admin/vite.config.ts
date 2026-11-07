import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/** 开发与预览时把 /v1 代理到本地 API（ZJ_API_URL 可改），后台与 API 同源，不用处理跨域 */
const api = {
  '/v1': { target: process.env.ZJ_API_URL || 'http://localhost:3000', changeOrigin: true },
}

// /_design 与 /_preview 只在开发环境（vite dev）与 --mode design 的预览构建里存在（见 src/router.tsx 与 .env.design）
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, proxy: api },
  preview: { port: 4173, host: '127.0.0.1', proxy: api },
})
