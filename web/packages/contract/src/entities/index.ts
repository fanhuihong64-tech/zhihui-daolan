export * from './common.js'
export * from './device.js'
export * from './identity.js'
export * from './notification.js'
export * from './poi.js'
export * from './project.js'
export * from './route.js'
export * from './space.js'

import { deviceSchema } from './device.js'
import { auditEventSchema, memberSchema, roleSchema, sessionSchema } from './identity.js'
import { notificationSchema } from './notification.js'
import { poiSchema, poiTypeSchema } from './poi.js'
import { projectDetailSchema, projectSchema } from './project.js'
import { routeSchema } from './route.js'
import { spaceSchema } from './space.js'

/** 对外导出 JSON Schema 的实体清单（codegen 读取）。 */
export const entitySchemas = {
  AuditEvent: auditEventSchema,
  Device: deviceSchema,
  Member: memberSchema,
  Notification: notificationSchema,
  Poi: poiSchema,
  PoiType: poiTypeSchema,
  Project: projectSchema,
  ProjectDetail: projectDetailSchema,
  Role: roleSchema,
  Route: routeSchema,
  Session: sessionSchema,
  Space: spaceSchema,
} as const
