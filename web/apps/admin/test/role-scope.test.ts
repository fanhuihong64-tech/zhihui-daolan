import type { Role } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import { needsProjectScope, scopeReady } from '../src/pages/settings/role-scope-model.ts'

const role = (key: string, defaultScope: Role['defaultScope']): Role => ({
  key,
  name: key,
  description: '',
  level: 'tenant',
  builtIn: true,
  permissions: [],
  defaultScope,
  memberCount: 0,
  version: null,
})

describe('角色与数据范围', () => {
  it('项目管理员默认「指定项目」，必须勾项目', () => {
    const admin = role('project.admin', 'projects')
    expect(needsProjectScope(admin)).toBe(true)
    expect(scopeReady(admin, [])).toBe(false)
    expect(scopeReady(admin, ['p1'])).toBe(true)
  })

  it('客户管理员默认「全部」，不要求勾项目', () => {
    const admin = role('tenant.admin', 'all')
    expect(needsProjectScope(admin)).toBe(false)
    expect(scopeReady(admin, [])).toBe(true)
  })

  it('角色还没选出来时不拦主按钮', () => {
    expect(scopeReady(undefined, [])).toBe(true)
  })
})
