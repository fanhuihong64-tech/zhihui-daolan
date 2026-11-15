import { describe, expect, it } from 'vitest'
import {
  accessViewSchema,
  hasSystemAccess,
  isProjectPermission,
  isSystemPermission,
  PERMISSIONS,
  PROJECT_PERMISSIONS,
  permissionLevelOf,
  permissionLevels,
  ROLE_TEMPLATE_BY_KEY,
  SYSTEM_PERMISSIONS,
} from '../src/index.js'

const PROJECT_A = '019a5d00-0000-7000-8000-0000000000a1'

describe('权限点分层（系统级 / 项目级）', () => {
  it('每个权限点都归了层，且只有 system / project 两种', () => {
    // 表与目录一一对应：漏标或多写都会在这里失败（编译期另由 satisfies 保证）
    expect(Object.keys(permissionLevels).sort()).toEqual([...PERMISSIONS].sort())
    for (const permission of PERMISSIONS) {
      expect(['system', 'project'], permission).toContain(permissionLevelOf(permission))
    }
  })

  it('两层互补、不重叠', () => {
    expect(SYSTEM_PERMISSIONS.length + PROJECT_PERMISSIONS.length).toBe(PERMISSIONS.length)
    expect(SYSTEM_PERMISSIONS.filter(isProjectPermission)).toEqual([])
    expect(PROJECT_PERMISSIONS.filter(isSystemPermission)).toEqual([])
  })

  it('系统级：组织与成员、角色、平台运营、项目生命周期、语音提供方配置', () => {
    for (const permission of [
      'identity.organization.update',
      'identity.member.read',
      'identity.member.invite',
      'identity.role.manage',
      'identity.session.revoke',
      'identity.audit.read',
      'platform.tenant.manage',
      'platform.billing.read',
      'agent.customer.manage',
      'project.project.create',
      'project.project.archive',
      'project.project.delete',
      'content.voice.provider',
    ] as const) {
      expect(isSystemPermission(permission), permission).toBe(true)
    }
  })

  it('项目级：项目里的空间、点位、内容、媒体、设备、发布、统计、运维', () => {
    for (const permission of [
      'project.project.read',
      'project.project.update',
      'project.language.update',
      'space.space.manage',
      'space.poi.create',
      'content.translation.edit',
      'content.knowledge.manage',
      'media.asset.upload',
      'device.unit.reboot',
      'device.slot.manage',
      'release.version.publish',
      'release.rollout.rollback',
      'insight.stats.export',
      'assist.settings.manage',
      'ops.ticket.manage',
    ] as const) {
      expect(isProjectPermission(permission), permission).toBe(true)
    }
  })

  it('hasSystemAccess：客户管理员 true，项目管理员与只读查看 false', () => {
    const customerAdmin = ROLE_TEMPLATE_BY_KEY.get('tenant.admin')
    const projectAdmin = ROLE_TEMPLATE_BY_KEY.get('project.admin')
    const viewer = ROLE_TEMPLATE_BY_KEY.get('tenant.viewer')
    expect(customerAdmin).toBeDefined()
    expect(hasSystemAccess(customerAdmin?.permissions ?? [])).toBe(true)
    expect(hasSystemAccess(projectAdmin?.permissions ?? [])).toBe(false)
    expect(hasSystemAccess(viewer?.permissions ?? [])).toBe(false)
    expect(hasSystemAccess([])).toBe(false)
  })
})

describe('内置角色「项目管理员」', () => {
  const template = ROLE_TEMPLATE_BY_KEY.get('project.admin')

  it('存在；名称、说明、默认数据范围齐全', () => {
    expect(template).toBeDefined()
    expect(template?.name).toBe('项目管理员')
    expect(template?.level).toBe('tenant')
    expect(template?.description.length).toBeGreaterThan(0)
    expect(template?.defaultScope).toBe('projects')
  })

  it('只有项目级权限点，零系统级', () => {
    expect(template?.permissions.length).toBeGreaterThan(0)
    expect(template?.permissions.filter(isSystemPermission)).toEqual([])
    expect(new Set(template?.permissions)).toEqual(new Set(PROJECT_PERMISSIONS))
  })

  it('能管项目里的全部事情，但不能建 / 归档 / 删项目、管成员、改语音提供方', () => {
    for (const permission of [
      'space.poi.create',
      'content.translation.edit',
      'device.unit.activate',
      'release.version.publish',
    ] as const) {
      expect(template?.permissions, permission).toContain(permission)
    }
    for (const permission of [
      'project.project.create',
      'project.project.archive',
      'project.project.delete',
      'identity.member.read',
      'identity.role.manage',
      'content.voice.provider',
      'platform.tenant.read',
    ] as const) {
      expect(template?.permissions, permission).not.toContain(permission)
    }
  })
})

describe('访问视图 schema', () => {
  const systemView = {
    level: 'system',
    canEnterSystem: true,
    activeProjectId: null,
    projects: [{ id: PROJECT_A, name: '甲项目', roleKey: 'tenant.admin' }],
    landing: { kind: 'system' },
  }
  const projectView = {
    level: 'project',
    canEnterSystem: false,
    activeProjectId: PROJECT_A,
    projects: [{ id: PROJECT_A, name: '甲项目', roleKey: 'project.admin' }],
    landing: { kind: 'project', projectId: PROJECT_A },
  }

  it('系统层正例', () => {
    expect(accessViewSchema.parse(systemView)).toEqual(systemView)
  })

  it('项目层正例；没有任何可进入的项目时 landing 为 null', () => {
    expect(accessViewSchema.parse(projectView)).toEqual(projectView)
    expect(
      accessViewSchema.parse({
        ...projectView,
        activeProjectId: null,
        projects: [],
        landing: null,
      }).landing,
    ).toBeNull()
  })

  it('反例：层级不合法、landing 缺项目、项目缺名称', () => {
    expect(accessViewSchema.safeParse({ ...systemView, level: 'tenant' }).success).toBe(false)
    expect(
      accessViewSchema.safeParse({ ...projectView, landing: { kind: 'project' } }).success,
    ).toBe(false)
    expect(
      accessViewSchema.safeParse({
        ...systemView,
        projects: [{ id: PROJECT_A, roleKey: 'tenant.admin' }],
      }).success,
    ).toBe(false)
    expect(accessViewSchema.safeParse({ ...systemView, canEnterSystem: 'yes' }).success).toBe(false)
  })
})
