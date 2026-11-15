import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from 'node:crypto'
import {
  ACTIVATION_CODE_LENGTH,
  DEVICE_CODE_LENGTH,
  DEVICE_REDIS_KEYS,
  deviceCommandSchema,
  deviceRotateSigningInput,
  deviceSchema,
  deviceSlotSchema,
  deviceTokenSigningInput,
  PERMISSIONS,
  SHORT_ACTIVATION_CODE_LENGTH,
} from '@zhijing/contract'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { createClient } from 'redis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { duplicateRedisClient } from '../src/infra/infrastructure.js'
import { RedisDeviceBus } from '../src/modules/device/bus.js'
import { DeviceFleetService } from '../src/modules/device/fleet.pg.js'
import { RedisDeviceGuards } from '../src/modules/device/limits.js'
import { PgDeviceRepository } from '../src/modules/device/repository.pg.js'
import { DeviceTokenSigner } from '../src/modules/device/tokens.js'
import { UplinkProcessor } from '../src/modules/device/uplink.js'
import { UploadSigner } from '../src/modules/device/uploads.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000f1'
const OTHER = '019a5d00-0000-7000-8000-0000000000f2'
const USER = '019a5d00-0000-7000-8000-0000000000fa'
const redisUrl = process.env.TEST_REDIS_URL

