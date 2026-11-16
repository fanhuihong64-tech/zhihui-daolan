import { Send } from 'lucide-react'
import { describe, expect, it } from 'vitest'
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

const access = (permissions: string[], platform = false): PaletteAccess => ({
  permissions: new Set(permissions),
  platform,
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
      access(['space.poi.create', 'project.project.create']),
    )
    expect(onProjects[0]?.title).toBe('新建项目「新馆」')
  })

  it('没有对应权限就不给新建', () => {
    expect(createActionsFor('什么都没有', '/space', access([]))).toEqual([])
    expect(createActionsFor('', '/space', access(['space.poi.create']))).toEqual([])
  })

  it('平台方在客户页可以就地开通客户', () => {
    const actions = createActionsFor(
      '某某景区',
      '/platform/customers',
      access(['platform.tenant.manage'], true),
    )
    expect(actions[0]?.title).toBe('开通客户')
  })
})
