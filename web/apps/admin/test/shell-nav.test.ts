import type { Permission, Session } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import {
  accessOf,
  NAV,
  PLATFORM_NAV,
  PROJECTS_NAV,
  SETTINGS_NAV,
  settingsEntry,
  visibleNav,
} from '../src/shell/nav.ts'

function session(permissions: Permission[], features: Session['features'] = []): Session {
  return { permissions, features } as unknown as Session
}

const byId = (id: string) => {
  const def = [...NAV, ...SETTINGS_NAV].find((d) => d.id === id)
  if (!def) throw new Error(id)
  return def
}

describe('accessOf', () => {
  it('没有权限要求的入口始终可进', () => {
    expect(accessOf(session([]), byId('home'))).toEqual({ state: 'ok' })
  })

  it('有任一权限点即可进', () => {
    expect(accessOf(session(['release.version.submit'], ['release']), byId('release'))).toEqual({
      state: 'ok',
    })
  })

  it('功能包没开通时整个隐藏，即使有权限点', () => {
    expect(accessOf(session(['release.version.read'], []), byId('release'))).toEqual({
      state: 'hidden',
    })
  })

  it('实时翻译跟着「多语言语音」功能包：没开通隐藏，开通后按 ai.livetranslate.use 判断', () => {
    expect(accessOf(session(['ai.livetranslate.use'], []), byId('translate')).state).toBe('hidden')
    expect(accessOf(session(['ai.livetranslate.use'], ['voice']), byId('translate'))).toEqual({
      state: 'ok',
    })
    expect(accessOf(session([], ['voice']), byId('translate')).state).toBe('denied')
  })

  it('缺权限点时置灰并用中文说明缺哪个权限', () => {
    const a = accessOf(session([]), byId('device'))
    expect(a.state).toBe('denied')
    if (a.state === 'denied') expect(a.reason).toMatch(/^当前角色没有「.+」权限/)
  })
})

describe('settingsEntry', () => {
  it('指向第一个有权限的设置页', () => {
    const e = settingsEntry(session(['identity.audit.read']))
    expect(e.access.state).toBe('ok')
    expect(e.def.to).toBe('/settings/audit')
  })

  it('一个设置页都进不去时置灰', () => {
    expect(settingsEntry(session([])).access.state).toBe('denied')
  })
})

describe('第三版侧栏', () => {
  it('项目工作区：最上面「全部项目」，接着「概览」，不再有「工作台」', () => {
    expect(NAV.slice(0, 2).map((d) => [d.id, d.label, d.to])).toEqual([
      ['project', '全部项目', '/projects'],
      ['home', '概览', '/'],
    ])
    expect(NAV.some((d) => d.label === '工作台')).toBe(false)
  })

  it('「全部项目」与命令面板用的 PROJECTS_NAV 一致', () => {
    const top = byId('project')
    expect([top.label, top.to, top.anyOf]).toEqual([
      PROJECTS_NAV.label,
      PROJECTS_NAV.to,
      PROJECTS_NAV.anyOf,
    ])
  })

  it('没有项目读取权限时侧栏不显示「全部项目」，「概览」始终在', () => {
    const ids = visibleNav(session([]), NAV).map((d) => d.id)
    expect(ids).not.toContain('project')
    expect(ids[0]).toBe('home')
    const withRead = visibleNav(session(['project.project.read']), NAV).map((d) => d.id)
    expect(withRead.slice(0, 2)).toEqual(['project', 'home'])
  })

  it('平台总控第一项是「项目一览」，指向 /platform', () => {
    expect([PLATFORM_NAV[0]?.label, PLATFORM_NAV[0]?.to]).toEqual(['项目一览', '/platform'])
  })

  it('「数据」有查看权限才出现在侧栏', () => {
    const all = Object.keys(permissionAll()) as never[]
    expect(visibleNav(session(all, ['release', 'voice']), NAV).map((d) => d.id)).toContain(
      'insight',
    )
    const noRead = all.filter((p) => p !== ('insight.stats.read' as never))
    expect(visibleNav(session(noRead, ['release', 'voice']), NAV).map((d) => d.id)).not.toContain(
      'insight',
    )
  })
})

function permissionAll(): Record<string, true> {
  const out: Record<string, true> = {}
  for (const d of NAV) for (const p of d.anyOf ?? []) out[p] = true
  return out
}
