import { asset } from './asset.js'
import { device } from './device.js'
import { project } from './project.js'
import { poi, route, space } from './space.js'
import { system } from './system.js'

export * from './asset.js'
export * from './base.js'
export * from './device.js'
export * from './project.js'
export * from './space.js'
export * from './system.js'

/** 全平台接口契约（按模块分组）。后端 implement 它，SDK 与 OpenAPI 从它生成。 */
export const contract = {
  system,
  project,
  space,
  poi,
  route,
  device,
  asset,
}

export type Contract = typeof contract
