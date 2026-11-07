export * from './project.js'

import { projectSchema } from './project.js'

/** 对外导出 JSON Schema 的实体清单（codegen 读取）。 */
export const entitySchemas = {
  Project: projectSchema,
} as const
