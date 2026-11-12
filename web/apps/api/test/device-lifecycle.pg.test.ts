import { createHash, generateKeyPairSync, type KeyObject, randomBytes } from 'node:crypto'
import { DEVICE_REDIS_KEYS, PERMISSIONS } from '@zhijing/contract'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { MemoryObjectStorage } from '@zhijing/storage'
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
import { UploadSigner } from '../src/modules/device/uploads.js'
import { DownloadSigner } from '../src/modules/release/downloads.js'
import { ReleaseService } from '../src/modules/release/service.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000f7'
const OTHER = '019a5d00-0000-7000-8000-0000000000f8'
const USER = '019a5d00-0000-7000-8000-0000000000f9'
const redisUrl = process.env.TEST_REDIS_URL

/** 测试终端（同 device-fleet 的最小实现） */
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
}

describe.skipIf(!hasTestDatabase() || !redisUrl)(
  '真机反馈修复：删除、再激活、认领选位、改位、配置同步（PostgreSQL + Redis）',
  () => {
    let database: TestDatabase
    let admin: pg.Client
    let pool: pg.Pool
    let app: FastifyInstance
    let redis: ReturnType<typeof createClient>
    let uplink: UplinkProcessor
    let releases: ReleaseService
    const signer = DeviceTokenSigner.ephemeral('t7')
    const storage = new MemoryObjectStorage()
    const ids: Record<string, string> = {}
    const permissions = new Set(PERMISSIONS)

    let ipCounter = 0
    const call = async (method: string, url: string, body?: unknown, tenant = TENANT) => {
      // 注册/激活按来源 IP 限流：每次调用换一个来源段，避免同 IP 计数累积误伤
      ipCounter += 1
      // 来源 IP 按次轮换（inject 的 remoteAddress 才是 request.ip 的来源；
      // 只写 x-forwarded-for 头在未开 trustProxy 时不生效，曾导致激活数超 20 后整组 429）
      const sourceIp = `${ids.ipBase}.${Math.floor(ipCounter / 250) % 250}.${ipCounter % 250}`
      const res = await app.inject({
        method: method as 'POST',
        url,
        remoteAddress: sourceIp,
        headers: {
          'x-test-tenant': tenant,
          'content-type': 'application/json',
          'x-forwarded-for': sourceIp,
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
        [TENANT, 'f7'],
        [OTHER, 'f8'],
      ])
        await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
          id,
          slug,
          slug,
        ])
      await admin.query(
        `insert into users (id, display_name, email) values ($1, '设备管理员', 'lc-admin@example.test')`,
        [USER],
      )
      const project = await admin.query<{ id: string }>(
        `insert into projects (tenant_id, name, code, status, kind, address, languages, center)
       values ($1, '生命周期测试项目', 'LC', 'active', 'scenic', '湖南省', '{zh}', 'SRID=4326;POINT(112.52 27.9)') returning id`,
        [TENANT],
      )
      ids.project = project.rows[0]?.id as string
      const otherProject = await admin.query<{ id: string }>(
        `insert into projects (tenant_id, name, code) values ($1, '别家项目', 'OTH') returning id`,
        [OTHER],
      )
      ids.otherProject = otherProject.rows[0]?.id as string
      const space = await admin.query<{ id: string }>(
        `insert into spaces (tenant_id, project_id, name) values ($1, $2, '{"zh":"大厅"}') returning id`,
        [TENANT, ids.project],
      )
      ids.space = space.rows[0]?.id as string
      const otherSpace = await admin.query<{ id: string }>(
        `insert into spaces (tenant_id, project_id, name) values ($1, $2, '{"zh":"别家空间"}') returning id`,
        [OTHER, ids.otherProject],
      )
      ids.otherSpace = otherSpace.rows[0]?.id as string

      redis = createClient({ url: redisUrl })
      await redis.connect()
      pool = createPool({ url: database.appUrl })
      const db = createDatabase(pool)
      const fleet = new DeviceFleetService({
        db,
        signer,
        bus: new RedisDeviceBus(redis),
        gatewayUrl: 'ws://127.0.0.1:8080/v1/device/connect',
        adminUrl: 'http://localhost:5173',
        uploads: new UploadSigner('test-upload-secret', 'http://api.test'),
      })
      releases = new ReleaseService({
        db,
        storage,
        fleet,
        downloads: new DownloadSigner('test-secret', 'http://placeholder'),
        signingKey: null,
        enqueueBuild: async () => {},
        enqueueSchedule: async () => {},
      })
      fleet.setDeviceReplacedHook((tx, info) =>
        releases.inheritOnReplace(tx, info.oldDeviceId, info.newDeviceId),
      )
      const guards = new RedisDeviceGuards(redis)
      const runId = randomBytes(4).toString('hex')
      uplink = new UplinkProcessor(fleet, { info() {}, warn() {}, error() {} })
      app = await buildApp({
        logger: false,
        devices: new PgDeviceRepository(db),
        deviceFleet: fleet,
        storage,
        deviceGuards: {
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
      ids.ipBase = `10.${Math.floor(Math.random() * 200) + 10}`
    }, 60_000)

    afterAll(async () => {
      await app?.close()
      await pool?.end()
      await admin?.end()
      if (redis?.isOpen) await redis.close()
      await database?.drop()
    })

    /** 建设备位（可带位置）→ 注册终端 → 用激活码激活，返回三方 ID */
    const activateNew = async (
      serial: string,
      slotInput: Record<string, unknown> = {},
    ): Promise<{ slotId: string; deviceId: string; credentialId: string; code: string }> => {
      const created = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: `位-${serial}`,
        ...slotInput,
      })
      expect(created.status).toBe(200)
      const t = new Terminal(serial)
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT)
      expect(reg.status).toBe(200)
      Object.assign(t, reg.body)
      const activated = await call('POST', '/v1/device-auth/activate', {
        registrationId: t.registrationId,
        pollToken: t.pollToken,
        activationCode: created.body.activationCode.code,
      })
      expect(activated.status).toBe(200)
      expect(activated.body.state).toBe('activated')
      return {
        slotId: created.body.slot.id,
        deviceId: activated.body.activation.deviceId,
        credentialId: activated.body.activation.credentialId,
        code: created.body.activationCode.code,
      }
    }

    const uplinkOf = (kind: string, deviceId: string, data: unknown = {}) =>
      uplink.handle({
        id: `u-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
        kind: kind as never,
        deviceId,
        tenantId: TENANT,
        node: 'test-node',
        at: new Date().toISOString(),
        data: typeof data === 'string' ? data : JSON.stringify(data),
      })
    const ack = (deviceId: string, commandId: string, phase: string, result: unknown = null) =>
      uplinkOf('ack', deviceId, {
        commandId,
        phase,
        error: phase === 'failed' ? { code: 'APPLY_FAILED', message: '终端应用失败' } : null,
        result,
      })
    const heartbeat = (deviceId: string, volume: number, brightness = 80) =>
      uplinkOf('heartbeat', deviceId, {
        seq: 1,
        uptimeSeconds: 3600,
        network: { type: 'wifi', signal: 80, ip: '192.168.1.30' },
        storageTotalMb: 32_000,
        storageFreeMb: 12_000,
        memoryTotalMb: 4096,
        memoryFreeMb: 2048,
        cpuPercent: 20,
        temperatureC: 50,
        volume,
        brightness,
        screenOn: true,
        appVersion: '0.3.1',
        contentVersion: 'v57',
        clockSkewMs: 0,
      })

    it('配置同步：下发记期望、成功回执把实际值回写 telemetry（不再停在旧值）', async () => {
      const { slotId, deviceId } = await activateNew('SN-CFG-1')
      await heartbeat(deviceId, 60)
      let device = await call('GET', `/v1/devices/${deviceId}`)
      expect(device.body.telemetry.volume).toBe(60)
      expect(device.body.configStatus).toBeNull()

      const cmd = await call('POST', `/v1/devices/${deviceId}/commands`, {
        kind: 'setVolume',
        params: { level: 80 },
      })
      expect(cmd.status).toBe(200)
      device = await call('GET', `/v1/devices/${deviceId}`)
      expect(device.body.desiredConfig).toEqual({ volume: 80 })
      expect(device.body.configStatus).toBe('syncing')
      const slot = await call('GET', `/v1/device-slots/${slotId}`)
      expect(slot.body.desiredConfig).toEqual({ volume: 80 })
      expect(slot.body.configStatus).toBe('syncing')

      await ack(deviceId, cmd.body.id, 'succeeded', { volume: 80 })
      device = await call('GET', `/v1/devices/${deviceId}`)
      // 关键回归点：回执 result.volume=80 必须回写，不等下一次心跳
      expect(device.body.telemetry.volume).toBe(80)
      expect(device.body.configStatus).toBe('synced')
      const slotAfter = await call('GET', `/v1/device-slots/${slotId}`)
      expect(slotAfter.body.configStatus).toBe('synced')
    })

    it('配置同步：旧终端回执不带 result，用指令目标值回写实际', async () => {
      const { deviceId } = await activateNew('SN-CFG-2')
      const cmd = await call('POST', `/v1/devices/${deviceId}/commands`, {
        kind: 'setBrightness',
        params: { level: 70 },
      })
      await ack(deviceId, cmd.body.id, 'succeeded', null)
      const device = await call('GET', `/v1/devices/${deviceId}`)
      expect(device.body.desiredConfig).toEqual({ brightness: 70 })
      expect(device.body.configStatus).toBe('synced')
    })

    it('配置同步：失败为 failed；实际追上转 synced；漂移后重连对账自动补下且不重复', async () => {
      const { deviceId } = await activateNew('SN-CFG-3')
      await heartbeat(deviceId, 30)
      const failed = await call('POST', `/v1/devices/${deviceId}/commands`, {
        kind: 'setVolume',
        params: { level: 50 },
      })
      await ack(deviceId, failed.body.id, 'failed')
      let device = await call('GET', `/v1/devices/${deviceId}`)
      expect(device.body.configStatus).toBe('failed')

      // 现场把音量调到期望值（心跳上报）→ 就算有过失败也算已生效
      await heartbeat(deviceId, 50)
      device = await call('GET', `/v1/devices/${deviceId}`)
      expect(device.body.configStatus).toBe('synced')

      // 再下到 90 并成功，随后物理按键改到 40 → 漂移 syncing
      const ok = await call('POST', `/v1/devices/${deviceId}/commands`, {
        kind: 'setVolume',
        params: { level: 90 },
      })
      await ack(deviceId, ok.body.id, 'succeeded', { volume: 90 })
      await heartbeat(deviceId, 40)
      device = await call('GET', `/v1/devices/${deviceId}`)
      expect(device.body.configStatus).toBe('syncing')

      // 对账节流看指令创建时间：把旧指令拨到 2 分钟前，再上线触发对账
      await admin.query(
        `update device_commands set created_at = now() - interval '2 minutes' where device_id = $1`,
        [deviceId],
      )
      await uplinkOf('online', deviceId)
      const commands = await call('GET', `/v1/devices/${deviceId}/commands?limit=50`)
      const reconcile = (
        commands.body.items as Array<{ kind: string; params: { level?: number }; status: string }>
      ).filter((c) => c.kind === 'setVolume' && c.params.level === 90 && c.status === 'queued')
      expect(reconcile).toHaveLength(1)
      // 再次上线：已有未完结的同类指令，不重复下发
      await uplinkOf('online', deviceId)
      const again = await call('GET', `/v1/devices/${deviceId}/commands?limit=50`)
      const still = (again.body.items as Array<{ kind: string; status: string }>).filter(
        (c) => c.kind === 'setVolume' && c.status === 'queued',
      )
      expect(still).toHaveLength(1)
    })

    it('改位：PATCH 与 place 都同步设备位置，并给在役设备落 refreshContent 指令', async () => {
      const { slotId, deviceId } = await activateNew('SN-POS-1', {
        spaceId: ids.space,
        position: { pixel: { x: 100, y: 200 }, floor: 0 },
        heading: 90,
      })
      let device = await call('GET', `/v1/devices/${deviceId}`)
      expect(device.body.position).toEqual({ pixel: { x: 100, y: 200 }, floor: 0 })

      let slot = await call('GET', `/v1/device-slots/${slotId}`)
      const patched = await call('PATCH', `/v1/device-slots/${slotId}`, {
        id: slotId,
        expectedVersion: slot.body.version,
        position: { pixel: { x: 300, y: 400 }, floor: 1 },
        heading: 180,
      })
      expect(patched.status).toBe(200)
      expect(patched.body.position).toEqual({ pixel: { x: 300, y: 400 }, floor: 1 })
      expect(patched.body.heading).toBe(180)
      device = await call('GET', `/v1/devices/${deviceId}`)
      // 此前设备行坐标停在激活那一刻；现在跟随设备位
      expect(device.body.position).toEqual({ pixel: { x: 300, y: 400 }, floor: 1 })

      slot = await call('GET', `/v1/device-slots/${slotId}`)
      const placed = await call('POST', '/v1/device-slots/place', {
        items: [
          {
            id: slotId,
            expectedVersion: slot.body.version,
            spaceId: ids.space,
            pixel: { x: 500, y: 600 },
            floor: 0,
          },
        ],
      })
      expect(placed.status).toBe(200)
      device = await call('GET', `/v1/devices/${deviceId}`)
      expect(device.body.position).toEqual({ pixel: { x: 500, y: 600 }, floor: 0 })

      const commands = await call('GET', `/v1/devices/${deviceId}/commands?limit=50`)
      const refreshes = (commands.body.items as Array<{ kind: string }>).filter(
        (c) => c.kind === 'refreshContent',
      )
      expect(refreshes.length).toBe(2)
    })

    it('认领选位：newSlot 带空间、位置与朝向建位；别家的空间被拒', async () => {
      const t = new Terminal('SN-CLAIM-1')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT)
      Object.assign(t, reg.body)
      const claimed = await call('POST', '/v1/device-slots/claim', {
        deviceCode: t.deviceCode,
        newSlot: {
          projectId: ids.project,
          name: '认领导览屏',
          spaceId: ids.space,
          position: { pixel: { x: 11, y: 22 }, floor: 0 },
          heading: 270,
        },
        replace: false,
      })
      expect(claimed.status).toBe(200)
      expect(claimed.body.position).toEqual({ pixel: { x: 11, y: 22 }, floor: 0 })
      const slot = await call('GET', `/v1/device-slots/${claimed.body.slotId}`)
      expect(slot.body).toMatchObject({
        spaceId: ids.space,
        position: { pixel: { x: 11, y: 22 }, floor: 0 },
        heading: 270,
      })

      const t2 = new Terminal('SN-CLAIM-2')
      const reg2 = await call('POST', '/v1/device-auth/register', t2.registerBody(), TENANT)
      Object.assign(t2, reg2.body)
      const bad = await call('POST', '/v1/device-slots/claim', {
        deviceCode: t2.deviceCode,
        newSlot: {
          projectId: ids.project,
          name: '错空间',
          spaceId: ids.otherSpace,
          position: { pixel: { x: 1, y: 1 }, floor: 0 },
        },
        replace: false,
      })
      expect(bad.body.code).toBe('SPACE_NOT_FOUND')
    })

    it('再激活回原位：重发码 → 新终端绑回原位、继承位置与期望配置、旧设备退役、码不可重用', async () => {
      const first = await activateNew('SN-RE-1', {
        spaceId: ids.space,
        position: { pixel: { x: 42, y: 24 }, floor: 0 },
        heading: 45,
      })
      // 给旧设备定下期望配置并生效
      const cmd = await call('POST', `/v1/devices/${first.deviceId}/commands`, {
        kind: 'setVolume',
        params: { level: 66 },
      })
      await ack(first.deviceId, cmd.body.id, 'succeeded', { volume: 66 })

      const reissued = await call('POST', `/v1/device-slots/${first.slotId}/activation-code`, {})
      expect(reissued.status).toBe(200)
      const t = new Terminal('SN-RE-2')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT)
      Object.assign(t, reg.body)
      const activated = await call('POST', '/v1/device-auth/activate', {
        registrationId: t.registrationId,
        pollToken: t.pollToken,
        activationCode: reissued.body.code,
      })
      expect(activated.status).toBe(200)
      const newDeviceId = activated.body.activation.deviceId as string
      expect(newDeviceId).not.toBe(first.deviceId)

      const oldDevice = await call('GET', `/v1/devices/${first.deviceId}`)
      expect(oldDevice.body.lifecycle).toBe('retired')
      const newDevice = await call('GET', `/v1/devices/${newDeviceId}`)
      expect(newDevice.body).toMatchObject({
        slotId: first.slotId,
        position: { pixel: { x: 42, y: 24 }, floor: 0 },
        desiredConfig: { volume: 66 },
        configStatus: 'syncing',
      })

      // 新设备第一次上线：对账把继承来的期望音量推给它
      await uplinkOf('online', newDeviceId)
      const commands = await call('GET', `/v1/devices/${newDeviceId}/commands?limit=20`)
      expect(
        (commands.body.items as Array<{ kind: string; params: { level?: number } }>).some(
          (c) => c.kind === 'setVolume' && c.params.level === 66,
        ),
      ).toBe(true)

      // 码一次性：再拿同一码激活第三台被拒
      const t3 = new Terminal('SN-RE-3')
      const reg3 = await call('POST', '/v1/device-auth/register', t3.registerBody(), TENANT)
      Object.assign(t3, reg3.body)
      const reused = await call('POST', '/v1/device-auth/activate', {
        registrationId: t3.registrationId,
        pollToken: t3.pollToken,
        activationCode: reissued.body.code,
      })
      expect(reused.body.code).toBe('ACTIVATION_CODE_INVALID')
    })

    it('换机继承：旧机的单台定制与单台下发过户到新机（B1-2d）', async () => {
      const first = await activateNew('SN-INH-1')
      // 旧写法单台定制层（scope_kind='device'，0012 时代按设备 id 挂）落在旧设备上
      await admin.query(
        `insert into terminal_customizations (tenant_id, project_id, scope_kind, scope_device_id, draft, published, published_version, published_at)
         values ($1, $2, 'device', $3, '{"screensaver":"old"}', '{"screensaver":"old"}', 1, now())`,
        [TENANT, ids.project, first.deviceId],
      )
      // 单台下发：单独给旧设备下发过一版，下发单已完成、旧机已生效
      const rel = await admin.query<{ id: string }>(
        `insert into releases (tenant_id, project_id, seq, status, content_hash, signature, manifest)
         values ($1, $2, 900, 'ready', 'hash-inh', 'sig', '{}') returning id`,
        [TENANT, ids.project],
      )
      const rollout = await admin.query<{ id: string }>(
        `insert into rollouts (tenant_id, project_id, release_id, target_kind, target_device_id, target_label, status, completed_at)
         values ($1, $2, $3, 'device', $4, '位-SN-INH-1', 'completed', now()) returning id`,
        [TENANT, ids.project, rel.rows[0]?.id, first.deviceId],
      )
      const rolloutId = rollout.rows[0]?.id as string
      await admin.query(
        `insert into rollout_targets (tenant_id, rollout_id, device_id, batch, status, finished_at)
         values ($1, $2, $3, 0, 'active', now())`,
        [TENANT, rolloutId, first.deviceId],
      )

      // 换机：重发激活码，新终端绑回原设备位
      const reissued = await call('POST', `/v1/device-slots/${first.slotId}/activation-code`, {})
      expect(reissued.status).toBe(200)
      const t = new Terminal('SN-INH-2')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT)
      Object.assign(t, reg.body)
      const activated = await call('POST', '/v1/device-auth/activate', {
        registrationId: t.registrationId,
        pollToken: t.pollToken,
        activationCode: reissued.body.code,
      })
      expect(activated.status).toBe(200)
      const newDeviceId = activated.body.activation.deviceId as string
      expect(newDeviceId).not.toBe(first.deviceId)

      // 单台定制层改挂新机
      const cust = await admin.query<{ scope_device_id: string }>(
        `select scope_device_id from terminal_customizations where project_id = $1 and scope_kind = 'device'`,
        [ids.project],
      )
      expect(cust.rows).toEqual([{ scope_device_id: newDeviceId }])
      // 单台下发单改指新机，已完成翻回进行中；新机有一条待发目标，旧机目标保留为已生效历史
      const ro = await admin.query<{ target_device_id: string; status: string }>(
        'select target_device_id, status from rollouts where id = $1',
        [rolloutId],
      )
      expect(ro.rows[0]).toEqual({ target_device_id: newDeviceId, status: 'running' })
      const targets = await admin.query<{ device_id: string; status: string }>(
        'select device_id, status from rollout_targets where rollout_id = $1',
        [rolloutId],
      )
      expect(targets.rows).toContainEqual({ device_id: newDeviceId, status: 'pending' })
      expect(targets.rows).toContainEqual({ device_id: first.deviceId, status: 'active' })
    })

    // ── R4/R5 返工：换机只继承「当前生效」的那一个目标 ──────────────────
    const mkRelease = async (seq: number, hash: string): Promise<string> => {
      const rel = await admin.query<{ id: string }>(
        `insert into releases (tenant_id, project_id, seq, status, content_hash, signature, manifest)
         values ($1, $2, $3, 'ready', $4, 'sig', '{}') returning id`,
        [TENANT, ids.project, seq, hash],
      )
      return rel.rows[0]?.id as string
    }
    const mkRollout = async (
      releaseId: string,
      kind: 'device' | 'all' | 'group',
      opts: { deviceId?: string; groupId?: string; status: string; ageSeconds: number },
    ): Promise<string> => {
      const ro = await admin.query<{ id: string }>(
        `insert into rollouts (tenant_id, project_id, release_id, target_kind, target_device_id, target_group_id, target_label, status, completed_at, created_at)
         values ($1, $2, $3, $4, $5, $6, 'R4', $7, case when $7 = 'completed' then now() else null end, now() - ($8 || ' seconds')::interval) returning id`,
        [
          TENANT,
          ids.project,
          releaseId,
          kind,
          opts.deviceId ?? null,
          opts.groupId ?? null,
          opts.status,
          String(opts.ageSeconds),
        ],
      )
      return ro.rows[0]?.id as string
    }
    const mkTarget = async (rolloutId: string, deviceId: string, status: string) => {
      await admin.query(
        `insert into rollout_targets (tenant_id, rollout_id, device_id, batch, status, finished_at)
         values ($1, $2, $3, 0, $4, case when $4 = 'active' then now() else null end)`,
        [TENANT, rolloutId, deviceId, status],
      )
    }
    const swapDevice = async (slotId: string, serial: string): Promise<string> => {
      const reissued = await call('POST', `/v1/device-slots/${slotId}/activation-code`, {})
      expect(reissued.status).toBe(200)
      const t = new Terminal(serial)
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT)
      Object.assign(t, reg.body)
      const activated = await call('POST', '/v1/device-auth/activate', {
        registrationId: t.registrationId,
        pollToken: t.pollToken,
        activationCode: reissued.body.code,
      })
      expect(activated.status).toBe(200)
      return activated.body.activation.deviceId as string
    }

    it('R4-a 换机继承：只有单台下发 → 新机拿到它', async () => {
      const first = await activateNew('SN-R4A-1')
      const rel = await mkRelease(910, 'hash-r4a')
      const ro = await mkRollout(rel, 'device', {
        deviceId: first.deviceId,
        status: 'completed',
        ageSeconds: 0,
      })
      await mkTarget(ro, first.deviceId, 'active')
      const newId = await swapDevice(first.slotId, 'SN-R4A-2')
      const desired = await releases.desiredFor(TENANT, newId, null)
      expect(desired.releaseId).toBe(rel)
    })

    it('R4-b 换机继承：先单台、后全部 → 新机拿到全部下发那一版', async () => {
      const first = await activateNew('SN-R4B-1')
      const relDev = await mkRelease(911, 'hash-r4b-dev')
      const roDev = await mkRollout(relDev, 'device', {
        deviceId: first.deviceId,
        status: 'completed',
        ageSeconds: 60,
      })
      await mkTarget(roDev, first.deviceId, 'active')
      const relAll = await mkRelease(912, 'hash-r4b-all')
      const roAll = await mkRollout(relAll, 'all', { status: 'completed', ageSeconds: 0 })
      await mkTarget(roAll, first.deviceId, 'active')
      const newId = await swapDevice(first.slotId, 'SN-R4B-2')
      const desired = await releases.desiredFor(TENANT, newId, null)
      expect(desired.releaseId).toBe(relAll)
    })

    it('R4-c 换机继承：两张单台 → 只有最新那张翻回 running，旧单保持 completed', async () => {
      const first = await activateNew('SN-R4C-1')
      const relA = await mkRelease(913, 'hash-r4c-a')
      const roA = await mkRollout(relA, 'device', {
        deviceId: first.deviceId,
        status: 'completed',
        ageSeconds: 60,
      })
      await mkTarget(roA, first.deviceId, 'active')
      const relB = await mkRelease(914, 'hash-r4c-b')
      const roB = await mkRollout(relB, 'device', {
        deviceId: first.deviceId,
        status: 'completed',
        ageSeconds: 0,
      })
      await mkTarget(roB, first.deviceId, 'active')
      const newId = await swapDevice(first.slotId, 'SN-R4C-2')
      const desired = await releases.desiredFor(TENANT, newId, null)
      expect(desired.releaseId).toBe(relB)
      const a = await admin.query<{ status: string; target_device_id: string }>(
        'select status, target_device_id from rollouts where id = $1',
        [roA],
      )
      expect(a.rows[0]).toEqual({ status: 'completed', target_device_id: first.deviceId })
      const b = await admin.query<{ status: string; target_device_id: string }>(
        'select status, target_device_id from rollouts where id = $1',
        [roB],
      )
      expect(b.rows[0]).toEqual({ status: 'running', target_device_id: newId })
    })

    it('R4-d 换机继承：进行中的单台、旧机目标 pending → 新机拿到它，旧机目标 superseded', async () => {
      const first = await activateNew('SN-R4D-1')
      const rel = await mkRelease(915, 'hash-r4d')
      const ro = await mkRollout(rel, 'device', {
        deviceId: first.deviceId,
        status: 'running',
        ageSeconds: 0,
      })
      await mkTarget(ro, first.deviceId, 'pending')
      const newId = await swapDevice(first.slotId, 'SN-R4D-2')
      const desired = await releases.desiredFor(TENANT, newId, null)
      expect(desired.releaseId).toBe(rel)
      const targets = await admin.query<{ device_id: string; status: string }>(
        'select device_id, status from rollout_targets where rollout_id = $1',
        [ro],
      )
      expect(targets.rows).toContainEqual({ device_id: first.deviceId, status: 'superseded' })
      expect(targets.rows.some((t) => t.device_id === newId && t.status !== 'superseded')).toBe(
        true,
      )
    })

    it('R5 换机：设备组名单跟位过户，组下发命中新机', async () => {
      const first = await activateNew('SN-R5-1')
      const grp = await admin.query<{ id: string }>(
        `insert into device_groups (tenant_id, project_id, name, device_ids)
         values ($1, $2, 'R5 组', $3) returning id`,
        [TENANT, ids.project, [first.deviceId]],
      )
      const groupId = grp.rows[0]?.id as string
      const rel = await mkRelease(916, 'hash-r5')
      const ro = await mkRollout(rel, 'group', {
        groupId,
        status: 'completed',
        ageSeconds: 0,
      })
      await mkTarget(ro, first.deviceId, 'active')
      const newId = await swapDevice(first.slotId, 'SN-R5-2')
      const after = await admin.query<{ device_ids: string[] }>(
        'select device_ids from device_groups where id = $1',
        [groupId],
      )
      expect(after.rows[0]?.device_ids).toEqual([newId])
      const desired = await releases.desiredFor(TENANT, newId, null)
      expect(desired.releaseId).toBe(rel)
    })

    it('删设备：在线设备先吊销再物理删除，凭据/指令/心跳级联清除，设备位回到待安装，审计落库', async () => {
      const { slotId, deviceId, credentialId } = await activateNew('SN-DEL-1')
      await heartbeat(deviceId, 45)
      const cmd = await call('POST', `/v1/devices/${deviceId}/commands`, { kind: 'reboot' })
      expect(cmd.status).toBe(200)
      const counts = async (table: string) =>
        Number(
          (
            await admin.query<{ n: string }>(
              `select count(*) as n from ${table} where device_id = $1`,
              [deviceId],
            )
          ).rows[0]?.n ?? 0,
        )
      expect(await counts('device_credentials')).toBe(1)
      expect(await counts('device_commands')).toBe(1)
      expect(await counts('device_heartbeats')).toBe(1)

      const deleted = await call('DELETE', `/v1/devices/${deviceId}`)
      expect(deleted.status).toBe(200)
      expect(deleted.body).toEqual({ id: deviceId })
      expect((await call('GET', `/v1/devices/${deviceId}`)).body.code).toBe('DEVICE_NOT_FOUND')
      expect(
        Number(
          (
            await admin.query<{ n: string }>(`select count(*) as n from devices where id = $1`, [
              deviceId,
            ])
          ).rows[0]?.n ?? 0,
        ),
      ).toBe(0)
      expect(await counts('device_credentials')).toBe(0)
      expect(await counts('device_commands')).toBe(0)
      expect(await counts('device_heartbeats')).toBe(0)
      // 吊销已写进网关吊销表
      expect(await redis.get(DEVICE_REDIS_KEYS.revoked(credentialId))).toBe('1')
      const slot = await call('GET', `/v1/device-slots/${slotId}`)
      expect(slot.body).toMatchObject({ status: 'pending', currentDeviceId: null })
      const audit = await admin.query(
        `select count(*) as n from audit_events where action = 'device.deleted' and target_id = $1`,
        [deviceId],
      )
      expect(Number(audit.rows[0]?.n ?? 0)).toBe(1)
      // 再删一次按不存在处理；别的租户也删不到
      expect((await call('DELETE', `/v1/devices/${deviceId}`)).body.code).toBe('DEVICE_NOT_FOUND')
      expect((await call('DELETE', `/v1/devices/${deviceId}`, undefined, OTHER)).body.code).toBe(
        'DEVICE_NOT_FOUND',
      )
    })

    it('删设备权限（R5）：有 device.unit.retire、无 device.unit.delete 时删设备被拒；退役不受影响', async () => {
      const { deviceId } = await activateNew('SN-DEL-PERM')
      permissions.delete('device.unit.delete')
      try {
        const denied = await call('DELETE', `/v1/devices/${deviceId}`)
        expect(denied.status).toBe(403)
        // 没删掉：设备还在
        expect((await call('GET', `/v1/devices/${deviceId}`)).status).toBe(200)
        // 退役走 device.unit.retire，不受影响
        const retired = await call('POST', `/v1/devices/${deviceId}/retire`)
        expect(retired.status).toBe(200)
      } finally {
        permissions.add('device.unit.delete')
      }
    })

    it('删设备位：有在役设备绑定被拒；设备删掉后可删（软删），审计落库', async () => {
      const { slotId, deviceId } = await activateNew('SN-DEL-2')
      const blocked = await call('DELETE', `/v1/device-slots/${slotId}`)
      expect(blocked.status).toBe(409)
      expect(blocked.body.code).toBe('DEVICE_SLOT_OCCUPIED')
      expect(blocked.body.data).toMatchObject({ slotId, deviceId })

      await call('DELETE', `/v1/devices/${deviceId}`)
      const deleted = await call('DELETE', `/v1/device-slots/${slotId}`)
      expect(deleted.status).toBe(200)
      expect(deleted.body).toEqual({ id: slotId })
      expect((await call('GET', `/v1/device-slots/${slotId}`)).body.code).toBe(
        'DEVICE_SLOT_NOT_FOUND',
      )
      const audit = await admin.query(
        `select count(*) as n from audit_events where action = 'device.slot.deleted' and target_id = $1`,
        [slotId],
      )
      expect(Number(audit.rows[0]?.n ?? 0)).toBe(1)

      // 从未绑定的空位也可直接删
      const empty = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '空位',
      })
      expect((await call('DELETE', `/v1/device-slots/${empty.body.slot.id}`)).status).toBe(200)
    })
  },
)
