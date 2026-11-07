import { defineConfig, mergeConfig } from 'vitest/config'

/** 全仓统一的 Vitest 基础配置：测试放在各包 test/ 目录，Node 环境，v8 覆盖率。 */
export const baseTestConfig = defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: false,
    restoreMocks: true,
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
