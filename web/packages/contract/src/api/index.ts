import { asset } from './asset.js'
import { audit } from './audit.js'
import { auth } from './auth.js'
import { device } from './device.js'
import { member } from './member.js'
import { project } from './project.js'
import { role } from './role.js'
import { poi, route, space } from './space.js'
import { system } from './system.js'

export * from './asset.js'
export * from './audit.js'
export * from './auth.js'
export * from './base.js'
export * from './device.js'
export * from './member.js'
export * from './project.js'
export * from './role.js'
export * from './space.js'
export * from './system.js'

/** 全平台接口契约（按模块分组）。后端 implement 它，SDK 与 OpenAPI 从它生成。 */
export const contract = {
  system,
  auth,
  member,
  role,
  audit,
  project,
  space,
  poi,
  route,
  device,
  asset,
}

export type Contract = typeof contract
