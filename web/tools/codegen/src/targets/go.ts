import type { CodegenTarget } from './types.ts'

/**
 * JSON Schema → Go 结构体（设备网关 web/apps/gateway 使用）。
 * TODO(M1)：选型（quicktype / 自研模板），输出到 web/apps/gateway/internal/contract/generated/。
 */
export const goTarget: CodegenTarget = {
  name: 'go',
  enabled: false,
  async generate() {
    throw new Error('Go 类型生成将在 M1 实现')
  },
}
