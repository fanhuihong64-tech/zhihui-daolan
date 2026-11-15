import type { AccessView, Session } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import {
  activeProjectId,
  canEnterSystem,
  canReturnToSystem,
  currentProjectName,
  deniedSystemRoute,
  landingTarget,
  levelTarget,
  loginTarget,
  returnStep,
  sessionLayer,
  showProjectNav,
  showSystemNav,
  systemHome,
} from '../src/auth/access.ts'

const view = (overrides: Partial<AccessView> = {}): AccessView => ({
  level: 'system',
  canEnterSystem: true,
  activeProjectId: null,
  projects: [
    { id: 'p1', name: '甲项目', roleKey: 'tenant.admin' },
    { id: 'p2', name: '乙项目', roleKey: 'tenant.admin' },
  ],
  landing: { kind: 'system' },
  ...overrides,
})

const customer = (
  access: AccessView | undefined,
  tenantKind: 'customer' | 'platform' = 'customer',
) =>
  ({
    tenant: { id: 't1', name: '测试单位', kind: tenantKind },
    permissions: [],
    features: [],
    access,
  }) as unknown as Session

describe('登录落地', () => {
  it('landing=system：客户单位的系统账号落到本单位的项目总览', () => {
    expect(landingTarget(customer(view()))).toEqual({ kind: 'system', to: '/projects' })
  })

  it('landing=system：平台方落到平台总控的项目一览', () => {
    expect(landingTarget(customer(view(), 'platform'))).toEqual({ kind: 'system', to: '/platform' })
  })

  it('landing=project：直接进这个项目的首页', () => {
    const s = customer(
      view({ canEnterSystem: false, landing: { kind: 'project', projectId: 'p2' } }),
    )
    expect(landingTarget(s)).toEqual({ kind: 'project', to: '/', search: { p: 'p2' } })
  })

  it('landing=null：没有任何可进入的项目', () => {
    const s = customer(view({ canEnterSystem: false, projects: [], landing: null }))
    expect(landingTarget(s)).toEqual({ kind: 'empty' })
  })

  it('access 缺失（旧服务端）：平台方走系统层，客户单位走项目层', () => {
    expect(landingTarget(customer(undefined, 'platform'))).toEqual({
      kind: 'system',
      to: '/platform',
    })
    expect(landingTarget(customer(undefined))).toEqual({ kind: 'project', to: '/' })
  })
})

describe('刷新 / 切租户后的落地层（看 level，不把项目里的系统账号弹回系统）', () => {
  it('level=system → 系统首页', () => {
    expect(levelTarget(customer(view()))).toEqual({ kind: 'system', to: '/projects' })
  })

  it('level=project 且记住当前项目 → 该项目首页', () => {
    const s = customer(view({ level: 'project', activeProjectId: 'p1' }))
    expect(levelTarget(s)).toEqual({ kind: 'project', to: '/', search: { p: 'p1' } })
  })

  it('level=project 但没有当前项目 → 空状态', () => {
    const s = customer(view({ level: 'project', canEnterSystem: false, activeProjectId: null }))
    expect(levelTarget(s)).toEqual({ kind: 'empty' })
  })

  it('系统账号在项目层刷新时留在项目层', () => {
    const s = customer(view({ level: 'project', activeProjectId: 'p2' }))
    expect(levelTarget(s).kind).toBe('project')
  })
})

describe('按层显示菜单', () => {
  it('系统账号在系统层：系统菜单可见、返回系统不出现', () => {
    const s = customer(view())
    expect(showSystemNav(s)).toBe(true)
    expect(canReturnToSystem(s)).toBe(false)
    expect(showProjectNav(s)).toBe(false)
  })

  it('系统账号进入项目后：只看项目菜单，出现返回系统', () => {
    const s = customer(view({ level: 'project', activeProjectId: 'p1' }))
    expect(showSystemNav(s)).toBe(false)
    expect(showProjectNav(s)).toBe(true)
    expect(canReturnToSystem(s)).toBe(true)
  })

  it('项目管理员（canEnterSystem=false）在任何页面都看不到系统菜单与返回系统', () => {
    const s = customer(view({ canEnterSystem: false, level: 'project', activeProjectId: 'p1' }))
    expect(showSystemNav(s)).toBe(false)
    expect(canReturnToSystem(s)).toBe(false)
    expect(canEnterSystem(s)).toBe(false)
  })

  it('access 缺失：平台方算系统层，客户单位算项目层', () => {
    expect(showSystemNav(customer(undefined, 'platform'))).toBe(true)
    expect(canEnterSystem(customer(undefined, 'platform'))).toBe(true)
    expect(showSystemNav(customer(undefined))).toBe(false)
    expect(showProjectNav(customer(undefined))).toBe(true)
  })
})

