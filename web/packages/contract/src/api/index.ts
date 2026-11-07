import { project } from './project.js'
import { system } from './system.js'

export * from './base.js'
export * from './project.js'
export * from './system.js'

/** 全平台接口契约（按模块分组）。后端 implement 它，SDK 与 OpenAPI 从它生成。 */
export const contract = {
  system,
  project,
}

export type Contract = typeof contract
