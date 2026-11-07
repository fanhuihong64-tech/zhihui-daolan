import type { NamedJsonSchema } from '../json-schema.ts'

export interface GeneratedFile {
  /** 相对仓库根目录的路径 */
  path: string
  content: string
}

/** 由 JSON Schema 生成某种语言类型的目标。 */
export interface CodegenTarget {
  name: string
  /** 关闭的目标在 pnpm gen 中跳过 */
  enabled: boolean
  generate(schemas: NamedJsonSchema[]): Promise<GeneratedFile[]>
}