/** 一台测试终端：P-256 密钥对 + 硬件指纹（协议测试客户端的最小实现） */
class Terminal {
  key: KeyObject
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
  /** 轮换：生成新密钥对，旧私钥与新私钥各签同一原文；返回请求体与新私钥（轮换成功后替换） */
  rotateBody(deviceId: string, credentialId: string, overrides: { forgeNew?: boolean } = {}) {
    const next = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const spki = next.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
    const timestamp = new Date().toISOString()
    const nonce = randomBytes(16).toString('base64url')
    const message = Buffer.from(
      deviceRotateSigningInput({
        deviceId,
        credentialId,
        timestamp,
        nonce,
        newPublicKey: { algorithm: 'ES256', spki },
      }),
    )
    const sig = (key: KeyObject) =>
      sign('sha256', message, { key, dsaEncoding: 'der' }).toString('base64')
    return {
      body: {
        deviceId,
        credentialId,
        timestamp,
        nonce,
        newPublicKey: { algorithm: 'ES256' as const, spki },
        signature: sig(this.key),
        // 伪造：拿旧私钥冒充新私钥签名（不持有新私钥）
        newSignature: sig(overrides.forgeNew ? this.key : next.privateKey),
      },
      nextKey: next.privateKey,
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

/** 按字母表与分组拼出完整码的正则（长度跟着 contract 常量走，不写死位数） */
function codePattern(length: number, group: number): RegExp {
  const chunk = '[2-9A-HJ-NP-Z]'
  const groups = Math.ceil(length / group)
  return new RegExp(`^${Array.from({ length: groups }, () => `${chunk}{${group}}`).join('-')}$`)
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
    const storage = new MemoryObjectStorage()
    const uploadSigner = new UploadSigner('test-upload-secret', 'http://api.test')
    const ids: Record<string, string> = {}
    let runId = ''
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
        uploads: uploadSigner,
      })
      const guards = new RedisDeviceGuards(redis)
      runId = randomBytes(4).toString('hex')
      uplink = new UplinkProcessor(fleet, { info() {}, warn() {}, error() {} })
      app = await buildApp({
        logger: false,
        devices: new PgDeviceRepository(db),
        deviceFleet: fleet,
        storage,
        screenshotUploads: { storage, signer: uploadSigner },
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

    /** 某个设备位的全部激活码行：看哪些已用、哪些已作废 */
    const codeRows = async (slotId: string) =>
      (
        await admin.query<{ format: string; used_at: Date | null; voided_at: Date | null }>(
          `select format, used_at, voided_at from activation_codes where slot_id = $1 order by created_at`,
          [slotId],
        )
      ).rows

    /** inject 的来源 IP 都是 127.0.0.1；激活密集的用例先清掉 IP 计数，只验本用例要验的规则 */
    const resetIpLimit = () => redis.del(`zj:rl:${runId}:act:ip:127.0.0.1`)

    it('路径 B：建设备位生成激活码 → 终端注册 → 输入激活码激活 → 拿到激活结果', async () => {
      const created = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '东门导览屏',
        orientation: 'portrait',
      })
      expect(created.status, JSON.stringify(created.body)).toBe(200)
      expect(deviceSlotSchema.parse(created.body.slot).activationCode?.hint).toHaveLength(4)
      expect(created.body.activationCode.code).toMatch(codePattern(ACTIVATION_CODE_LENGTH, 4))
      ids.slotB = created.body.slot.id
      ids.codeB = created.body.activationCode.code

      const t = new Terminal('SN-B-0001')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(1))
      expect(reg.status).toBe(200)
      expect(reg.body.deviceCode).toMatch(new RegExp(`^[2-9A-HJ-NP-Z]{${DEVICE_CODE_LENGTH}}$`))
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

    it('凭据轮换：旧新私钥双签通过后换成新凭据；旧凭据吊销并进网关吊销表；重放与伪造都拒绝', async () => {
      const t = (globalThis as Record<string, unknown>).terminalB as Terminal
      const deviceId = ids.deviceB as string
      const oldCred = ids.credB as string

      const forged = t.rotateBody(deviceId, oldCred, { forgeNew: true })
      expect((await call('POST', '/v1/device-auth/rotate', forged.body)).body.code).toBe(
        'DEVICE_AUTH_FAILED',
      )

      const { body, nextKey } = t.rotateBody(deviceId, oldCred)
      const rotated = await call('POST', '/v1/device-auth/rotate', body)
      expect(rotated.status, JSON.stringify(rotated.body)).toBe(200)
      expect(rotated.body.credentialId).not.toBe(oldCred)
      // 同一 nonce 重放：拒绝（即便旧凭据已不是 active，也先被 nonce 拦下）
      expect((await call('POST', '/v1/device-auth/rotate', body)).body.code).toBe(
        'DEVICE_AUTH_FAILED',
      )
      expect(await redis.exists(DEVICE_REDIS_KEYS.revoked(oldCred))).toBe(1)
      const creds = await admin.query<{ id: string; status: string }>(
        'select id, status from device_credentials where device_id = $1 order by issued_at',
        [deviceId],
      )
      expect(creds.rows.map((r) => r.status)).toEqual(['rotated', 'active'])

      // 旧凭据（旧私钥签名正确）换令牌：明确告诉它已吊销
      const stale = await call('POST', '/v1/device-auth/token', t.tokenBody(deviceId, oldCred))
      expect(stale.body.code).toBe('DEVICE_CREDENTIAL_REVOKED')
      // 旧凭据再轮换一次：也拒绝
      const again = t.rotateBody(deviceId, oldCred)
      expect((await call('POST', '/v1/device-auth/rotate', again.body)).body.code).toBe(
        'DEVICE_CREDENTIAL_REVOKED',
      )

      t.key = nextKey
      ids.credB = rotated.body.credentialId as string
      const fresh = await call('POST', '/v1/device-auth/token', t.tokenBody(deviceId, ids.credB))
      expect(fresh.status).toBe(200)
      expect(signer.verify(fresh.body.accessToken, new Date())?.cid).toBe(ids.credB)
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
        deviceCode: `${t.deviceCode.slice(0, 3).toLowerCase()}-${t.deviceCode.slice(3)}`,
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

    it('激活码两种长度：后台发 6 位短码 → 终端激活；旧 12 位长码仍能用', async () => {
      const slot = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '短码入口屏',
      })
      const short = await call('POST', `/v1/device-slots/${slot.body.slot.id}/activation-code`, {
        format: 'short',
        activationCodeTtlMinutes: 30,
      })
      expect(short.status).toBe(200)
      expect(short.body.format).toBe('short')
      expect(short.body.code).toMatch(codePattern(SHORT_ACTIVATION_CODE_LENGTH, 3))

      const t = new Terminal('SN-SHORT-1')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(20))
      Object.assign(t, reg.body)
      // 小写 + 空格也认
      const activated = await call(
        'POST',
        '/v1/device-auth/activate',
        {
          registrationId: t.registrationId,
          pollToken: t.pollToken,
          activationCode: (short.body.code as string).toLowerCase().replace(/-/g, ' '),
        },
        TENANT,
        ip(20),
      )
      expect(activated.status, JSON.stringify(activated.body)).toBe(200)
      expect(activated.body.state).toBe('activated')
      expect(activated.body.activation.slotId).toBe(slot.body.slot.id)

      // 旧标签上印的 12 位长码继续有效
      const oldSlot = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '旧标签入口屏',
      })
      expect(oldSlot.body.activationCode.format).toBe('long')
      expect(oldSlot.body.activationCode.code).toMatch(codePattern(ACTIVATION_CODE_LENGTH, 4))
      const t2 = new Terminal('SN-SHORT-2')
      const reg2 = await call('POST', '/v1/device-auth/register', t2.registerBody(), TENANT, ip(21))
      Object.assign(t2, reg2.body)
      const longActivated = await call(
        'POST',
        '/v1/device-auth/activate',
        {
          registrationId: t2.registrationId,
          pollToken: t2.pollToken,
          activationCode: oldSlot.body.activationCode.code,
        },
        TENANT,
        ip(21),
      )
      expect(longActivated.status, JSON.stringify(longActivated.body)).toBe(200)
      expect(longActivated.body.state).toBe('activated')
      expect(longActivated.body.activation.slotId).toBe(oldSlot.body.slot.id)
    })

    it('激活码只收 6 位与 12 位：7 位、11 位、含 0/O/1/I 都拒绝', async () => {
      const bad = async (serial: string, ipAddr: string, codes: string[]) => {
        const t = new Terminal(serial)
        const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ipAddr)
        Object.assign(t, reg.body)
        for (const code of codes) {
          const res = await call(
            'POST',
            '/v1/device-auth/activate',
            { registrationId: t.registrationId, pollToken: t.pollToken, activationCode: code },
            TENANT,
            ipAddr,
          )
          expect(res.status, `${code} ${JSON.stringify(res.body)}`).toBe(400)
          expect(res.body.code).toBe('ACTIVATION_CODE_INVALID')
        }
      }
      await bad('SN-LEN-1', ip(22), ['ABCDEFG', 'ABCDEFGHJKL', 'ABCDE1'])
      // 每次注册只有 5 次激活额度，剩下几个易混字符换一台终端验
      await bad('SN-LEN-2', ip(23), ['ABCDE0', 'ABCDEO', 'ABCDEI'])
    })

    it('长短码并存：发短码不作废标签长码，用哪张只消耗哪张', async () => {
      await resetIpLimit()
      const slot = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '长短码并存屏',
      })
      const slotId = slot.body.slot.id as string
      const labelLong = slot.body.activationCode.code as string
      const short = await call('POST', `/v1/device-slots/${slotId}/activation-code`, {
        format: 'short',
      })

      // 发短码之后两张都活着
      const live = await codeRows(slotId)
      expect(live.map((r) => r.format).sort()).toEqual(['long', 'short'])
      expect(live.every((r) => r.voided_at === null)).toBe(true)

      // 先用短码激活：只消耗短码，长码仍有效
      const t1 = new Terminal('SN-BOTH-1')
      const reg1 = await call('POST', '/v1/device-auth/register', t1.registerBody(), TENANT, ip(24))
      Object.assign(t1, reg1.body)
      const byShort = await call(
        'POST',
        '/v1/device-auth/activate',
        {
          registrationId: t1.registrationId,
          pollToken: t1.pollToken,
          activationCode: short.body.code,
        },
        TENANT,
        ip(24),
      )
      expect(byShort.status, JSON.stringify(byShort.body)).toBe(200)
      const afterShort = await codeRows(slotId)
      const longRow = afterShort.find((r) => r.format === 'long')
      expect(longRow?.voided_at).toBeNull()
      expect(longRow?.used_at).toBeNull()

      // 再用长码激活（设备位已绑定，沿用现有 replace=true 换机语义）：长码没有因短码作废
      const t2 = new Terminal('SN-BOTH-2')
      const reg2 = await call('POST', '/v1/device-auth/register', t2.registerBody(), TENANT, ip(25))
      Object.assign(t2, reg2.body)
      const byLong = await call(
        'POST',
        '/v1/device-auth/activate',
        {
          registrationId: t2.registrationId,
          pollToken: t2.pollToken,
          activationCode: labelLong,
        },
        TENANT,
        ip(25),
      )
      expect(byLong.status, JSON.stringify(byLong.body)).toBe(200)
      const afterLong = await codeRows(slotId)
      expect(afterLong.filter((r) => r.voided_at === null)).toHaveLength(2)
      expect(afterLong.every((r) => r.used_at !== null)).toBe(true)

      // 两张都用过：再用短码拒绝
      const t3 = new Terminal('SN-BOTH-3')
      const reg3 = await call('POST', '/v1/device-auth/register', t3.registerBody(), TENANT, ip(26))
      Object.assign(t3, reg3.body)
      const reused = await call(
        'POST',
        '/v1/device-auth/activate',
        {
          registrationId: t3.registrationId,
          pollToken: t3.pollToken,
          activationCode: short.body.code,
        },
        TENANT,
        ip(26),
      )
      expect(reused.body.code).toBe('ACTIVATION_CODE_INVALID')
    })

    it('连发两次短码：第一张短码被拒，标签长码仍有效', async () => {
      await resetIpLimit()
      const slot = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '连发短码屏',
      })
      const slotId = slot.body.slot.id as string
      const labelLong = slot.body.activationCode.code as string
      const firstShort = await call('POST', `/v1/device-slots/${slotId}/activation-code`, {
        format: 'short',
      })
      const secondShort = await call('POST', `/v1/device-slots/${slotId}/activation-code`, {
        format: 'short',
      })

      const rows = await codeRows(slotId)
      expect(rows.map((r) => r.format)).toEqual(['long', 'short', 'short'])
      expect(rows[0]?.voided_at).toBeNull()
      expect(rows[1]?.voided_at).not.toBeNull()
      expect(rows[2]?.voided_at).toBeNull()

      const t1 = new Terminal('SN-TWICE-1')
      const reg1 = await call('POST', '/v1/device-auth/register', t1.registerBody(), TENANT, ip(27))
      Object.assign(t1, reg1.body)
      const stale = await call(
        'POST',
        '/v1/device-auth/activate',
        {
          registrationId: t1.registrationId,
          pollToken: t1.pollToken,
          activationCode: firstShort.body.code,
        },
        TENANT,
        ip(27),
      )
      expect(stale.body.code).toBe('ACTIVATION_CODE_INVALID')

      const t2 = new Terminal('SN-TWICE-2')
      const reg2 = await call('POST', '/v1/device-auth/register', t2.registerBody(), TENANT, ip(28))
      Object.assign(t2, reg2.body)
      const fresh = await call(
        'POST',
        '/v1/device-auth/activate',
        {
          registrationId: t2.registrationId,
          pollToken: t2.pollToken,
          activationCode: secondShort.body.code,
        },
        TENANT,
        ip(28),
      )
      expect(fresh.status, JSON.stringify(fresh.body)).toBe(200)

      // 长码没被短码动过，仍能激活（换机）
      const t3 = new Terminal('SN-TWICE-3')
      const reg3 = await call('POST', '/v1/device-auth/register', t3.registerBody(), TENANT, ip(29))
      Object.assign(t3, reg3.body)
      const byLong = await call(
        'POST',
        '/v1/device-auth/activate',
        {
          registrationId: t3.registrationId,
          pollToken: t3.pollToken,
          activationCode: labelLong,
        },
        TENANT,
        ip(29),
      )
      expect(byLong.status, JSON.stringify(byLong.body)).toBe(200)
    })

    it('发长码作废所有未用旧码：先前短码和旧长码都拒绝', async () => {
      await resetIpLimit()
      const slot = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '长码清场屏',
      })
      const slotId = slot.body.slot.id as string
      const oldLong = slot.body.activationCode.code as string
      const short = await call('POST', `/v1/device-slots/${slotId}/activation-code`, {
        format: 'short',
      })
      const newLong = await call('POST', `/v1/device-slots/${slotId}/activation-code`, {})

      const rows = await codeRows(slotId)
      expect(rows.map((r) => r.format)).toEqual(['long', 'short', 'long'])
      expect(rows[0]?.voided_at).not.toBeNull()
      expect(rows[1]?.voided_at).not.toBeNull()
      expect(rows[2]?.voided_at).toBeNull()

      const t = new Terminal('SN-CLEAR-1')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(30))
      Object.assign(t, reg.body)
      for (const code of [oldLong, short.body.code]) {
        const res = await call(
          'POST',
          '/v1/device-auth/activate',
          { registrationId: t.registrationId, pollToken: t.pollToken, activationCode: code },
          TENANT,
          ip(30),
        )
        expect(res.body.code, `${code} ${JSON.stringify(res.body)}`).toBe('ACTIVATION_CODE_INVALID')
      }
      const ok = await call(
        'POST',
        '/v1/device-auth/activate',
        {
          registrationId: t.registrationId,
          pollToken: t.pollToken,
          activationCode: newLong.body.code,
        },
        TENANT,
        ip(30),
      )
      expect(ok.status, JSON.stringify(ok.body)).toBe(200)
    })

    it('短码过期后拒绝；标签长码不受影响', async () => {
      await resetIpLimit()
      const slot = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '过期短码屏',
      })
      const slotId = slot.body.slot.id as string
      const labelLong = slot.body.activationCode.code as string
      const expiring = await call('POST', `/v1/device-slots/${slotId}/activation-code`, {
        format: 'short',
        activationCodeTtlMinutes: 5,
      })
      await admin.query(
        `update activation_codes set expires_at = now() - interval '1 minute' where slot_id = $1 and format = 'short'`,
        [slotId],
      )
      const t = new Terminal('SN-EXP-1')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(31))
      Object.assign(t, reg.body)
      const expired = await call(
        'POST',
        '/v1/device-auth/activate',
        {
          registrationId: t.registrationId,
          pollToken: t.pollToken,
          activationCode: expiring.body.code,
        },
        TENANT,
        ip(31),
      )
      expect(expired.body.code).toBe('ACTIVATION_CODE_INVALID')

      // 长码仍在有效期内，能正常激活
      const ok = await call(
        'POST',
        '/v1/device-auth/activate',
        {
          registrationId: t.registrationId,
          pollToken: t.pollToken,
          activationCode: labelLong,
        },
        TENANT,
        ip(31),
      )
      expect(ok.status, JSON.stringify(ok.body)).toBe(200)
    })

    it('短码输错计入同一限流：同一注册 5 次后第 6 次被拒', async () => {
      // 让这次只由「同一注册 5 次」这条规则拦住，验的是短码与长码共用同一失败计数
      await resetIpLimit()
      const t = new Terminal('SN-RATE-1')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT, ip(29))
      Object.assign(t, reg.body)
      for (const code of ['ABCDE2', 'ABCDE3', 'ABCDE4', 'ABCDE5', 'ABCDE6']) {
        const res = await call(
          'POST',
          '/v1/device-auth/activate',
          { registrationId: t.registrationId, pollToken: t.pollToken, activationCode: code },
          TENANT,
          ip(29),
        )
        expect(res.body.code, `${code} ${JSON.stringify(res.body)}`).toBe('ACTIVATION_CODE_INVALID')
      }
      const blocked = await call(
        'POST',
        '/v1/device-auth/activate',
        { registrationId: t.registrationId, pollToken: t.pollToken, activationCode: 'ABCDE7' },
        TENANT,
        ip(29),
      )
      expect(blocked.status).toBe(429)
      expect(blocked.body.code).toBe('RATE_LIMITED')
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
      const sub = duplicateRedisClient(redis, { warn() {} } as never)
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

    it('批量指令：按设备分别返回，未知设备单独报错不影响其他台；坏参数整批拒绝', async () => {
      const unknown = '019a5d00-0000-7000-8000-00000000dead'
      const batch = await call('POST', '/v1/device-commands/batch', {
        deviceIds: [ids.deviceA, unknown, ids.deviceA],
        kind: 'setVolume',
        params: { level: 40 },
      })
      expect(batch.status, JSON.stringify(batch.body)).toBe(200)
      expect(batch.body.items).toHaveLength(2)
      const [ok, bad] = batch.body.items
      expect(ok).toMatchObject({ deviceId: ids.deviceA, error: null })
      expect(deviceCommandSchema.parse(ok.command)).toMatchObject({ kind: 'setVolume' })
      expect(bad).toMatchObject({
        deviceId: unknown,
        command: null,
        error: { code: 'DEVICE_NOT_FOUND' },
      })

      const invalid = await call('POST', '/v1/device-commands/batch', {
        deviceIds: [ids.deviceA],
        kind: 'setVolume',
        params: { level: 300 },
      })
      expect(invalid.body.code).toBe('INVALID_COMMAND_PARAMS')

      permissions = new Set([...PERMISSIONS].filter((p) => p !== 'device.unit.reboot'))
      const denied = await call('POST', '/v1/device-commands/batch', {
        deviceIds: [ids.deviceA],
        kind: 'reboot',
        params: {},
      })
      permissions = new Set(PERMISSIONS)
      expect(denied.body.code).toBe('PERMISSION_DENIED')
    })

    it('截屏原图：指令带签名上传地址；终端 PUT JPEG；后台拿到 10 分钟查看地址；签名用途互不通用', async () => {
      const created = await call('POST', `/v1/devices/${ids.deviceA}/commands`, {
        kind: 'screenshot',
        params: { maxWidth: 1280 },
      })
      expect(created.status, JSON.stringify(created.body)).toBe(200)
      const uploadUrl = new URL(created.body.params.uploadUrl as string)
      expect(uploadUrl.origin).toBe('http://api.test')
      expect(uploadUrl.searchParams.get('m')).toBe('put')
      const path = `${uploadUrl.pathname}${uploadUrl.search}`

      const none = await call('GET', `/v1/device-commands/${created.body.id}/screenshot`)
      expect(none.body).toEqual({ url: null, expiresAt: null, objectKey: null, bytes: null })

      const notJpeg = await app.inject({
        method: 'PUT',
        url: path,
        headers: { 'content-type': 'image/jpeg' },
        payload: Buffer.from('not an image'),
      })
      expect(notJpeg.statusCode).toBe(400)
      // 构造的最小 JPEG 字节（SOI + APP0 头），不是真实截图
      const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(2048)])
      const put = await app.inject({
        method: 'PUT',
        url: path,
        headers: { 'content-type': 'image/jpeg' },
        payload: jpeg,
      })
      expect(put.statusCode, put.body).toBe(201)
      // 上传地址不能拿来读
      expect((await app.inject({ method: 'GET', url: path })).statusCode).toBe(403)

      const shot = await call('GET', `/v1/device-commands/${created.body.id}/screenshot`)
      expect(shot.body).toMatchObject({ bytes: jpeg.length })
      expect(shot.body.objectKey).toContain(created.body.id)
      const view = new URL(shot.body.url as string)
      const got = await app.inject({ method: 'GET', url: `${view.pathname}${view.search}` })
      expect(got.statusCode).toBe(200)
      expect(got.headers['content-type']).toBe('image/jpeg')
      expect(Buffer.compare(got.rawPayload, jpeg)).toBe(0)
      // 查看地址也不能拿来写
      const overwrite = await app.inject({
        method: 'PUT',
        url: `${view.pathname}${view.search}`,
        headers: { 'content-type': 'image/jpeg' },
        payload: jpeg,
      })
      expect(overwrite.statusCode).toBe(403)
      await call('POST', `/v1/device-commands/${created.body.id}/cancel`, {})
    })

    it('离线心跳补报：按时钟偏差校正后入历史并标 backfilled；不改当前状态；重复补报不重复入库', async () => {
      const before = await call('GET', `/v1/devices/${ids.deviceA}`)
      const base = Date.now() - 3 * 3_600_000
      const sample = (i: number) => ({
        at: new Date(base + i * 300_000 + 2000).toISOString(),
        heartbeat: {
          seq: 100 + i,
          uptimeSeconds: 600 + i * 300,
          network: { type: 'ethernet', signal: null, ip: null },
          storageTotalMb: null,
          storageFreeMb: null,
          memoryTotalMb: null,
          memoryFreeMb: null,
          cpuPercent: null,
          temperatureC: null,
          volume: 30,
          brightness: 70,
          screenOn: true,
          appVersion: '0.3.1',
          contentVersion: null,
          clockSkewMs: 2000,
        },
      })
      const summary = {
        offlineFrom: new Date(base).toISOString(),
        offlineTo: new Date(base + 3_600_000).toISOString(),
        samples: [
          sample(0),
          sample(1),
          sample(2),
          { ...sample(3), at: new Date(Date.now() + 86_400_000).toISOString() },
        ],
        dropped: 0,
        reboots: 0,
      }
      const entry = (id: string) => ({
        id,
        kind: 'event' as const,
        deviceId: ids.deviceA as string,
        tenantId: TENANT,
        node: 'n',
        at: new Date().toISOString(),
        data: JSON.stringify({
          kind: 'offlineSummary',
          level: 'info',
          message: '离线补报',
          data: summary,
        }),
      })
      await uplink.handle(entry(`u-${Date.now()}-off1`))
      // 终端重发（不同条目 id）：同一时刻的样本跳过
      await uplink.handle(entry(`u-${Date.now()}-off2`))

      const snaps = await call(
        'GET',
        `/v1/devices/${ids.deviceA}/heartbeats?since=${encodeURIComponent(new Date(base - 60_000).toISOString())}&limit=50`,
      )
      const backfilled = snaps.body.items.filter((h: { backfilled: boolean }) => h.backfilled)
      expect(backfilled).toHaveLength(3)
      // 终端时钟快 2 秒：入库时间校正回整 5 分钟
      expect(
        backfilled
          .map((h: { receivedAt: string }) => Date.parse(h.receivedAt) - base)
          .sort((a: number, b: number) => a - b),
      ).toEqual([0, 300_000, 600_000])
      expect(backfilled[0].payload).not.toHaveProperty('backfilled')
      const after = await call('GET', `/v1/devices/${ids.deviceA}`)
      expect(after.body.lastSeenAt).toBe(before.body.lastSeenAt)
      expect(after.body.health).toBe(before.body.health)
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
