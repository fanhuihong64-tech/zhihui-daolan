import type { Permission, Session } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import { accessOf, NAV, SETTINGS_NAV, settingsEntry } from '../src/shell/nav.ts'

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
