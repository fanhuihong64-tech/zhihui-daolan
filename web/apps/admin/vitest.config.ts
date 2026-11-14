import { defineTestConfig } from '@zhijing/config/vitest'

export default defineTestConfig({
  // 基件单测与组件同目录（src/objects），基础配置只收 test/**，这里补一条 include
  test: { include: ['src/objects/**/*.test.tsx'] },
})
