import { Send } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { ACTIONS } from '../src/components/command-palette/actions/index.ts'
import { createActionsFor } from '../src/components/command-palette/create-actions.ts'
import {
  navActionForPath,
  type PaletteAccess,
  type PaletteAction,
  visibleActions,
} from '../src/components/command-palette/registry.ts'

const action = (id: string, page: string, extra: Partial<PaletteAction> = {}): PaletteAction => ({
  id,
  page,
  title: id,
  group: '操作',
  icon: Send,
  run: () => {},
  ...extra,
})

const SYSTEM = { system: true, canEnterSystem: true }

const access = (
  permissions: string[],
  platform = false,
  layer: { system?: boolean; canEnterSystem?: boolean } = {},
): PaletteAccess => ({
  permissions: new Set(permissions),
  platform,
  system: layer.system ?? false,
  canEnterSystem: layer.canEnterSystem ?? false,
  projectId: 'p1',
})

/** 项目管理员：只有项目级权限，进不了系统层 */
const projectAdmin = (): PaletteAccess => ({
  permissions: new Set([
    'project.project.read',
    'space.poi.read',
    'space.poi.create',
    'space.space.read',
    'device.unit.read',
    'device.slot.read',
    'identity.member.read',
  ]),
  platform: false,
  system: false,
  canEnterSystem: false,
  projectId: 'p1',
})

describe('动作注册表', () => {
  it('没有权限的动作不出现，有任一权限就出现', () => {
    const actions = [
      action('publish', '/release', { permissions: ['release.version.publish'] }),
      action('read', '/release', {
        permissions: ['release.version.read', 'release.version.submit'],
      }),
      action('open', '/release'),
    ]
    expect(visibleActions(actions, access([])).map((a) => a.id)).toEqual(['open'])
    expect(visibleActions(actions, access(['release.version.submit'])).map((a) => a.id)).toEqual([
      'read',
      'open',
    ])
  })

  it('平台专属动作只在平台方会话出现', () => {
    const actions = [action('platform', '/platform', { platformOnly: true })]
    expect(visibleActions(actions, access(['platform.tenant.read']))).toHaveLength(0)
    expect(visibleActions(actions, access(['platform.tenant.read'], true))).toHaveLength(1)
  })

  it('项目管理员看不到「全部项目」与新建设置类系统动作', () => {
    const titles = visibleActions(ACTIONS, projectAdmin()).map((a) => a.title)
    expect(titles).not.toContain('全部项目')
    expect(titles).not.toContain('新建项目')
    expect(titles).not.toContain('成员')
    expect(titles).not.toContain('角色与权限')
    // 项目层自己的动作还在
    expect(titles).toContain('空间与点位')
  })

  it('系统层账号在系统层能看到「全部项目」', () => {
    const titles = visibleActions(
      ACTIONS,
      access(['project.project.read', 'identity.member.read'], false, SYSTEM),
    ).map((a) => a.title)
    expect(titles).toContain('全部项目')
    expect(titles).toContain('成员')
  })

  it('系统级账号回到项目层后，系统动作同样收起（只有切换块能回系统）', () => {
    const titles = visibleActions(
      ACTIONS,
      access(['project.project.read', 'identity.member.read'], false, { canEnterSystem: true }),
    ).map((a) => a.title)
    expect(titles).not.toContain('全部项目')
    expect(titles).not.toContain('成员')
  })

  it('最近访问按最长路由前缀找回页面入口', () => {
    const actions = [
      action('devices', '/devices', { nav: true }),
      action('preview', '/devices/preview', { nav: true }),
      action('release', '/release', { nav: true }),
    ]
    expect(navActionForPath(actions, '/devices/preview')?.id).toBe('preview')
    expect(navActionForPath(actions, '/devices/abc')?.id).toBe('devices')
    expect(navActionForPath(actions, '/devices')?.id).toBe('devices')
    expect(navActionForPath(actions, '/release')?.id).toBe('release')
    expect(navActionForPath(actions, '/space')).toBeUndefined()
  })
})

describe('搜不到时的新建动作', () => {
  it('按当前页面与权限挑最顺手的一个', () => {
    const onSpace = createActionsFor(
      '揽月亭',
      '/space',
      access(['space.poi.create', 'project.project.create', 'device.slot.manage']),
    )
    expect(onSpace[0]?.title).toBe('新建点位「揽月亭」')

    const onProjects = createActionsFor(
      '新馆',
      '/projects',
      access(['space.poi.create', 'project.project.create'], false, SYSTEM),
    )
    expect(onProjects[0]?.title).toBe('新建项目「新馆」')
  })

  it('项目管理员在项目层不给「新建项目」', () => {
    const titles = createActionsFor('新馆', '/projects', projectAdmin()).map((a) => a.title)
    expect(titles.some((t) => t.startsWith('新建项目'))).toBe(false)
    expect(titles).toContain('新建点位「新馆」')
  })

  it('没有对应权限就不给新建', () => {
    expect(createActionsFor('什么都没有', '/space', access([]))).toEqual([])
    expect(createActionsFor('', '/space', access(['space.poi.create']))).toEqual([])
  })

  it('平台方在客户页可以就地开通客户', () => {
    const actions = createActionsFor(
      '某某景区',
      '/platform/customers',
      access(['platform.tenant.manage'], true, SYSTEM),
    )
    expect(actions[0]?.title).toBe('开通客户')
  })
})
