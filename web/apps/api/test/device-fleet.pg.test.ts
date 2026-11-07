import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from 'node:crypto'
import {
  DEVICE_REDIS_KEYS,
  deviceCommandSchema,
  deviceSchema,
  deviceSlotSchema,
  deviceTokenSigningInput,
  PERMISSIONS,
} from '@zhijing/contract'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { createClient } from 'redis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { RedisDeviceBus } from '../src/modules/device/bus.js'
import { DeviceFleetService } from '../src/modules/device/fleet.pg.js'
import { RedisDeviceGuards } from '../src/modules/device/limits.js'
import { PgDeviceRepository } from '../src/modules/device/repository.pg.js'
import { DeviceTokenSigner } from '../src/modules/device/tokens.js'
import { UplinkProcessor } from '../src/modules/device/uplink.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000f1'
const OTHER = '019a5d00-0000-7000-8000-0000000000f2'
const USER = '019a5d00-0000-7000-8000-0000000000fa'
const redisUrl = process.env.TEST_REDIS_URL

/** 一台测试终端：P-256 密钥对 + 硬件指纹（协议测试客户端的最小实现） */
class Terminal {
  readonly key: KeyObject
  readonly spki: string
  readonly fingerprint: string
  registrationId = ''
  pollToken = ''
  deviceCode = ''
  constructor(readonly serial: string) {
    const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    this.key = pair.privateKey
    this.spki = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
    this.fingerprint = createHash('sha256')
      .update(`${serial}|android-id|02:00:00:00:00:01`)
      .digest('hex')
  }
  registerBody() {
    return {
      hardware: {
        fingerprint: this.fingerprint,
        model: 'RK3568 一体机',
        manufacturer: 'Rockchip',
        serialNumber: this.serial,
        macAddress: '02:00:00:00:00:01',
        osVersion: 'Android 11',
        appVersion: '0.3.0',
        screen: { widthPx: 1080, heightPx: 1920, densityDpi: 160, diagonalInches: 43 },
      },
      publicKey: { algorithm: 'ES256', spki: this.spki },
    }
  }
  tokenBody(
    deviceId: string,
    credentialId: string,
    overrides: { timestamp?: string; nonce?: string } = {},
  ) {
    const timestamp = overrides.timestamp ?? new Date().toISOString()
    const nonce = overrides.nonce ?? randomBytes(16).toString('base64url')
    const signature = sign(
      'sha256',
      Buffer.from(deviceTokenSigningInput({ deviceId, credentialId, timestamp, nonce })),
      {
        key: this.key,
        dsaEncoding: 'der',
      },
    ).toString('base64')
    return { deviceId, credentialId, timestamp, nonce, signature }
  }
}

