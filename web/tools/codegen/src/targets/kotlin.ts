import type { CodegenTarget } from './types.ts'

/**
 * JSON Schema → Kotlin（kotlinx.serialization，安卓终端使用）。
 * TODO(M1)：输出到 android/core/src/main/kotlin/.../generated/，CI 检查两端一致。
 */
export const kotlinTarget: CodegenTarget = {
  name: 'kotlin',
  enabled: false,
  async generate() {
    throw new Error('Kotlin 类型生成将在 M1 实现')
  },
}
