import { ORPCError } from '@orpc/client'
import { describe, expect, it } from 'vitest'
import { createZhijingClient, toUserFacingError } from '../src/index.js'

function recordingFetch(body: unknown, status = 200) {
  const calls: Request[] = []
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    calls.push(input instanceof Request ? input : new Request(input, init))
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }
  return { calls, fetch: fetch as typeof globalThis.fetch }
}

describe('createZhijingClient', () => {
  it('按契约路径发 GET 请求，查询参数来自入参', async () => {
    const { calls, fetch } = recordingFetch({ items: [], nextCursor: null })
    const client = createZhijingClient({
      baseUrl: 'http://api.test',
      headers: { authorization: 'Bearer t' },
      fetch,
    })
    const page = await client.project.list({ limit: 5, status: 'active' })
    expect(page).toEqual({ items: [], nextCursor: null })
    const url = new URL(calls[0]?.url ?? '')
    expect(calls[0]?.method).toBe('GET')
    expect(url.pathname).toBe('/v1/projects')
    expect(url.searchParams.get('limit')).toBe('5')
    expect(url.searchParams.get('status')).toBe('active')
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer t')
  })

  it('上下文里的幂等键写入 Idempotency-Key 请求头', async () => {
    const { calls, fetch } = recordingFetch({
      status: 'ok',
      service: 'api',
      version: '0',
      time: new Date().toISOString(),
    })
    const client = createZhijingClient({ baseUrl: 'http://api.test', fetch })
    await client.system.health(undefined, { context: { idempotencyKey: 'key-12345678' } })
    expect(calls[0]?.headers.get('idempotency-key')).toBe('key-12345678')
  })

  it('契约错误转成 原因 + 下一步', async () => {
    const { fetch } = recordingFetch(
      {
        defined: true,
        code: 'PERMISSION_DENIED',
        status: 403,
        message: 'x',
        data: { permission: 'project.project.read' },
      },
      403,
    )
    const client = createZhijingClient({ baseUrl: 'http://api.test', fetch })
    const error = await client.project.list({}).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ORPCError)
    const view = toUserFacingError(error)
    expect(view.key).toBe('PERMISSION_DENIED')
    expect(view.status).toBe(403)
    expect(view.action).toContain('管理员')
    expect(view.data).toEqual({ permission: 'project.project.read' })
  })

  it('非契约异常归为通用错误', () => {
    expect(toUserFacingError(new TypeError('fetch failed')).key).toBe('INTERNAL_ERROR')
  })
})
