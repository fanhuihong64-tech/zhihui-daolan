import { defineTestConfig } from '@zhijing/config/vitest'

export default defineTestConfig({
  test: {
    include: ['test/**/*.test.tsx', 'test/**/*.test.ts'],
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    // 每个文件单独起 jsdom 很慢（低配 CI 上 2 核约 2 分钟）；组件测试互不共享状态，复用 worker
    isolate: false,
    coverage: { include: ['src/**/*.{ts,tsx}'] },
  },
})
