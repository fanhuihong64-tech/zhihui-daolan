import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// /_design 与 /_preview 只在开发环境（vite dev）与 --mode design 的预览构建里存在（见 src/router.tsx 与 .env.design）
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173 },
  preview: { port: 4173, host: '127.0.0.1' },
})
