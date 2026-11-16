import type { AccessView, Session } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import { navForLayer, PROJECTS_NAV, SETTINGS_NAV } from '../src/shell/nav.ts'

const view = (overrides: Partial<AccessView> = {}): AccessView => ({
  level: 'project',
  canEnterSystem: false,
  activeProjectId: 'p1',
  projects: [{ id: 'p1', name: '甲项目', roleKey: 'project.admin' }],
  landing: { kind: 'project', projectId: 'p1' },
  ...overrides,
})

const session = (
  access: AccessView | undefined,
  tenantKind: 'customer' | 'platform' = 'customer',
) =>
  ({
    tenant: { id: 't1', name: '测试单位', kind: tenantKind },
    permissions: [],
    features: [],
    access,
  }) as unknown as Session

describe('侧栏按层取菜单', () => {
  it('项目管理员：只有项目菜单，没有设置、没有全部项目', () => {
    const nav = navForLayer(session(view()))
    expect(nav.system).toBe(false)
    expect(nav.settings).toEqual([])
    expect(nav.items.map((d) => d.id)).not.toContain('project')
    expect(nav.items.map((d) => d.id)).not.toContain('members')
    expect(nav.items[0]?.id).toBe('home')
  })

  it('客户单位在系统层：全部项目 + 设置，没有项目工作区菜单', () => {
    const nav = navForLayer(
      session(view({ level: 'system', canEnterSystem: true, activeProjectId: null })),
    )
    expect(nav.system).toBe(true)
    expect(nav.items).toEqual([PROJECTS_NAV])
    expect(nav.settings).toEqual(SETTINGS_NAV)
  })

  it('系统账号进入项目后：全部项目 + 项目菜单 + 设置（返回系统仍由切换块给）', () => {
    const nav = navForLayer(session(view({ canEnterSystem: true, level: 'project' })))
    expect(nav.system).toBe(false)
    expect(nav.settings).toEqual(SETTINGS_NAV)
    expect(nav.items[0]).toEqual(PROJECTS_NAV)
    expect(nav.items.map((d) => d.id)).toContain('space')
  })

  it('平台方在系统层：平台总控菜单 + 设置', () => {
    const nav = navForLayer(
      session(view({ level: 'system', canEnterSystem: true, activeProjectId: null }), 'platform'),
    )
    expect(nav.system).toBe(true)
    expect(nav.items.map((d) => d.id)).toContain('platform')
    expect(nav.settings).toEqual(SETTINGS_NAV)
  })

  it('access 缺失：平台方系统菜单，客户单位项目菜单', () => {
    expect(navForLayer(session(undefined, 'platform')).system).toBe(true)
    const customerNav = navForLayer(session(undefined))
    expect(customerNav.system).toBe(false)
    expect(customerNav.items[0]?.id).toBe('home')
  })
})
