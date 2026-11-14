import { describe, expect, it } from 'vitest'
import {
  checkPasswordStrength,
  describeError,
  ERROR_KEYS,
  EVENT_TYPE_PATTERN,
  errorCatalog,
  errorsFor,
  eventSchemas,
  filterByFeatures,
  isPermission,
  PERMISSION_PATTERN,
  PERMISSIONS,
  permissionCatalog,
  permissionFeature,
  ROLE_TEMPLATE_BY_KEY,
  ROLE_TEMPLATES,
  templatesForTenant,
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

  it.each(PERMISSIONS)('%s 所属模块已登记到套餐功能包', (permission) => {
    expect(permissionFeature(permission)).toBeDefined()
  })

  it('按功能包过滤：未开通 release 的租户拿不到发布权限点，core 恒开通', () => {
    const filtered = filterByFeatures(['release.version.publish', 'project.project.read'], [])
    expect(filtered).toEqual(['project.project.read'])
    expect(filterByFeatures(['release.version.publish'], ['release'])).toEqual([
      'release.version.publish',
    ])
  })
})

describe('内置角色模板', () => {
  it.each(ROLE_TEMPLATES)('$key 的权限点都已登记，名称与说明齐全', (template) => {
    expect(template.permissions.length).toBeGreaterThan(0)
    for (const p of template.permissions) expect(isPermission(p)).toBe(true)
    expect(template.name.length).toBeGreaterThan(0)
  })

  it('覆盖计划里的 12 个模板（含二期新增的项目管理员），客户租户看不到平台与代理商角色', () => {
    expect(ROLE_TEMPLATES).toHaveLength(12)
    const keys = templatesForTenant('customer').map((t) => t.key)
    expect(keys).toContain('tenant.admin')
    expect(keys).toContain('project.admin')
    expect(keys.some((k) => k.startsWith('platform.') || k.startsWith('agent.'))).toBe(false)
  })

  it('内容编辑不能直接发布，只读查看没有任何写权限点', () => {
    const editor = ROLE_TEMPLATE_BY_KEY.get('tenant.editor')
    expect(editor?.permissions).not.toContain('release.version.publish')
    const viewer = ROLE_TEMPLATE_BY_KEY.get('tenant.viewer')
    expect(viewer?.permissions.every((p) => p.endsWith('.read'))).toBe(true)
  })

  it('公告权限：项目管理员、内容编辑、审核发布可管理，只读查看只能看', () => {
    for (const key of ['tenant.editor', 'tenant.publisher'])
      expect(ROLE_TEMPLATE_BY_KEY.get(key)?.permissions).toContain('release.notice.manage')
    expect(ROLE_TEMPLATE_BY_KEY.get('tenant.admin')?.permissions).toContain('release.notice.manage')
    const viewer = ROLE_TEMPLATE_BY_KEY.get('tenant.viewer')?.permissions
    expect(viewer).toContain('release.notice.read')
    expect(viewer).not.toContain('release.notice.manage')
  })

  it('密码强度：长度、字符类别、不含账号', () => {
    expect(checkPasswordStrength('short')).not.toHaveLength(0)
    expect(checkPasswordStrength('Mo-bai-2026-ink')).toEqual([])
    expect(checkPasswordStrength('Zhangsan#2026x', ['zhangsan@example.com'])).toContain(
      '不能包含账号本身',
    )
  })
})

describe('错误文案不出现付费云端品牌名', () => {
  // 错误文案会经错误提示直接显示到后台；语音只写「Edge 朗读」或「朗读服务」，付费云端档不显示品牌名
  it.each(ERROR_KEYS)('%s', (key) => {
    const { reason, action } = errorCatalog[key]
    expect(`${reason} ${action}`).not.toMatch(/azure/i)
  })
})

describe('领域事件', () => {
  it.each(Object.keys(eventSchemas))('%s 符合命名格式', (type) => {
    expect(type).toMatch(EVENT_TYPE_PATTERN)
  })
})
