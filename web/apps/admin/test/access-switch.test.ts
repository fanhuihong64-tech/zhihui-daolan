import { ORPCError } from '@orpc/client'
import type { AccessView, Session } from '@zhijing/contract'
import { describe, expect, it, vi } from 'vitest'
import { enterProjectFlow, enterSystemFlow } from '../src/auth/access-switch.ts'

const view = (overrides: Partial<AccessView> = {}): AccessView => ({
  level: 'project',
  canEnterSystem: true,
  activeProjectId: 'p1',
  projects: [
    { id: 'p1', name: '甲项目', roleKey: 'tenant.admin' },
    { id: 'p2', name: '乙项目', roleKey: 'tenant.admin' },
  ],
  landing: { kind: 'system' },
  ...overrides,
})

const session = (access: AccessView): Session =>
  ({
    tenant: { id: 't1', name: '测试单位', kind: 'customer' },
    permissions: [],
    features: [],
    access,
  }) as unknown as Session

const denied = (code: 'PROJECT_ACCESS_DENIED' | 'SYSTEM_ACCESS_DENIED') =>
  new ORPCError(code, { status: 403 })

function deps(current: Session) {
  return {
    apply: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    notify: vi.fn(),
    go: vi.fn(),
    session: current,
  }
}

describe('进入项目：会话整体替换', () => {
  it('成功后用返回的会话替换本地会话，并跳到该项目首页', async () => {
    const next = session(view({ activeProjectId: 'p2' }))
    const d = deps(session(view()))
    const outcome = await enterProjectFlow('p2', {
      ...d,
      enterProject: async () => next,
    })
    expect(outcome).toBe('entered')
    expect(d.apply).toHaveBeenCalledWith(next)
    expect(d.go).toHaveBeenCalledWith({ to: '/', search: { p: 'p2' } })
    expect(d.refresh).not.toHaveBeenCalled()
  })

  it('403 PROJECT_ACCESS_DENIED：按错误目录提示、刷新会话，不显示错误码', async () => {
    const d = deps(session(view()))
    const outcome = await enterProjectFlow('gone', {
      ...d,
      enterProject: async () => {
        throw denied('PROJECT_ACCESS_DENIED')
      },
    })
    expect(outcome).toBe('denied')
    expect(d.apply).not.toHaveBeenCalled()
    expect(d.go).not.toHaveBeenCalled()
    expect(d.refresh).toHaveBeenCalledTimes(1)
    const [message] = d.notify.mock.calls[0] as unknown as [{ description: string }]
    expect(message.description).toContain('这个项目不在你的数据范围里')
    expect(message.description).not.toContain('PROJECT_ACCESS_DENIED')
  })

  it('其它错误只提示，不刷新会话', async () => {
    const d = deps(session(view()))
    const outcome = await enterProjectFlow('p1', {
      ...d,
      enterProject: async () => {
        throw new ORPCError('INTERNAL_ERROR', { status: 500 })
      },
    })
    expect(outcome).toBe('failed')
    expect(d.refresh).not.toHaveBeenCalled()
    expect(d.notify).toHaveBeenCalledTimes(1)
  })
})

describe('返回系统：会话整体替换', () => {
  it('成功后在系统层落到系统首页', async () => {
    const next = session(view({ level: 'system', activeProjectId: null }))
    const d = deps(session(view()))
    const outcome = await enterSystemFlow({ ...d, enterSystem: async () => next })
    expect(outcome).toBe('entered')
    expect(d.apply).toHaveBeenCalledWith(next)
    expect(d.go).toHaveBeenCalledWith({ to: '/projects' })
  })

  it('平台方返回系统落到平台总控', async () => {
    const platform = {
      ...session(view({ level: 'system', activeProjectId: null })),
      tenant: { id: 'tp', name: '平台', kind: 'platform' },
    } as Session
    const d = deps(platform)
    await enterSystemFlow({ ...d, enterSystem: async () => platform })
    expect(d.go).toHaveBeenCalledWith({ to: '/platform' })
  })

  it('403 SYSTEM_ACCESS_DENIED：提示后直接回当前项目，不显示错误码', async () => {
    const d = deps(session(view()))
    const outcome = await enterSystemFlow({
      ...d,
      enterSystem: async () => {
        throw denied('SYSTEM_ACCESS_DENIED')
      },
    })
    expect(outcome).toBe('denied')
    expect(d.go).toHaveBeenCalledWith({ to: '/', search: { p: 'p1' } })
    const [message] = d.notify.mock.calls[0] as unknown as [{ description: string }]
    expect(message.description).toContain('当前账号没有系统层访问权')
    expect(message.description).not.toContain('SYSTEM_ACCESS_DENIED')
  })
})
