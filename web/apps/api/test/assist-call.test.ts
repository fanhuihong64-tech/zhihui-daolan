import { createHmac } from 'node:crypto'
import { ASSIST_SIGNAL_MAX_BYTES, PERMISSIONS } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import { createPrincipal } from '../src/context.js'
import {
  DEFAULT_TURN_TTL_SECONDS,
  iceServersFor,
  loadIceConfig,
  turnCredential,
} from '../src/modules/assist/ice.js'
import { UplinkProcessor } from '../src/modules/device/uplink.js'
import { type HubMessage, parseHubMessage } from '../src/realtime/hub.js'
import { forSubscriber } from '../src/realtime/router.js'

const A = '019a5d00-0000-7000-8000-00000000a5a1'
const B = '019a5d00-0000-7000-8000-00000000a5b1'
const U1 = '019a5d00-0000-7000-8000-0000000000b1'
const U2 = '019a5d00-0000-7000-8000-0000000000b2'
const D1 = '019a5d00-0000-7000-8000-0000000000d1'
const R1 = '019a5d00-0000-7000-8000-0000000000e1'
const C1 = '019a5d00-0000-7000-8000-0000000000e2'

const signal = {
  requestId: R1,
  callId: C1,
  kind: 'answer' as const,
  media: 'video' as const,
  data: { type: 'answer', sdp: 'v=0' },
}

describe('通话 ICE 服务器与 TURN 短期凭据', () => {
  const now = new Date(Date.UTC(2026, 10, 9, 8, 0, 0))
  const nowSec = Math.floor(now.getTime() / 1000)

  it('凭据格式：username = 过期时间戳:主体，credential = base64(HMAC-SHA1(密钥, username))', () => {
    const { username, credential } = turnCredential('s3cret', U1, nowSec + 60)
    expect(username).toBe(`${nowSec + 60}:${U1}`)
    expect(credential).toBe(createHmac('sha1', 's3cret').update(username).digest('base64'))
    expect(Buffer.from(credential, 'base64')).toHaveLength(20)
  })

  it('过期时间 = 现在 + TTL；同一主体不同时间凭据不同；不同密钥凭据不同', () => {
    const config = {
      turnUrls: ['turn:turn.test:3478', 'turns:turn.test:5349'],
      turnSecret: 'k1',
      ttlSeconds: 900,
      stunUrls: ['stun:stun.test:3478'],
    }
    const a = iceServersFor(config, U1, now)
    expect(a.ttlSeconds).toBe(900)
    expect(a.iceServers).toHaveLength(2)
    expect(a.iceServers[0]).toEqual({ urls: ['stun:stun.test:3478'] })
    const turn = a.iceServers[1]
    expect(turn?.urls).toEqual(config.turnUrls)
    const [exp, subject] = (turn?.username ?? '').split(':')
    expect(Number(exp)).toBe(nowSec + 900)
    expect(subject).toBe(U1)
    const later = iceServersFor(config, U1, new Date(now.getTime() + 1000))
    expect(later.iceServers[1]?.credential).not.toBe(turn?.credential)
    const other = iceServersFor({ ...config, turnSecret: 'k2' }, U1, now)
    expect(other.iceServers[1]?.credential).not.toBe(turn?.credential)
  })

  it('没配 TURN：只返回 STUN；什么都没配：空数组；只配地址不配密钥不发 TURN', () => {
    expect(iceServersFor(undefined, U1, now)).toEqual({
      iceServers: [],
      ttlSeconds: DEFAULT_TURN_TTL_SECONDS,
    })
    expect(iceServersFor(loadIceConfig({}), U1, now).iceServers).toEqual([])
    expect(
      iceServersFor(loadIceConfig({ STUN_URLS: 'stun:a.test:3478, stun:b.test:3478' }), U1, now)
        .iceServers,
    ).toEqual([{ urls: ['stun:a.test:3478', 'stun:b.test:3478'] }])
    expect(
      iceServersFor(loadIceConfig({ TURN_URLS: 'turn:t.test:3478' }), U1, now).iceServers,
    ).toEqual([])
  })

  it('环境变量：TTL 默认 3600，非法值回默认', () => {
    expect(loadIceConfig({}).ttlSeconds).toBe(3600)
    expect(loadIceConfig({ TURN_TTL_SECONDS: '120' }).ttlSeconds).toBe(120)
    expect(loadIceConfig({ TURN_TTL_SECONDS: 'abc' }).ttlSeconds).toBe(3600)
    expect(loadIceConfig({ TURN_TTL_SECONDS: '-5' }).ttlSeconds).toBe(3600)
    expect(loadIceConfig({ TURN_SECRET: '  ' }).turnSecret).toBeNull()
  })
})

describe('通话信令实时推送：只推给接单人', () => {
  const message: HubMessage = {
    kind: 'signal',
    tenantId: A,
    userId: U1,
    deviceId: D1,
    signal,
  }

  it('接单人本人收到；同租户别人、别的租户、没有处理权限的都收不到', () => {
    expect(forSubscriber(createPrincipal({ tenantId: A, userId: U1 }), message)).toEqual([
      { kind: 'signal', deviceId: D1, signal },
    ])
    expect(forSubscriber(createPrincipal({ tenantId: A, userId: U2 }), message)).toEqual([])
    expect(forSubscriber(createPrincipal({ tenantId: B, userId: U1 }), message)).toEqual([])
    const noPermission = createPrincipal({
      tenantId: A,
      userId: U1,
      permissions: new Set(PERMISSIONS.filter((p) => p !== 'assist.request.handle')),
    })
    expect(forSubscriber(noPermission, message)).toEqual([])
  })

  it('频道消息解析：signal 往返一致；信令格式不对或缺接收人丢弃', () => {
    expect(parseHubMessage(JSON.stringify(message))).toEqual(message)
    expect(
      parseHubMessage(JSON.stringify({ ...message, signal: { ...signal, kind: 'x' } })),
    ).toBeNull()
    const { userId: _u, ...noUser } = message
    expect(parseHubMessage(JSON.stringify(noUser))).toBeNull()
  })
})

describe('通话信令上行条目', () => {
  const log = () => {
    const lines: string[] = []
    const fn = (_: object, msg?: string) => lines.push(msg ?? '')
    return { lines, logger: { info: fn, warn: fn, error: fn } }
  }
  const base = {
    id: '019a5d00-0000-7000-8000-0000000000f9',
    deviceId: D1,
    tenantId: A,
    node: 'node-1',
    at: new Date(Date.UTC(2026, 10, 9, 8, 0, 0)).toISOString(),
    kind: 'signal' as const,
  }

  it('格式正确的交给求助服务（租户、设备、信令原样）；过大的、格式不对的丢弃', async () => {
    const calls: unknown[][] = []
    const { lines, logger } = log()
    const proc = new UplinkProcessor({} as never, logger, [], {
      signal: async (...args) => {
        calls.push(args)
      },
    })
    await proc.handle({ ...base, data: JSON.stringify(signal) })
    expect(calls).toEqual([[A, D1, signal]])
    const big = { ...signal, data: { sdp: 'x'.repeat(ASSIST_SIGNAL_MAX_BYTES) } }
    await proc.handle({ ...base, data: JSON.stringify(big) })
    expect(lines).toContain('通话信令过大，已丢弃')
    await proc.handle({ ...base, data: JSON.stringify({ ...signal, media: 'x' }) })
    expect(lines).toContain('通话信令格式不对，已丢弃')
    expect(calls).toHaveLength(1)
  })
})
