import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it, vi } from 'vitest'

/**
 * S5（B1+B2 返工建议项）：auth-client 是手写的十个认证接口（为登录首屏瘦身，
 * 不走类型化客户端）。这里把 authApi 每个方法的 HTTP 方法＋路径与契约生成
 * 的 openapi.json 对照：契约改了路径/方法而手写端不跟，测试当场红。
 */
interface OpenApi {
  paths: Record<string, Record<string, unknown>>
}
const openapi = JSON.parse(
  readFileSync(new URL('../../../packages/sdk/openapi.json', import.meta.url), 'utf8'),
) as OpenApi

const calls: Array<{ method: string; path: string }> = []

beforeAll(() => {
  // auth-client 在模块顶层读 window.location.origin（浏览器环境）；Node 测试里先垫上
  vi.stubGlobal('window', { location: { origin: 'http://test.local' } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', path: url.pathname })
      return { ok: true, status: 200, json: async () => ({}) }
    }),
  )
})

describe('auth-client 与 openapi 契约对照', () => {
  it('十个方法的路径与方法都在 openapi 里存在且一致', async () => {
    const { authApi } = await import('../src/api/auth-client.ts')
    await authApi.login({ identifier: 'a@b.c', password: 'x' })
    await authApi.verifyTwoFactor({ code: '123456' })
    await authApi.logout()
    await authApi.session()
    await authApi.switchTenant({ tenantId: 't1' })
    await authApi.stepUp({ password: 'x' })
    await authApi.requestPasswordReset({ identifier: 'a@b.c' })
    await authApi.resetPassword({ token: 't', newPassword: 'y' })
    await authApi.preview.start({ roleKey: 'admin' })
    await authApi.preview.stop()

    // 手写端一共十个接口：多一个少一个都要先改这条期望，逼着同步核对契约
    expect(calls).toHaveLength(10)
    for (const c of calls) {
      const ops = openapi.paths[c.path]
      expect(ops, `openapi 里没有路径 ${c.path}`).toBeDefined()
      expect(
        ops?.[c.method.toLowerCase()],
        `openapi 的 ${c.path} 没有 ${c.method} 方法`,
      ).toBeDefined()
    }
    // 期望的十条逐条点名（防两个方法写成同一路径蒙混过关）
    expect(calls.map((c) => `${c.method} ${c.path}`).sort()).toEqual(
      [
        'DELETE /v1/auth/preview',
        'GET /v1/auth/session',
        'POST /v1/auth/login',
        'POST /v1/auth/login/two-factor',
        'POST /v1/auth/logout',
        'POST /v1/auth/password/reset',
        'POST /v1/auth/password/reset-request',
        'POST /v1/auth/preview',
        'POST /v1/auth/step-up',
        'POST /v1/auth/tenant',
      ].sort(),
    )
  })
})
