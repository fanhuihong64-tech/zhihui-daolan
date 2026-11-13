import {
  createHash,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  randomUUID,
  sign,
} from 'node:crypto'
import {
  DEVICE_REDIS_KEYS,
  deviceRotateSigningInput,
  deviceTokenSigningInput,
  PERMISSIONS,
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
import { RedisDeviceBus } from '../src/modules/device/bus.js'
import { DeviceFleetService } from '../src/modules/device/fleet.pg.js'
import { RedisDeviceGuards } from '../src/modules/device/limits.js'
import { PgDeviceRepository } from '../src/modules/device/repository.pg.js'
import { DeviceTokenSigner } from '../src/modules/device/tokens.js'
import { UplinkProcessor } from '../src/modules/device/uplink.js'
import { UploadSigner } from '../src/modules/device/uploads.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000d1'
const USER = '019a5d00-0000-7000-8000-0000000000d3'
const redisUrl = process.env.TEST_REDIS_URL

/** 测试终端（同 device-lifecycle 的最小实现） */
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
  tokenBody(deviceId: string, credentialId: string, key: KeyObject = this.key) {
    const timestamp = new Date().toISOString()
    const nonce = randomBytes(16).toString('base64url')
    const signature = sign(
      'sha256',
      Buffer.from(deviceTokenSigningInput({ deviceId, credentialId, timestamp, nonce })),
      { key, dsaEncoding: 'der' },
    ).toString('base64')
    return { deviceId, credentialId, timestamp, nonce, signature }
  }
  rotateBody(deviceId: string, credentialId: string, next: Terminal) {
    const timestamp = new Date().toISOString()
    const nonce = randomBytes(16).toString('base64url')
    const input = {
      deviceId,
      credentialId,
      timestamp,
      nonce,
      newPublicKey: { algorithm: 'ES256', spki: next.spki },
    }
    const message = Buffer.from(deviceRotateSigningInput(input))
    const signature = sign('sha256', message, { key: this.key, dsaEncoding: 'der' }).toString(
      'base64',
    )
    const newSignature = sign('sha256', message, { key: next.key, dsaEncoding: 'der' }).toString(
      'base64',
    )
    return { ...input, signature, newSignature }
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
  'B2-1 删除矩阵：各种设备状态逐个删（PostgreSQL + Redis）',
  () => {
    let database: TestDatabase
    let admin: pg.Client
    let pool: pg.Pool
    let app: FastifyInstance
    let fleet: DeviceFleetService
    let redis: ReturnType<typeof createClient>
    let uplink: UplinkProcessor
    const signer = DeviceTokenSigner.ephemeral('tmx')
    const storage = new MemoryObjectStorage()
    const ids: Record<string, string> = {}
    const permissions = new Set(PERMISSIONS)

    let ipCounter = 0
    const call = async (
      method: string,
      url: string,
      body?: unknown,
      tenant = TENANT,
      extraHeaders: Record<string, string> = {},
    ) => {
      ipCounter += 1
      // 来源 IP 按次轮换（inject 的 remoteAddress 才是 request.ip 的来源）
      const sourceIp = `${ids.ipBase}.${Math.floor(ipCounter / 250) % 250}.${ipCounter % 250}`
      const res = await app.inject({
        method: method as 'POST',
        url,
        remoteAddress: sourceIp,
        headers: {
          'x-test-tenant': tenant,
          'content-type': 'application/json',
          'x-forwarded-for': sourceIp,
          ...extraHeaders,
        },
        ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
      })
      return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null }
    }

    beforeAll(async () => {
      database = await createTestDatabase()
      admin = new pg.Client({ connectionString: database.adminUrl })
      await admin.connect()
      await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
        TENANT,
        'mx',
        'mx',
      ])
      await admin.query(
        `insert into users (id, display_name, email) values ($1, '设备管理员', 'mx-admin@example.test')`,
        [USER],
      )
      const project = await admin.query<{ id: string }>(
        `insert into projects (tenant_id, name, code, status, kind, address, languages, center)
       values ($1, '删除矩阵项目', 'MX', 'active', 'scenic', '湖南省', '{zh}', 'SRID=4326;POINT(112.52 27.9)') returning id`,
        [TENANT],
      )
      ids.project = project.rows[0]?.id as string
      const space = await admin.query<{ id: string }>(
        `insert into spaces (tenant_id, project_id, name) values ($1, $2, '{"zh":"大厅"}') returning id`,
        [TENANT, ids.project],
      )
      ids.space = space.rows[0]?.id as string

      redis = createClient({ url: redisUrl })
      await redis.connect()
      pool = createPool({ url: database.appUrl })
      const db = createDatabase(pool)
      fleet = new DeviceFleetService({
        db,
        signer,
        bus: new RedisDeviceBus(redis),
        gatewayUrl: 'ws://127.0.0.1:8080/v1/device/connect',
        adminUrl: 'http://localhost:5173',
        uploads: new UploadSigner('test-upload-secret', 'http://api.test'),
      })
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
        resolvePrincipal: (request) => {
          // R1 返工用例按头切换身份：x-test-perms 逗号分隔权限集；x-test-stepup=none 表示未做二次验证
          const permsHeader = request.headers['x-test-perms']
          const stepHeader = request.headers['x-test-stepup']
          return createPrincipal({
            userId: USER,
            tenantId: String(request.headers['x-test-tenant'] ?? TENANT),
            permissions: permsHeader
              ? new Set(String(permsHeader).split(',') as never)
              : permissions,
            stepUpAt: stepHeader === 'none' ? null : new Date(),
          })
        },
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

    const activateNew = async (
      serial: string,
    ): Promise<{ slotId: string; deviceId: string; credentialId: string; code: string }> => {
      const created = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: `位-${serial}`,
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
      return {
        slotId: created.body.slot.id,
        deviceId: activated.body.activation.deviceId,
        credentialId: activated.body.activation.credentialId,
        code: created.body.activationCode.code,
      }
    }

    const heartbeat = (deviceId: string) =>
      uplink.handle({
        id: `u-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
        kind: 'heartbeat' as never,
        deviceId,
        tenantId: TENANT,
        node: 'test-node',
        at: new Date().toISOString(),
        data: JSON.stringify({
          seq: 1,
          uptimeSeconds: 3600,
          network: { type: 'wifi', signal: 80, ip: '192.168.1.30' },
          storageTotalMb: 32_000,
          storageFreeMb: 12_000,
          memoryTotalMb: 4096,
          memoryFreeMb: 2048,
          cpuPercent: 20,
          temperatureC: 50,
          volume: 45,
          brightness: 80,
          screenOn: true,
          appVersion: '0.8.0',
          contentVersion: 'v3',
          clockSkewMs: 0,
        }),
      })

    const deviceGone = async (deviceId: string) => {
      const r = await admin.query(`select count(*) as n from devices where id = $1`, [deviceId])
      expect(Number(r.rows[0]?.n ?? 0)).toBe(0)
      const a = await admin.query(
        `select count(*) as n from audit_events where action = 'device.deleted' and target_id = $1`,
        [deviceId],
      )
      expect(Number(a.rows[0]?.n ?? 0)).toBe(1)
    }

    it('在线设备：删成功（基线）', async () => {
      const { deviceId } = await activateNew('SN-MX-ONLINE')
      await heartbeat(deviceId)
      const del = await call('DELETE', `/v1/devices/${deviceId}`)
      expect(del.status).toBe(200)
      await deviceGone(deviceId)
    })

    it('离线设备（从未上报心跳）：删成功', async () => {
      const { deviceId } = await activateNew('SN-MX-OFFLINE')
      const del = await call('DELETE', `/v1/devices/${deviceId}`)
      expect(del.status).toBe(200)
      await deviceGone(deviceId)
    })

    it('待激活：终端已注册未激活时删设备位成功', async () => {
      const created = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '位-待激活',
      })
      expect(created.status).toBe(200)
      const t = new Terminal('SN-MX-PENDING')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT)
      expect(reg.status).toBe(200)
      const del = await call('DELETE', `/v1/device-slots/${created.body.slot.id}`)
      expect(del.status).toBe(200)
    })

    it('已吊销凭据的设备：删成功', async () => {
      const { deviceId } = await activateNew('SN-MX-REVOKED')
      const revoked = await call('POST', `/v1/devices/${deviceId}/revoke`)
      expect(revoked.status).toBe(200)
      const del = await call('DELETE', `/v1/devices/${deviceId}`)
      expect(del.status).toBe(200)
      await deviceGone(deviceId)
    })

    it('已退役设备：接口删成功', async () => {
      const { deviceId } = await activateNew('SN-MX-RETIRED')
      const retired = await call('POST', `/v1/devices/${deviceId}/retire`)
      expect(retired.status).toBe(200)
      const del = await call('DELETE', `/v1/devices/${deviceId}`)
      expect(del.status).toBe(200)
      await deviceGone(deviceId)
    })

    it('带单台下发目标：删成功，下发目标级联清、下发单目标置空', async () => {
      const { deviceId } = await activateNew('SN-MX-ROLLOUT')
      const rel = await admin.query<{ id: string }>(
        `insert into releases (tenant_id, project_id, seq, status, stage, content_hash, key_id, signature, manifest, created_by)
         values ($1, $2, 991, 'ready', 'done', 'hash-mx', 'k1', 'sig', '{}'::jsonb, $3) returning id`,
        [TENANT, ids.project, USER],
      )
      const ro = await admin.query<{ id: string }>(
        `insert into rollouts (tenant_id, project_id, release_id, kind, target_kind, target_device_id, target_label, strategy, status)
         values ($1, $2, $3, 'deploy', 'device', $4, '矩阵机', 'immediate', 'running') returning id`,
        [TENANT, ids.project, rel.rows[0]?.id, deviceId],
      )
      await admin.query(
        `insert into rollout_targets (tenant_id, rollout_id, device_id, status) values ($1, $2, $3, 'pending')`,
        [TENANT, ro.rows[0]?.id, deviceId],
      )
      const del = await call('DELETE', `/v1/devices/${deviceId}`)
      expect(del.status).toBe(200)
      await deviceGone(deviceId)
      const t = await admin.query(
        `select count(*) as n from rollout_targets where device_id = $1`,
        [deviceId],
      )
      expect(Number(t.rows[0]?.n ?? 0)).toBe(0)
      const r2 = await admin.query<{ target_device_id: string | null }>(
        `select target_device_id from rollouts where id = $1`,
        [ro.rows[0]?.id],
      )
      expect(r2.rows[0]?.target_device_id).toBeNull()
    })

    it('带单台定制（按设备层）：删成功，定制行级联清', async () => {
      const { deviceId } = await activateNew('SN-MX-CUSTOM')
      await admin.query(
        `insert into terminal_customizations (tenant_id, project_id, scope_kind, scope_device_id, draft, published_version)
         values ($1, $2, 'device', $3, '{}'::jsonb, 0)`,
        [TENANT, ids.project, deviceId],
      )
      const del = await call('DELETE', `/v1/devices/${deviceId}`)
      expect(del.status).toBe(200)
      await deviceGone(deviceId)
      const c = await admin.query(
        `select count(*) as n from terminal_customizations where scope_device_id = $1`,
        [deviceId],
      )
      expect(Number(c.rows[0]?.n ?? 0)).toBe(0)
    })

    it('在设备组名单里：删设备（观察组名单残留）', async () => {
      const { deviceId } = await activateNew('SN-MX-GROUP')
      const g = await admin.query<{ id: string }>(
        `insert into device_groups (tenant_id, project_id, name, device_ids) values ($1, $2, '矩阵组', ARRAY[$3]::uuid[]) returning id`,
        [TENANT, ids.project, deviceId],
      )
      const del = await call('DELETE', `/v1/devices/${deviceId}`)
      expect(del.status).toBe(200)
      await deviceGone(deviceId)
      const after = await admin.query<{ device_ids: string[] }>(
        `select device_ids from device_groups where id = $1`,
        [g.rows[0]?.id],
      )
      // 期望：名单里不再有已删设备（修复前会残留死 id）
      expect(after.rows[0]?.device_ids ?? []).not.toContain(deviceId)
    })

    it('有未完成指令：删成功，指令级联清', async () => {
      const { deviceId } = await activateNew('SN-MX-CMD')
      const cmd = await call('POST', `/v1/devices/${deviceId}/commands`, { kind: 'reboot' })
      expect(cmd.status).toBe(200)
      const del = await call('DELETE', `/v1/devices/${deviceId}`)
      expect(del.status).toBe(200)
      await deviceGone(deviceId)
      const c = await admin.query(
        `select count(*) as n from device_commands where device_id = $1`,
        [deviceId],
      )
      expect(Number(c.rows[0]?.n ?? 0)).toBe(0)
    })

    it('有求助记录：删成功，求助行级联清', async () => {
      const { slotId, deviceId } = await activateNew('SN-MX-ASSIST')
      await admin.query(
        `insert into assist_requests (tenant_id, project_id, device_id, slot_id, space_id, device_name, slot_name, reason, tier, status, local_id, raised_at, last_press_at)
         values ($1, $2, $3, $4, $5, '矩阵机', '位', 'other', 'alarm', 'pending', 'loc-0001', now(), now())`,
        [TENANT, ids.project, deviceId, slotId, ids.space],
      )
      const del = await call('DELETE', `/v1/devices/${deviceId}`)
      expect(del.status).toBe(200)
      await deviceGone(deviceId)
      const a = await admin.query(
        `select count(*) as n from assist_requests where device_id = $1`,
        [deviceId],
      )
      expect(Number(a.rows[0]?.n ?? 0)).toBe(0)
    })

    it('有用量记录：删成功，用量行级联清', async () => {
      const { slotId, deviceId } = await activateNew('SN-MX-USAGE')
      await heartbeat(deviceId)
      await admin.query(
        `insert into insight_events (id, tenant_id, project_id, device_id, slot_id, session_id, type, lang, occurred_at, received_at, eff_at, day)
         values (gen_random_uuid(), $1, $2, $3, $4, gen_random_uuid(), 'tap', 'zh', now(), now(), now(), current_date)`,
        [TENANT, ids.project, deviceId, slotId],
      )
      const del = await call('DELETE', `/v1/devices/${deviceId}`)
      expect(del.status).toBe(200)
      await deviceGone(deviceId)
      const u = await admin.query(`select count(*) as n from insight_events where device_id = $1`, [
        deviceId,
      ])
      expect(Number(u.rows[0]?.n ?? 0)).toBe(0)
    })

    it('删设备位一步完成：不带标记被拒；带 retireBoundDevice 同事务退役设备再删位', async () => {
      const { slotId, deviceId, credentialId } = await activateNew('SN-MX-SLOTDEL')
      await heartbeat(deviceId)
      const cmd = await call('POST', `/v1/devices/${deviceId}/commands`, { kind: 'reboot' })
      expect(cmd.status).toBe(200)

      const blocked = await call('DELETE', `/v1/device-slots/${slotId}`)
      expect(blocked.status).toBe(409)
      expect(blocked.body.code).toBe('DEVICE_SLOT_OCCUPIED')

      const del = await call('DELETE', `/v1/device-slots/${slotId}`, { retireBoundDevice: true })
      expect(del.status).toBe(200)
      // 设备位已软删
      expect((await call('GET', `/v1/device-slots/${slotId}`)).body.code).toBe(
        'DEVICE_SLOT_NOT_FOUND',
      )
      // 设备转已退役（记录保留）、凭据吊销落网关表、未完成指令作废
      const dev = await admin.query<{ lifecycle: string }>(
        `select lifecycle from devices where id = $1`,
        [deviceId],
      )
      expect(dev.rows[0]?.lifecycle).toBe('retired')
      expect(await redis.get(DEVICE_REDIS_KEYS.revoked(credentialId))).toBe('1')
      const cmds = await admin.query<{ status: string }>(
        `select status from device_commands where id = $1`,
        [cmd.body.id],
      )
      expect(cmds.rows[0]?.status).toBe('cancelled')
      // 两条审计都在
      const audits = await admin.query<{ action: string }>(
        `select action from audit_events where target_id in ($1, $2) and action in ('device.retired', 'device.slot.deleted')`,
        [deviceId, slotId],
      )
      expect(audits.rows.map((r) => r.action).sort()).toEqual([
        'device.retired',
        'device.slot.deleted',
      ])
      // 退役后的设备仍可从接口删除（界面入口见 B2-1 修复）
      const delDev = await call('DELETE', `/v1/devices/${deviceId}`)
      expect(delDev.status).toBe(200)
      await deviceGone(deviceId)
    })

    it('换过机：旧机（已退役）与新机都能删', async () => {
      const first = await activateNew('SN-MX-SWAP-A')
      const t2 = new Terminal('SN-MX-SWAP-B')
      const reg = await call('POST', '/v1/device-auth/register', t2.registerBody(), TENANT)
      expect(reg.status).toBe(200)
      Object.assign(t2, reg.body)
      // 同一设备位重新出码并激活新机（换机路径与 B1-2d 同口径：走 claim/再激活）
      const reissue = await call('POST', `/v1/device-slots/${first.slotId}/activation-code`, {})
      expect(reissue.status).toBe(200)
      const act = await call('POST', '/v1/device-auth/activate', {
        registrationId: t2.registrationId,
        pollToken: t2.pollToken,
        activationCode: reissue.body.code,
      })
      expect(act.status).toBe(200)
      const newDeviceId = act.body.activation.deviceId as string
      expect(newDeviceId).not.toBe(first.deviceId)
      const delOld = await call('DELETE', `/v1/devices/${first.deviceId}`)
      expect(delOld.status).toBe(200)
      await deviceGone(first.deviceId)
      const delNew = await call('DELETE', `/v1/devices/${newDeviceId}`)
      expect(delNew.status).toBe(200)
      await deviceGone(newDeviceId)
    })

    it('R1-a 全权限但未二次验证：带标记删位被 STEP_UP_REQUIRED 拦下且零写入', async () => {
      const { slotId, deviceId } = await activateNew('SN-R1-A')
      const noStep = { 'x-test-stepup': 'none' }
      // 对照：单独退役同样被拦
      const control = await call('POST', `/v1/devices/${deviceId}/retire`, {}, TENANT, noStep)
      expect(control.status).toBe(403)
      expect(control.body.code).toBe('STEP_UP_REQUIRED')
      const del = await call(
        'DELETE',
        `/v1/device-slots/${slotId}`,
        { retireBoundDevice: true },
        TENANT,
        noStep,
      )
      expect(del.status).toBe(403)
      expect(del.body.code).toBe('STEP_UP_REQUIRED')
      // 零写入：设备仍在役、设备位还在
      const dev = await admin.query<{ lifecycle: string }>(
        `select lifecycle from devices where id = $1`,
        [deviceId],
      )
      expect(dev.rows[0]?.lifecycle).toBe('active')
      expect((await call('GET', `/v1/device-slots/${slotId}`)).status).toBe(200)
    })

    it('R1-b 只有槽权限、没有退役权限：带标记删位被 PERMISSION_DENIED 拦下且零写入', async () => {
      const { slotId, deviceId } = await activateNew('SN-R1-B')
      const limited = {
        'x-test-perms': 'device.slot.manage,device.slot.read,device.unit.read',
      }
      // 对照：单独退役同样被拦
      const control = await call('POST', `/v1/devices/${deviceId}/retire`, {}, TENANT, limited)
      expect(control.status).toBe(403)
      expect(control.body.code).toBe('PERMISSION_DENIED')
      const del = await call(
        'DELETE',
        `/v1/device-slots/${slotId}`,
        { retireBoundDevice: true },
        TENANT,
        limited,
      )
      expect(del.status).toBe(403)
      expect(del.body.code).toBe('PERMISSION_DENIED')
      const dev = await admin.query<{ lifecycle: string }>(
        `select lifecycle from devices where id = $1`,
        [deviceId],
      )
      expect(dev.rows[0]?.lifecycle).toBe('active')
      expect((await call('GET', `/v1/device-slots/${slotId}`)).status).toBe(200)
    })

    it('R1-c 权限与二次验证都满足：带标记删位 200，设备转退役（正向）', async () => {
      const { slotId, deviceId } = await activateNew('SN-R1-C')
      const del = await call('DELETE', `/v1/device-slots/${slotId}`, { retireBoundDevice: true })
      expect(del.status).toBe(200)
      const dev = await admin.query<{ lifecycle: string }>(
        `select lifecycle from devices where id = $1`,
        [deviceId],
      )
      expect(dev.rows[0]?.lifecycle).toBe('retired')
      expect((await call('GET', `/v1/device-slots/${slotId}`)).body.code).toBe(
        'DEVICE_SLOT_NOT_FOUND',
      )
    })

    it('S7 期望绑定不一致：删除事务内复核拦下且零写入（模拟预检后绑定变化）', async () => {
      const { slotId, deviceId } = await activateNew('SN-S7-MISMATCH')
      const actor = { tenantId: TENANT, userId: USER, scope: undefined }
      // 预检看到的是别的设备（绑定已变）：不许拿旧预检的结果退役现在这台
      await expect(
        fleet.deleteSlot(actor, slotId, {
          retireBoundDevice: true,
          expectedBoundDeviceId: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: 'DEVICE_SLOT_BINDING_CHANGED' })
      // 预检时没绑设备、事务时绑着：同样拦
      await expect(
        fleet.deleteSlot(actor, slotId, { retireBoundDevice: true, expectedBoundDeviceId: null }),
      ).rejects.toMatchObject({ code: 'DEVICE_SLOT_BINDING_CHANGED' })
      // 零写入：设备还在役、设备位还在
      const dev = await admin.query<{ lifecycle: string }>(
        'select lifecycle from devices where id = $1',
        [deviceId],
      )
      expect(dev.rows[0]?.lifecycle).toBe('active')
      expect((await call('GET', `/v1/device-slots/${slotId}`)).status).toBe(200)
    })

    it('S7 期望绑定一致：照常一步删位＋退役', async () => {
      const { slotId, deviceId } = await activateNew('SN-S7-MATCH')
      const actor = { tenantId: TENANT, userId: USER, scope: undefined }
      await fleet.deleteSlot(actor, slotId, {
        retireBoundDevice: true,
        expectedBoundDeviceId: deviceId,
      })
      const dev = await admin.query<{ lifecycle: string }>(
        'select lifecycle from devices where id = $1',
        [deviceId],
      )
      expect(dev.rows[0]?.lifecycle).toBe('retired')
      expect((await call('GET', `/v1/device-slots/${slotId}`)).body.code).toBe(
        'DEVICE_SLOT_NOT_FOUND',
      )
    })

    it('Q3 竞态：激活事务锁位并插入新设备未提交时，删位等锁后复核必须拦下', async () => {
      const created = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '位-Q3-RACE',
      })
      expect(created.status).toBe(200)
      const slotId = created.body.slot.id as string
      // 连接 A：模拟激活事务（#bind 的真实做法）——先 FOR UPDATE 锁住设备位，
      // 再插入一台在役设备绑定上去，先不提交
      const connA = new pg.Client({ connectionString: database.adminUrl })
      await connA.connect()
      await connA.query('begin')
      await connA.query('select id from device_slots where id = $1 for update', [slotId])
      const inserted = await connA.query<{ id: string }>(
        `insert into devices (tenant_id, project_id, slot_id, name)
         values ($1, $2, $3, '竞态新机') returning id`,
        [TENANT, ids.project, slotId],
      )
      const deviceId = inserted.rows[0]?.id as string
      // 连接 B（服务自己的连接池）：预检时设备位是空的，带期望绑定 null 发起删位
      const actor = { tenantId: TENANT, userId: USER, scope: undefined }
      const outcome = fleet
        .deleteSlot(actor, slotId, { retireBoundDevice: true, expectedBoundDeviceId: null })
        .then(
          () => ({ code: 'DELETED' }),
          (e: { code?: string }) => ({ code: e.code ?? 'UNKNOWN' }),
        )
      // 让 B 先进入事务：旧实现此时读到的是空绑定（A 未提交），会一路删到底；
      // 正确实现会等在设备位行锁上，A 提交后才复核
      await new Promise((r) => setTimeout(r, 800))
      await connA.query('commit')
      await connA.end()
      // A 提交后绑定与预检不符：必须冲突，且设备与设备位都完好
      expect((await outcome).code).toBe('DEVICE_SLOT_BINDING_CHANGED')
      const dev = await admin.query<{ lifecycle: string }>(
        'select lifecycle from devices where id = $1',
        [deviceId],
      )
      expect(dev.rows[0]?.lifecycle).toBe('active')
      expect((await call('GET', `/v1/device-slots/${slotId}`)).status).toBe(200)
    })

    // ── R1 返工四：Q3 给 deleteSlot 加的「先锁设备位」与其余路径的加锁顺序相反，
    // 并发时 PostgreSQL 判死锁（40P01）。三条用例：两条按对方路径的语句顺序
    // 手工复现（语句顺序随被模拟路径的修复同步改），第三条走真服务并发，是硬证据。
    const codeOf = (e: unknown): string | undefined => {
      const err = e as { code?: string; cause?: { code?: string } }
      return err.code ?? err.cause?.code
    }
    const settleCode = (p: Promise<unknown>): Promise<string> =>
      p.then(
        () => 'OK',
        (e: unknown) => codeOf(e) ?? 'UNKNOWN',
      )

    it('R1 死锁一：退役设备与删位（连带退役）并发，无 40P01', async () => {
      const { slotId, deviceId } = await activateNew('SN-R1-DL1')
      // 连接 A 按 revokeDevice 的语句顺序手工复现（本轮修复后的新顺序，与
      // fleet.pg 的实现同步维护）：先锁设备位、再改凭据、再改设备、最后改
      // 设备位状态，先不提交
      const connA = new pg.Client({ connectionString: database.adminUrl })
      await connA.connect()
      let codeA: string | undefined
      try {
        await connA.query('begin')
        await connA.query('select id from device_slots where id = $1 for update', [slotId])
        await connA.query(
          `update device_credentials set status = 'revoked', revoked_at = now() where device_id = $1 and status = 'active'`,
          [deviceId],
        )
        await connA.query(
          `update devices set lifecycle = 'retired', retired_at = now() where id = $1`,
          [deviceId],
        )
        // 连接 B：deleteSlot 同样先锁设备位——只能等 A 提交，不会互等成死锁；
        // A 提交后设备已退役，B 的复核会以 BINDING_CHANGED 收场（不是 40P01）
        const actor = { tenantId: TENANT, userId: USER, scope: undefined }
        const codeB = settleCode(
          fleet.deleteSlot(actor, slotId, {
            retireBoundDevice: true,
            expectedBoundDeviceId: deviceId,
          }),
        )
        await new Promise((r) => setTimeout(r, 800))
        // A 改设备位状态：锁在自己手里，直接过
        await connA.query(`update device_slots set status = 'pending' where id = $1`, [slotId])
        await connA.query('commit')
        expect(await codeB).not.toBe('40P01')
      } catch (e) {
        codeA = codeOf(e)
        throw e
      } finally {
        await connA.end().catch(() => {})
        expect(codeA).not.toBe('40P01')
      }
    }, 30_000)

    it('R1 死锁二：硬件挪位与删旧位（连带退役）并发，无 40P01', async () => {
      const old = await activateNew('SN-R1-DL2')
      const created = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '位-R1-DL2-NEW',
      })
      expect(created.status).toBe(200)
      const newSlotId = created.body.slot.id as string
      // 连接 A 按 #bind 硬件挪位分支的语句顺序手工复现（本轮修复后的新顺序，
      // 与 fleet.pg 的实现同步维护）：要动的设备位（新位＋旧位）按 id 排序一次
      // 锁齐 → 退役旧设备 → 吊销旧凭据 → 最后把旧位改成 pending，先不提交
      const connA = new pg.Client({ connectionString: database.adminUrl })
      await connA.connect()
      let codeA: string | undefined
      try {
        await connA.query('begin')
        for (const sid of [newSlotId, old.slotId].sort())
          await connA.query('select id from device_slots where id = $1 for update', [sid])
        await connA.query(
          `update devices set lifecycle = 'retired', retired_at = now() where id = $1`,
          [old.deviceId],
        )
        await connA.query(
          `update device_credentials set status = 'revoked', revoked_at = now() where device_id = $1 and status = 'active'`,
          [old.deviceId],
        )
        // 连接 B：deleteSlot(旧位) 先锁旧位——旧位锁在 A 手里，只能等 A 提交；
        // A 提交后旧设备已退役，B 以 BINDING_CHANGED 收场（不是 40P01）
        const actor = { tenantId: TENANT, userId: USER, scope: undefined }
        const codeB = settleCode(
          fleet.deleteSlot(actor, old.slotId, {
            retireBoundDevice: true,
            expectedBoundDeviceId: old.deviceId,
          }),
        )
        await new Promise((r) => setTimeout(r, 800))
        // A 最后把旧位改 pending：锁在自己手里，直接过
        await connA.query(`update device_slots set status = 'pending' where id = $1`, [old.slotId])
        await connA.query('commit')
        expect(await codeB).not.toBe('40P01')
      } catch (e) {
        codeA = codeOf(e)
        throw e
      } finally {
        await connA.end().catch(() => {})
        expect(codeA).not.toBe('40P01')
      }
    }, 30_000)

    it('R1 死锁三：真服务并发 20 轮（退役 vs 删位连带退役），40P01 出现 0 次', async () => {
      const actor = { tenantId: TENANT, userId: USER, scope: undefined }
      const tally = new Map<string, number>()
      const bump = (k: string) => tally.set(k, (tally.get(k) ?? 0) + 1)
      let deadlocks = 0
      for (let i = 0; i < 20; i += 1) {
        const { slotId, deviceId } = await activateNew(`SN-R1-CC-${i}`)
        const [rev, del] = await Promise.all([
          settleCode(fleet.revokeDevice(actor, deviceId, true)),
          settleCode(
            fleet.deleteSlot(actor, slotId, {
              retireBoundDevice: true,
              expectedBoundDeviceId: deviceId,
            }),
          ),
        ])
        bump(`revoke:${rev}`)
        bump(`delete:${del}`)
        if (rev === '40P01' || del === '40P01') deadlocks += 1
      }
      console.log(`R1 并发 20 轮结果分布: ${JSON.stringify(Object.fromEntries(tally))}`)
      expect(deadlocks).toBe(0)
    }, 180_000)

    // ── T16：placeSlots 曾经按前端传入的 items 顺序逐条拿设备位行锁，
    // #bind 则按 id 升序锁齐。items 倒序时两边交叉互等（40P01）。
    // 本用例每轮造「旧位有设备、同一硬件挪到新位」的交叉场景：真并发跑
    // placeSlots（items 降序）与 claim（#bind 升序），20 轮统计死锁与状态一致性。
    it('T16 死锁四：placeSlots（items 倒序）∥ #bind 硬件挪位，20 轮无 40P01', async () => {
      const actor = { tenantId: TENANT, userId: USER, scope: undefined }
      const tally = new Map<string, number>()
      const bump = (k: string) => tally.set(k, (tally.get(k) ?? 0) + 1)
      let deadlocks = 0
      let inconsistencies = 0
      const inconsistent = (why: string) => {
        inconsistencies += 1
        console.warn(`T16 状态不一致: ${why}`)
      }
      for (let i = 0; i < 20; i += 1) {
        const serial = `SN-T16-CC-${i}`
        const t = new Terminal(serial)
        const createdOld = await call('POST', '/v1/device-slots', {
          projectId: ids.project,
          name: `位-T16-O-${i}`,
        })
        expect(createdOld.status).toBe(200)
        const oldSlotId = createdOld.body.slot.id as string
        const reg = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT)
        expect(reg.status).toBe(200)
        const activated = await call('POST', '/v1/device-auth/activate', {
          registrationId: reg.body.registrationId,
          pollToken: reg.body.pollToken,
          activationCode: createdOld.body.activationCode.code,
        })
        expect(activated.status).toBe(200)

        const createdNew = await call('POST', '/v1/device-slots', {
          projectId: ids.project,
          name: `位-T16-N-${i}`,
        })
        expect(createdNew.status).toBe(200)
        const newSlotId = createdNew.body.slot.id as string
        // 同一硬件重新注册：claim 到新位时 #bind 的锁集合 = {新位, 旧位}
        const again = await call('POST', '/v1/device-auth/register', t.registerBody(), TENANT)
        expect(again.status).toBe(200)

        const versions = await admin.query<{ id: string; version: number }>(
          'select id, version from device_slots where id = any($1::uuid[])',
          [[oldSlotId, newSlotId]],
        )
        const versionOf = new Map(versions.rows.map((r) => [r.id, r.version]))
        // 降序：改前 placeSlots 先锁大 id，#bind 先锁小 id，正好互为对方的下一步
        const items = [oldSlotId, newSlotId]
          .sort()
          .reverse()
          .map((id, k) => ({
            id,
            expectedVersion: versionOf.get(id) as number,
            spaceId: ids.space as string,
            pixel: { x: 120 + k, y: 220 + k },
            floor: 0,
          }))
        const [place, claim] = await Promise.all([
          settleCode(fleet.placeSlots(actor, items)),
          settleCode(
            fleet.claim(actor, {
              deviceCode: again.body.deviceCode,
              slotId: newSlotId,
              replace: false,
            }),
          ),
        ])
        bump(`place:${place}`)
        bump(`claim:${claim}`)
        if (place === '40P01' || claim === '40P01') deadlocks += 1

        // 状态一致性：不动判据，先记录、最后统一断言（改前代码要能跑完 20 轮）
        if (claim !== 'OK') {
          inconsistent(`claim=${claim}`)
        } else {
          const active = await admin.query<{ slot_id: string }>(
            `select slot_id from devices where hardware_fingerprint = $1 and lifecycle = 'active' and deleted_at is null`,
            [t.fingerprint],
          )
          if (active.rows.length !== 1 || active.rows[0]?.slot_id !== newSlotId)
            inconsistent(`在役设备应只有一台且已挪到新位: ${JSON.stringify(active.rows)}`)
          const oldStatus = await admin.query<{ status: string }>(
            'select status from device_slots where id = $1',
            [oldSlotId],
          )
          if (oldStatus.rows[0]?.status !== 'pending')
            inconsistent(`旧位应为 pending: ${oldStatus.rows[0]?.status}`)
        }
        if (place === 'OK') {
          const placed = await admin.query<{ id: string; x: number; y: number }>(
            'select id, x, y from device_slots where id = any($1::uuid[])',
            [[oldSlotId, newSlotId]],
          )
          for (const row of placed.rows) {
            const item = items.find((it) => it.id === row.id)
            if (row.x !== item?.pixel.x || row.y !== item?.pixel.y)
              inconsistent(`设备位坐标未按 placeSlots 落库: ${row.id} ${row.x},${row.y}`)
          }
        } else if (place !== 'VERSION_CONFLICT') {
          inconsistent(`placeSlots 意外失败: ${place}`)
        }
      }
      console.log(
        `T16 placeSlots ∥ #bind 20 轮结果分布: ${JSON.stringify(Object.fromEntries(tally))}`,
      )
      expect(deadlocks).toBe(0)
      expect(inconsistencies).toBe(0)
    }, 180_000)

    it('R3 删设备后：原私钥换令牌得 REVOKED、伪造私钥仍 AUTH_FAILED、轮换同口径', async () => {
      // 激活一台并保留终端私钥（activateNew 不回传 Terminal，这里单独走一遍）
      const created = await call('POST', '/v1/device-slots', {
        projectId: ids.project,
        name: '位-R3',
      })
      expect(created.status).toBe(200)
      const t = new Terminal('SN-R3')
      const reg = await call('POST', '/v1/device-auth/register', t.registerBody())
      expect(reg.status).toBe(200)
      Object.assign(t, reg.body)
      const act = await call('POST', '/v1/device-auth/activate', {
        registrationId: t.registrationId,
        pollToken: t.pollToken,
        activationCode: created.body.activationCode.code,
      })
      expect(act.status).toBe(200)
      const deviceId = act.body.activation.deviceId as string
      const credentialId = act.body.activation.credentialId as string

      // 基线：删之前换令牌 200
      const ok = await call('POST', '/v1/device-auth/token', t.tokenBody(deviceId, credentialId))
      expect(ok.status).toBe(200)

      const del = await call('DELETE', `/v1/devices/${deviceId}`)
      expect(del.status).toBe(200)
      await deviceGone(deviceId)
      // 墓碑已写入（同事务）
      const tomb = await admin.query(
        `select count(*) as n from device_credential_tombstones where credential_id = $1`,
        [credentialId],
      )
      expect(Number(tomb.rows[0]?.n ?? 0)).toBe(1)

      // 原私钥 + 新 nonce 再换令牌 → DEVICE_CREDENTIAL_REVOKED（不是 AUTH_FAILED）
      const after = await call('POST', '/v1/device-auth/token', t.tokenBody(deviceId, credentialId))
      expect(after.status).toBe(401)
      expect(after.body.code).toBe('DEVICE_CREDENTIAL_REVOKED')

      // 伪造私钥签同一请求 → 照旧 DEVICE_AUTH_FAILED（不成枚举入口）
      const fake = new Terminal('SN-R3-FAKE')
      const forged = await call(
        'POST',
        '/v1/device-auth/token',
        t.tokenBody(deviceId, credentialId, fake.key),
      )
      expect(forged.status).toBe(401)
      expect(forged.body.code).toBe('DEVICE_AUTH_FAILED')

      // 轮换接口同口径：原私钥签名 → REVOKED
      const next = new Terminal('SN-R3-NEXT')
      const rotate = await call(
        'POST',
        '/v1/device-auth/rotate',
        t.rotateBody(deviceId, credentialId, next),
      )
      expect(rotate.status).toBe(401)
      expect(rotate.body.code).toBe('DEVICE_CREDENTIAL_REVOKED')
    })
  },
)
