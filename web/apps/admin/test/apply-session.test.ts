import { QueryClient, QueryObserver } from '@tanstack/react-query'
import type { Session } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import { applySession, platformOnly, sessionKey } from '../src/auth/apply-session.ts'

/** 只用到 tenant 的最小会话（applySession 只看单位是否变了） */
const sessionIn = (id: string, kind: 'platform' | 'customer') =>
  ({ tenant: { id, kind, name: '测试文本：单位' } }) as unknown as Session

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const calls: string[] = []
  const observe = (key: readonly unknown[]) => {
    const observer = new QueryObserver(client, {
      queryKey: key,
      queryFn: async () => {
        calls.push(key.join('/'))
        return key.join('/')
      },
    })
    return observer.subscribe(() => {})
  }
  return { client, calls, observe }
}

describe('applySession：切换单位时不再用新会话重拉平台总控的查询', () => {
  it('平台总控 → 客户单位：平台查询被取消并清掉，不重拉；其余查询照常刷新', async () => {
    const { client, calls, observe } = setup()
    client.setQueryData(sessionKey, sessionIn('p', 'platform'))
    const stops = [
      observe(['platform', 'customers']),
      observe(['platform', 'projects']),
      observe(['notification', 'list']),
    ]
    await new Promise((r) => setTimeout(r, 0))
    expect(calls.sort()).toEqual(['notification/list', 'platform/customers', 'platform/projects'])
    calls.length = 0

    await applySession(client, sessionIn('c', 'customer'))
    expect(calls).toEqual(['notification/list'])
    expect(client.getQueryCache().findAll({ queryKey: ['platform'] })).toHaveLength(0)
    expect(client.getQueryData<Session>(sessionKey)?.tenant.id).toBe('c')
    for (const stop of stops) stop()
  })

  it('单位不变（以角色视角查看、结束查看）：平台查询照常保留', async () => {
    const { client, observe } = setup()
    client.setQueryData(sessionKey, sessionIn('p', 'platform'))
    const stop = observe(['platform', 'overview'])
    await new Promise((r) => setTimeout(r, 0))
    await applySession(client, sessionIn('p', 'platform'))
    expect(client.getQueryCache().findAll({ queryKey: ['platform'] })).toHaveLength(1)
    stop()
  })
})

describe('platformOnly：平台查询按缓存里的当前会话决定拉不拉', () => {
  it('切到客户会话后，旧页面重新挂上的平台查询不发请求；回到平台会话照常拉', async () => {
    const { client, calls } = setup()
    client.setQueryData(sessionKey, sessionIn('p', 'platform'))
    await applySession(client, sessionIn('c', 'customer'))
    const observer = new QueryObserver(client, {
      queryKey: ['platform', 'customers'],
      queryFn: async () => {
        calls.push('platform/customers')
        return 1
      },
      enabled: platformOnly(client),
    })
    const stop = observer.subscribe(() => {})
    await new Promise((r) => setTimeout(r, 0))
    expect(calls).toEqual([])
    stop()
    await applySession(client, sessionIn('p', 'platform'))
    const again = observer.subscribe(() => {})
    await new Promise((r) => setTimeout(r, 0))
    expect(calls).toEqual(['platform/customers'])
    again()
  })
})
