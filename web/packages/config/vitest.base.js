import { defineConfig, mergeConfig } from 'vitest/config'

/** 全仓统一的 Vitest 基础配置：测试放在各包 test/ 目录，Node 环境，v8 覆盖率。 */
export const baseTestConfig = defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: false,
    restoreMocks: true,
    // CI 与低配机器上 worker 启动可能很慢，留足余量；单测本身应远低于此值
    testTimeout: 15_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text', 'html'],
    },
  },
})

/** 在基础配置上叠加包内覆盖项。 */
export function defineTestConfig(overrides = {}) {
  return mergeConfig(baseTestConfig, defineConfig(overrides))
}