describe.skipIf(!hasTestDatabase() || !redisUrl)(
  '设备闭环：两种激活、凭据、指令、上行（PostgreSQL + Redis）',
  () => {
    let database: TestDatabase
    let admin: pg.Client
    let pool: pg.Pool
    let app: FastifyInstance
    let redis: ReturnType<typeof createClient>
    let fleet: DeviceFleetService
    let uplink: UplinkProcessor
    let quota: number | null = null
    const signer = DeviceTokenSigner.ephemeral('t1')
    const ids: Record<string, string> = {}
    let permissions = new Set(PERMISSIONS)

    const call = async (
      method: string,
      url: string,
      body?: unknown,
      tenant = TENANT,
      ip = '10.0.0.1',
    ) => {
      const res = await app.inject({
        method: method as 'POST',
        url,
        headers: {
          'x-test-tenant': tenant,
          'content-type': 'application/json',
          'x-forwarded-for': ip,
        },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      })
      return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null }
    }

    beforeAll(async () => {
      database = await createTestDatabase()
      admin = new pg.Client({ connectionString: database.adminUrl })
      await admin.connect()
      for (const [id, slug] of [
        [TENANT, 'f1'],
        [OTHER, 'f2'],
      ])
        await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
          id,
          slug,
          slug,
        ])
      await admin.query(
        `insert into users (id, display_name, email) values ($1, '设备管理员', 'device-admin@example.test')`,
        [USER],
      )
      const project = await admin.query<{ id: string }>(
        `insert into projects (tenant_id, name, code, status, kind, address, languages, center)
       values ($1, '设备测试项目', 'DEV', 'active', 'scenic', '湖南省', '{zh}', 'SRID=4326;POINT(112.52 27.9)') returning id`,
        [TENANT],
      )
      ids.project = project.rows[0]?.id as string

      redis = createClient({ url: redisUrl })
      await redis.connect()
      pool = createPool({ url: database.appUrl })
      const db = createDatabase(pool)
      fleet = new DeviceFleetService({
        db,
        signer,
        bus: new RedisDeviceBus(redis),
        deviceQuota: async () => quota,
        gatewayUrl: 'ws://127.0.0.1:8080/v1/device/connect',
        adminUrl: 'http://localhost:5173',
      })
      const guards = new RedisDeviceGuards(redis)
      const runId = randomBytes(4).toString('hex')
      uplink = new UplinkProcessor(fleet, { info() {}, warn() {}, error() {} })
      app = await buildApp({
        logger: false,
        devices: new PgDeviceRepository(db),
        deviceFleet: fleet,
        deviceGuards: {
          // 每次运行独立的限流键（inject 的来源 IP 都是 127.0.0.1，计数会跨运行累积）
          hit: (key, limit, window) => guards.hit(`${runId}:${key}`, limit, window),
          claimNonce: (nonce, ttl) => guards.claimNonce(nonce, ttl),
        },
        resolvePrincipal: (request) =>
          createPrincipal({
            userId: USER,
            tenantId: String(request.headers['x-test-tenant'] ?? TENANT),
            permissions,
            stepUpAt: new Date(),
          }),
      })
      // 限流键按 IP；每次测试运行用新的 IP 段，避免上次运行留在 Redis 里的计数
      ids.ipBase = `10.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`
    }, 60_000)

    afterAll(async () => {
      await app?.close()
      await pool?.end()
      await admin?.end()
      if (redis?.isOpen) await redis.close()
      await database?.drop()
    })

    const ip = (n: number) => `${ids.ipBase}.${n}`

    it('路径 B：建设备位生成激活码 → 终端注册 → 输入激活码激活 → 拿到激活结果', async () => {
      const created = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '东门导览屏',
        orientation: 'portrait',
      })
      expect(created.status).toBe(200)
      expect(deviceSlotSchema.parse(created.body.slot).activationCode?.hint).toHaveLength(4)
      expect(created.body.activationCode.code).toMatch(
        /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/,
      )
      ids.slotB = created.body.slot.id
      ids.codeB = created.body.activationCode.code

      const t = new Terminal('SN-B-0001')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(1))
      expect(reg.status).toBe(200)
      expect(reg.body.deviceCode).toMatch(/^[2-9A-HJ-NP-Z]{8}$/)
      expect(reg.body.claimUrl).toContain(reg.body.deviceCode)
      Object.assign(t, reg.body)

      const pending = await call('POST', '/v1/device-auth/poll', {
        registrationId: t.registrationId,
        pollToken: t.pollToken,
        waitSeconds: 0,
      })
      expect(pending.body).toEqual({ state: 'pending', activation: null })

      // 小写、带空格也能识别
      const code = (ids.codeB as string).toLowerCase().replace(/-/g, ' ')
      const activated = await call(
        'POST',
        '/v1/device-auth/activate',
        { registrationId: t.registrationId, pollToken: t.pollToken, activationCode: code },
        TENANT,
        ip(1),
      )
      expect(activated.status).toBe(200)
      expect(activated.body.state).toBe('activated')
      expect(activated.body.activation).toMatchObject({
        tenantId: TENANT,
        slotId: ids.slotB,
        slotName: '东门导览屏',
        projectName: '设备测试项目',
      })
      ids.deviceB = activated.body.activation.deviceId
      ids.credB = activated.body.activation.credentialId

      const slot = await call('GET', `/v1/device-slots/${ids.slotB}`)
      expect(slot.body).toMatchObject({ status: 'active', currentDeviceId: ids.deviceB })
      expect(slot.body.activationCode.usedAt).not.toBeNull()
      const device = await call('GET', `/v1/devices/${ids.deviceB}`)
      expect(deviceSchema.parse(device.body)).toMatchObject({
        slotId: ids.slotB,
        lifecycle: 'active',
        status: 'never',
        health: 'unknown',
      })
      ids.terminalB = JSON.stringify({ serial: t.serial })
      ;(globalThis as Record<string, unknown>).terminalB = t
    })

    it('激活码一次性：用过的码、乱码、过期码都拒绝，且不泄露是哪种', async () => {
      const t = new Terminal('SN-B-0002')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(2))
      Object.assign(t, reg.body)
      const reused = await call(
        'POST',
        '/v1/device-auth/activate',
        { registrationId: t.registrationId, pollToken: t.pollToken, activationCode: ids.codeB },
        TENANT,
        ip(2),
      )
      expect(reused.status).toBe(400)
      expect(reused.body.code).toBe('ACTIVATION_CODE_INVALID')

      const fresh = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '西门指路机',
      })
      await admin.query(
        `update activation_codes set expires_at = now() - interval '1 minute' where slot_id = $1`,
        [fresh.body.slot.id],
      )
      const expired = await call(
        'POST',
        '/v1/device-auth/activate',
        {
          registrationId: t.registrationId,
          pollToken: t.pollToken,
          activationCode: fresh.body.activationCode.code,
        },
        TENANT,
        ip(2),
      )
      expect(expired.body.code).toBe('ACTIVATION_CODE_INVALID')

      const reissued = await call(
        'POST',
        `/v1/device-slots/${fresh.body.slot.id}/activation-code`,
        {},
      )
      expect(reissued.body.code).not.toBe(fresh.body.activationCode.code)
      ids.slotWest = fresh.body.slot.id
      ids.codeWest = reissued.body.code

      const wrongToken = await call(
        'POST',
        '/v1/device-auth/activate',
        {
          registrationId: t.registrationId,
          pollToken: 'x'.repeat(43),
          activationCode: ids.codeWest,
        },
        TENANT,
        ip(2),
      )
      expect(wrongToken.status).toBe(401)
      expect(wrongToken.body.code).toBe('DEVICE_REGISTRATION_INVALID')
    })

    it('换令牌：设备私钥签名通过；nonce 重放、时间偏差、伪造签名都拒绝', async () => {
      const t = (globalThis as Record<string, unknown>).terminalB as Terminal
      const body = t.tokenBody(ids.deviceB as string, ids.credB as string)
      const ok = await call('POST', '/v1/device-auth/token', body)
      expect(ok.status).toBe(200)
      const claims = signer.verify(ok.body.accessToken)
      expect(claims).toMatchObject({
        sub: ids.deviceB,
        tid: TENANT,
        pid: ids.project,
        sid: ids.slotB,
        cid: ids.credB,
      })
      expect(ok.body.gatewayUrl).toBe('ws://127.0.0.1:8080/v1/device/connect')

      expect((await call('POST', '/v1/device-auth/token', body)).body.code).toBe(
        'DEVICE_AUTH_FAILED',
      )
      const skewed = t.tokenBody(ids.deviceB as string, ids.credB as string, {
        timestamp: new Date(Date.now() - 600_000).toISOString(),
      })
      const skewedRes = await call('POST', '/v1/device-auth/token', skewed)
      expect(skewedRes.status).toBe(401)
      expect(skewedRes.body.code).toBe('DEVICE_CLOCK_SKEW')
      expect(Date.parse(skewedRes.body.data.serverTime)).toBeGreaterThan(0)
      const forged = new Terminal('SN-EVIL').tokenBody(ids.deviceB as string, ids.credB as string)
      expect((await call('POST', '/v1/device-auth/token', forged)).body.code).toBe(
        'DEVICE_AUTH_FAILED',
      )
    })

    it('路径 A：终端显示设备码 → 后台认领并当场新建设备位 → 长轮询秒级返回激活结果', async () => {
      const t = new Terminal('SN-A-0001')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(3))
      Object.assign(t, reg.body)
      const polling = call('POST', '/v1/device-auth/poll', {
        registrationId: t.registrationId,
        pollToken: t.pollToken,
        waitSeconds: 10,
      })
      const started = Date.now()
      await new Promise((r) => setTimeout(r, 300))
      const claimed = await call('POST', '/v1/device-slots/claim', {
        deviceCode: `${t.deviceCode.slice(0, 4).toLowerCase()}-${t.deviceCode.slice(4)}`,
        newSlot: { projectId: ids.project, name: '游客中心大屏' },
      })
      expect(claimed.status).toBe(200)
      expect(deviceSchema.parse(claimed.body)).toMatchObject({
        name: '游客中心大屏',
        model: 'RK3568 一体机',
        lifecycle: 'active',
      })
      const result = await polling
      expect(result.body.state).toBe('activated')
      expect(result.body.activation.deviceId).toBe(claimed.body.id)
      expect(Date.now() - started).toBeLessThan(3000)
      ids.deviceA = claimed.body.id
      ids.slotA = claimed.body.slotId
      ids.credA = result.body.activation.credentialId
      ;(globalThis as Record<string, unknown>).terminalA = t

      const again = await call('POST', '/v1/device-slots/claim', {
        deviceCode: t.deviceCode,
        slotId: ids.slotWest,
      })
      expect(again.body.code).toBe('DEVICE_CODE_INVALID')
    })

    it('设备码轮换：同一硬件重新注册后旧码失效', async () => {
      const t = new Terminal('SN-A-0002')
      const first = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(4))
      const second = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(4))
      expect(second.body.deviceCode).not.toBe(first.body.deviceCode)
      const old = await call('POST', '/v1/device-slots/claim', {
        deviceCode: first.body.deviceCode,
        slotId: ids.slotWest,
      })
      expect(old.body.code).toBe('DEVICE_CODE_INVALID')
      const stale = await call('POST', '/v1/device-auth/poll', {
        registrationId: first.body.registrationId,
        pollToken: first.body.pollToken,
        waitSeconds: 0,
      })
      expect(stale.body.state).toBe('superseded')
    })

    it('设备位已有在役设备：不勾换机拒绝；换机后旧设备退役、旧凭据不能再换令牌', async () => {
      const t = new Terminal('SN-A-0003')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(5))
      const occupied = await call('POST', '/v1/device-slots/claim', {
        deviceCode: reg.body.deviceCode,
        slotId: ids.slotB,
      })
      expect(occupied.status).toBe(409)
      expect(occupied.body).toMatchObject({
        code: 'DEVICE_SLOT_OCCUPIED',
        data: { slotId: ids.slotB, deviceId: ids.deviceB },
      })

      const replaced = await call('POST', '/v1/device-slots/claim', {
        deviceCode: reg.body.deviceCode,
        slotId: ids.slotB,
        replace: true,
      })
      expect(replaced.status).toBe(200)
      const old = await call('GET', `/v1/devices/${ids.deviceB}`)
      expect(old.body.lifecycle).toBe('retired')
      expect(await redis.exists(DEVICE_REDIS_KEYS.revoked(ids.credB as string))).toBe(1)
      const tB = (globalThis as Record<string, unknown>).terminalB as Terminal
      expect(
        (
          await call(
            'POST',
            '/v1/device-auth/token',
            tB.tokenBody(ids.deviceB as string, ids.credB as string),
          )
        ).body.code,
      ).toBe('DEVICE_RETIRED')
      ids.deviceB2 = replaced.body.id
    })

    it('越租户：别的租户认领不到本租户的设备位，也看不到设备与指令', async () => {
      const t = new Terminal('SN-X-0001')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(6))
      const cross = await call(
        'POST',
        '/v1/device-slots/claim',
        { deviceCode: reg.body.deviceCode, slotId: ids.slotWest },
        OTHER,
      )
      expect(cross.body.code).toBe('DEVICE_SLOT_NOT_FOUND')
      expect((await call('GET', `/v1/devices/${ids.deviceA}`, undefined, OTHER)).body.code).toBe(
        'DEVICE_NOT_FOUND',
      )
      expect((await call('GET', `/v1/device-slots/${ids.slotA}`, undefined, OTHER)).body.code).toBe(
        'DEVICE_SLOT_NOT_FOUND',
      )
      expect((await call('GET', '/v1/device-slots', undefined, OTHER)).body.items).toEqual([])
    })

    it('许可证额度：在役设备达到上限时拒绝激活', async () => {
      const active = await admin.query<{ n: string }>(
        `select count(*) as n from devices where lifecycle = 'active'`,
      )
      quota = Number(active.rows[0]?.n)
      const t = new Terminal('SN-Q-0001')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(7))
      const res = await call('POST', '/v1/device-slots/claim', {
        deviceCode: reg.body.deviceCode,
        slotId: ids.slotWest,
      })
      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({ code: 'DEVICE_QUOTA_EXCEEDED', data: { limit: quota } })
      quota = null
    })

    it('限流：同一硬件 10 分钟内注册超过 6 次被拒', async () => {
      const t = new Terminal(`SN-R-${Date.now()}`)
      const codes: number[] = []
      for (let i = 0; i < 7; i++)
        codes.push(
          (await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(8))).status,
        )
      expect(codes.slice(0, 6).every((s) => s === 200)).toBe(true)
      expect(codes[6]).toBe(429)
    })

    it('指令：离线排队；上线后补发到网关节点；回执推进到 succeeded，重复回执忽略', async () => {
      const queued = await call('POST', `/v1/devices/${ids.deviceA}/commands`, {
        kind: 'setVolume',
        params: { level: 35 },
      })
      expect(queued.status).toBe(200)
      expect(deviceCommandSchema.parse(queued.body).status).toBe('queued')

      const bad = await call('POST', `/v1/devices/${ids.deviceA}/commands`, {
        kind: 'setVolume',
        params: { level: 300 },
      })
      expect(bad.body.code).toBe('INVALID_COMMAND_PARAMS')

      // 模拟网关节点：订阅节点频道，写路由，然后上报上线
      const node = `test-node-${Date.now()}`
      const sub = redis.duplicate()
      await sub.connect()
      const received: Array<{ op: string; envelope?: { payload: { commandId: string } } }> = []
      await sub.subscribe(DEVICE_REDIS_KEYS.nodeChannel(node), (message) =>
        received.push(JSON.parse(message)),
      )
      await redis.set(DEVICE_REDIS_KEYS.route(ids.deviceA as string), node, { EX: 60 })
      await uplink.handle({
        id: `u-${Date.now()}-1`,
        kind: 'online',
        deviceId: ids.deviceA as string,
        tenantId: TENANT,
        node,
        at: new Date().toISOString(),
        data: '{}',
      })
      await new Promise((r) => setTimeout(r, 200))
      expect(received.map((m) => m.envelope?.payload.commandId)).toContain(queued.body.id)
      expect((await call('GET', `/v1/device-commands/${queued.body.id}`)).body.status).toBe(
        'delivered',
      )

      // 在线时直接下发
      const live = await call('POST', `/v1/devices/${ids.deviceA}/commands`, {
        kind: 'refreshContent',
      })
      expect(live.body.status).toBe('delivered')

      const ack = (phase: string) =>
        uplink.handle({
          id: `u-${Date.now()}-${phase}`,
          kind: 'ack',
          deviceId: ids.deviceA as string,
          tenantId: TENANT,
          node,
          at: new Date().toISOString(),
          data: JSON.stringify({
            commandId: queued.body.id,
            phase,
            error: null,
            result: phase === 'succeeded' ? { volume: 35 } : null,
          }),
        })
      await ack('received')
      expect((await call('GET', `/v1/device-commands/${queued.body.id}`)).body.status).toBe(
        'acknowledged',
      )
      await ack('succeeded')
      await ack('received')
      const done = await call('GET', `/v1/device-commands/${queued.body.id}`)
      expect(done.body).toMatchObject({ status: 'succeeded', result: { volume: 35 } })

      const session = await call('GET', `/v1/devices/${ids.deviceA}/session`)
      expect(session.body).toEqual({ deviceId: ids.deviceA, online: true, gatewayNode: node })
      const online = await call('GET', `/v1/devices/${ids.deviceA}`)
      expect(online.body.status).toBe('online')

      await uplink.handle({
        id: `u-${Date.now()}-off`,
        kind: 'offline',
        deviceId: ids.deviceA as string,
        tenantId: TENANT,
        node,
        at: new Date().toISOString(),
        data: '{"reason":"heartbeat_timeout"}',
      })
      expect((await call('GET', `/v1/devices/${ids.deviceA}`)).body.status).toBe('offline')
      await sub.close()
    })

    it('指令权限：没有 device.unit.reboot 不能下发重启；排队中的可以取消', async () => {
      permissions = new Set(PERMISSIONS.filter((p) => p !== 'device.unit.reboot'))
      const denied = await call('POST', `/v1/devices/${ids.deviceB2}/commands`, { kind: 'reboot' })
      expect(denied.status).toBe(403)
      expect(denied.body).toMatchObject({
        code: 'PERMISSION_DENIED',
        data: { permission: 'device.unit.reboot' },
      })
      permissions = new Set(PERMISSIONS)
      const cmd = await call('POST', `/v1/devices/${ids.deviceB2}/commands`, { kind: 'reboot' })
      const cancelled = await call('POST', `/v1/device-commands/${cmd.body.id}/cancel`, {})
      expect(cancelled.body.status).toBe('cancelled')
      expect((await call('POST', `/v1/device-commands/${cmd.body.id}/cancel`, {})).body.code).toBe(
        'COMMAND_NOT_CANCELLABLE',
      )
      const list = await call('GET', `/v1/devices/${ids.deviceB2}/commands?limit=10`)
      expect(list.body.items.map((c: { id: string }) => c.id)).toContain(cmd.body.id)
    })

    it('心跳：更新当前状态、落快照、健康规则判定过热为 critical', async () => {
      const heartbeat = {
        seq: 1,
        uptimeSeconds: 3600,
        network: { type: 'wifi', signal: 80, ip: '192.168.1.20' },
        storageTotalMb: 32_000,
        storageFreeMb: 12_000,
        memoryTotalMb: 4096,
        memoryFreeMb: 2048,
        cpuPercent: 23.5,
        temperatureC: 82,
        volume: 35,
        brightness: 80,
        screenOn: true,
        appVersion: '0.3.1',
        contentVersion: 'v57',
        clockSkewMs: 120,
      }
      await uplink.handle({
        id: `u-${Date.now()}-hb`,
        kind: 'heartbeat',
        deviceId: ids.deviceA as string,
        tenantId: TENANT,
        node: 'n',
        at: new Date().toISOString(),
        data: JSON.stringify(heartbeat),
      })
      const device = await call('GET', `/v1/devices/${ids.deviceA}`)
      expect(device.body).toMatchObject({
        status: 'online',
        health: 'critical',
        softwareVersion: '0.3.1',
        contentVersion: 'v57',
        ipAddress: '192.168.1.20',
      })
      expect(device.body.healthIssues.map((i: { code: string }) => i.code)).toEqual([
        'temperature_high',
      ])
      const snaps = await call('GET', `/v1/devices/${ids.deviceA}/heartbeats`)
      expect(snaps.body.items).toHaveLength(1)
      const events = await admin.query(
        `select type from outbox where tenant_id = $1 and type like 'device.%'`,
        [TENANT],
      )
      expect(new Set(events.rows.map((r) => r.type))).toEqual(
        new Set([
          'device.slot.updated',
          'device.unit.activated',
          'device.unit.retired',
          'device.command.created',
          'device.command.updated',
          'device.unit.online',
          'device.unit.offline',
          'device.unit.health_changed',
        ]),
      )
    })

    it('吊销与退役：凭据失效、设备位回到待安装；数据范围外的设备按 ID 取不到', async () => {
      const revoked = await call('POST', `/v1/devices/${ids.deviceA}/revoke`, {})
      expect(revoked.status).toBe(200)
      // 离线期间被吊销的终端：签名正确也换不到令牌，且拿到明确的错误码（据此清凭据）
      const tA = (globalThis as Record<string, unknown>).terminalA as Terminal
      const afterRevoke = await call(
        'POST',
        '/v1/device-auth/token',
        tA.tokenBody(ids.deviceA as string, ids.credA as string),
      )
      expect(afterRevoke.status).toBe(401)
      expect(afterRevoke.body.code).toBe('DEVICE_CREDENTIAL_REVOKED')
      const retired = await call('POST', `/v1/devices/${ids.deviceA}/retire`, {})
      expect(retired.body.lifecycle).toBe('retired')
      expect((await call('GET', `/v1/device-slots/${ids.slotA}`)).body).toMatchObject({
        status: 'pending',
        currentDeviceId: null,
      })
      const audit = await admin.query(
        `select action from audit_events where tenant_id = $1 and action like 'device.%'`,
        [TENANT],
      )
      expect(audit.rows.map((r) => r.action)).toEqual(
        expect.arrayContaining([
          'device.activated',
          'device.revoked',
          'device.retired',
          'device.command.created',
        ]),
      )

      const inScope = {
        tenantId: TENANT,
        userId: USER,
        scope: {
          kind: 'projects' as const,
          projectIds: [ids.project as string],
          regions: [],
          userId: USER,
        },
      }
      expect((await fleet.getDevice(inScope, ids.deviceB2 as string)).id).toBe(ids.deviceB2)
      const outOfScope = { ...inScope, scope: { ...inScope.scope, projectIds: [] } }
      await expect(fleet.getDevice(outOfScope, ids.deviceB2 as string)).rejects.toMatchObject({
        code: 'DEVICE_NOT_FOUND',
      })
    })
  },
)