describe('当前项目与系统层', () => {
  it('当前项目名从 access.projects 取，不用再拉项目列表', () => {
    const s = customer(view({ level: 'project', activeProjectId: 'p2' }))
    expect(currentProjectName(s)).toBe('乙项目')
    expect(activeProjectId(s)).toBe('p2')
  })

  it('系统层的当前项目为空', () => {
    expect(currentProjectName(customer(view()))).toBeUndefined()
    expect(activeProjectId(customer(view()))).toBeUndefined()
  })

  it('系统层与项目层之间的去向', () => {
    expect(sessionLayer(customer(view()))).toBe('system')
    expect(sessionLayer(customer(view({ level: 'project' })))).toBe('project')
    expect(systemHome(customer(view(), 'platform'))).toEqual({ to: '/platform' })
  })
})

describe('项目管理员误入系统页', () => {
  it('只有项目级权限的账号敲系统层网址要落「没有权限」', () => {
    const s = customer(view({ canEnterSystem: false, level: 'project', activeProjectId: 'p1' }))
    expect(deniedSystemRoute(s, 'system')).toBe(true)
    expect(deniedSystemRoute(s, 'project')).toBe(false)
  })

  it('系统账号敲系统页不拦', () => {
    const s = customer(view({ level: 'project', activeProjectId: 'p1' }))
    expect(deniedSystemRoute(s, 'system')).toBe(false)
  })

  it('旧会话没有 access 时不在这里拦（维持外壳的旧重定向）', () => {
    expect(deniedSystemRoute(customer(undefined), 'system')).toBe(false)
  })
})

describe('返回系统：一个入口按层级逐级向上', () => {
  const platformRole = {
    tenantId: 'tp',
    tenantName: '平台总控',
    role: { key: 'platform.superadmin', name: '平台超级管理员' },
  }
  const platformMember = (
    access: AccessView | undefined,
    tenantKind: 'customer' | 'platform' = 'customer',
  ) => ({ ...customer(access, tenantKind), platform: platformRole }) as Session

  it('项目层的系统账号：回本单位系统层', () => {
    const s = customer(view({ level: 'project', activeProjectId: 'p1' }))
    expect(returnStep(s)).toBe('system')
  })

  it('客户单位系统层 + 平台身份：再按一次回平台总控', () => {
    expect(returnStep(platformMember(view()))).toBe('platform')
  })

  it('平台总控自身没有上一层', () => {
    expect(returnStep(platformMember(view(), 'platform'))).toBe('none')
  })

  it('项目管理员没有系统层可回', () => {
    const s = customer(view({ canEnterSystem: false, level: 'project', activeProjectId: 'p1' }))
    expect(returnStep(s)).toBe('none')
  })

  it('平台成员在客户单位里只有项目级权限：直接回平台总控', () => {
    const s = platformMember(
      view({ canEnterSystem: false, level: 'project', activeProjectId: 'p1' }),
    )
    expect(returnStep(s)).toBe('platform')
  })

  it('旧会话没有 access：平台身份在客户单位回平台总控，其余没有上层', () => {
    expect(returnStep(platformMember(undefined))).toBe('platform')
    expect(returnStep(customer(undefined))).toBe('none')
  })
})

describe('登录后真正去哪个路由', () => {
  const platformSession = () =>
    ({
      ...customer(view(), 'platform'),
      platform: {
        tenantId: 'tp',
        tenantName: '平台总控',
        role: { key: 'platform.superadmin', name: '平台超级管理员' },
      },
    }) as Session

  it('平台总控系统层落地优先于 next：不先闪项目页', () => {
    expect(loginTarget(platformSession(), '/?p=shaoshan')).toEqual({ to: '/platform' })
  })

  it('客户单位的系统账号：带站内 next 就去那里', () => {
    const s = customer(view())
    expect(loginTarget(s, '/devices')).toEqual({ to: '/devices' })
  })

  it('客户单位的系统账号：没有 next 去本单位系统首页', () => {
    expect(loginTarget(customer(view()), undefined)).toEqual({ to: '/projects' })
  })

  it('项目管理员：落到自己的项目首页', () => {
    const s = customer(
      view({ canEnterSystem: false, landing: { kind: 'project', projectId: 'p2' } }),
    )
    expect(loginTarget(s, undefined)).toEqual({ to: '/', search: { p: 'p2' } })
  })

  it('没有可进入的项目：停在根页由外壳给空状态', () => {
    const s = customer(view({ canEnterSystem: false, projects: [], landing: null }))
    expect(loginTarget(s, undefined)).toEqual({ to: '/' })
  })
})
