import { describe, expect, it } from 'vitest'
import {
  describeError,
  ERROR_KEYS,
  EVENT_TYPE_PATTERN,
  errorCatalog,
  errorsFor,
  eventSchemas,
  PERMISSION_PATTERN,
  PERMISSIONS,
  permissionCatalog,
  permissionModule,
} from '../src/index.js'

describe('错误目录', () => {
  it.each(ERROR_KEYS)('%s：key 大写下划线，状态 4xx/5xx，原因与建议操作齐全', (key) => {
    const def = errorCatalog[key]
    expect(key).toMatch(/^[A-Z][A-Z0-9_]*$/)
    expect(def.status).toBeGreaterThanOrEqual(400)
    expect(def.status).toBeLessThan(600)
    expect(def.reason.length).toBeGreaterThan(0)
    expect(def.action.length).toBeGreaterThan(0)
  })

  it('errorsFor 转成 oRPC errorMap，message 为中文原因', () => {
    const map = errorsFor('PROJECT_NOT_FOUND', 'INVALID_CURSOR')
    expect(map.PROJECT_NOT_FOUND.status).toBe(404)
    expect(map.PROJECT_NOT_FOUND.message).toBe(errorCatalog.PROJECT_NOT_FOUND.reason)
    expect(map.PROJECT_NOT_FOUND.data.safeParse({ projectId: 'x' }).success).toBe(true)
    expect('data' in map.INVALID_CURSOR).toBe(false)
  })

  it('describeError 对未知 key 回落到通用错误', () => {
    expect(describeError('VERSION_CONFLICT').action).toContain('合并')
    expect(describeError('NO_SUCH_KEY')).toEqual(describeError('INTERNAL_ERROR'))
  })
})

describe('权限点', () => {
  it.each(PERMISSIONS)('%s 符合 模块.对象.操作 格式且有中文说明', (permission) => {
    expect(permission).toMatch(PERMISSION_PATTERN)
    expect(permissionCatalog[permission].length).toBeGreaterThan(0)
  })

  it('已登记 identity、project、space、device、content 五个模块', () => {
    expect(new Set(PERMISSIONS.map(permissionModule))).toEqual(
      new Set(['identity', 'project', 'space', 'device', 'content']),
    )
  })
})

describe('领域事件', () => {
  it.each(Object.keys(eventSchemas))('%s 符合命名格式', (type) => {
    expect(type).toMatch(EVENT_TYPE_PATTERN)
  })
})
