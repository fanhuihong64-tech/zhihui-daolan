import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { privateKeyFromSeed, sha256Hex } from '@zhijing/pack'
import { MemoryObjectStorage } from '@zhijing/storage'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DeviceBus, NodeMessage } from '../src/modules/device/bus.js'
import { DeviceFleetService } from '../src/modules/device/fleet.pg.js'
import { DeviceTokenSigner } from '../src/modules/device/tokens.js'
import { DownloadSigner } from '../src/modules/release/downloads.js'
import { ReleaseService } from '../src/modules/release/service.pg.js'

/** 在线设备替身：记录 api 经 Redis 通道本该发出的每条消息，可控某台设备在不在线 */
class FakeBus implements DeviceBus {
  readonly sent: Array<{ deviceId: string; message: NodeMessage }> = []
  online = new Set<string>()

  async routeOf(deviceId: string) {
    return this.online.has(deviceId) ? 'test-node' : null
  }

  async send(deviceId: string, message: NodeMessage) {
    if (!this.online.has(deviceId)) return false
    this.sent.push({ deviceId, message })
    return true
  }

  async markRevoked() {}

  /** 取某台设备收到的全部信封，按类型过滤 */
  envelopes(deviceId: string, type?: string) {
    return this.sent
      .filter((s) => s.deviceId === deviceId)
      .map((s) => s.message)
      .filter((m): m is Extract<NodeMessage, { op: 'command' }> => m.op === 'command')
      .map((m) => m.envelope as Record<string, unknown> & { type: string; payload: unknown })
      .filter((e) => !type || e.type === type)
  }
}

const TENANT = '019a5d10-0000-7000-8000-0000000000e1'
const USER = '019a5d10-0000-7000-8000-0000000000e9'
const SEED = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1))
const ACTOR = { tenantId: TENANT, userId: USER, scope: undefined }

/**
 * B3-5 下发即通知：下发一开始就给全部目标（含后批）发 rollout.notice；
 * 送达 / 通知 / 已显示三个时间都落到下发目标上，后台据此区分「待送达 / 已通知」。
 */
describe.skipIf(!hasTestDatabase())('B3-5 下发即通知（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let db: ReturnType<typeof createDatabase>
  let fleet: DeviceFleetService
  let service: ReleaseService
  const storage = new MemoryObjectStorage()
  const key = privateKeyFromSeed(SEED)
  const bus = new FakeBus()
  const ids = {} as Record<'project' | 'space' | 'slotA' | 'slotB' | 'slotC', string>
  const devices = {} as Record<'a' | 'b' | 'c', string>
  let releaseId = ''

  async function target(rolloutId: string, deviceId: string) {
    const row = (
      await admin.query<{
        status: string
        command_id: string | null
        delivered_at: Date | null
        notified_at: Date | null
        notice_shown_at: Date | null
      }>(
        'select status, command_id, delivered_at, notified_at, notice_shown_at from rollout_targets where rollout_id = $1 and device_id = $2',
        [rolloutId, deviceId],
      )
    ).rows[0]
    expect(row, '下发目标应存在').toBeTruthy()
    return row as NonNullable<typeof row>
  }

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query('insert into tenants (id, name, slug, features) values ($1, $2, $3, $4)', [
      TENANT,
      'n5',
      'n5',
      ['release'],
    ])
    await admin.query(
      `insert into users (id, display_name, email) values ($1, '发布员', 'n5@example.test')`,
      [USER],
    )
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    ids.project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '通知测试园区', 'NT', 'active', 'park', '{zh}') returning id`,
      [TENANT],
    )
    ids.space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"园区"}') returning id`,
      [TENANT, ids.project],
    )
    await admin.query(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh":"大门"}', 100, 100, 'active')`,
      [TENANT, ids.project, ids.space],
    )
    const tiles = Buffer.from('PMTiles notice test bytes')
    const sha = sha256Hex(tiles)
    const keyPath = `t/${TENANT}/sha256/${sha.slice(0, 2)}/${sha}`
    await storage.put(keyPath, tiles, { contentType: 'application/vnd.pmtiles' })
    const asset = await one(
      `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size) values ($1, $2, $3, 'application/vnd.pmtiles', $4) returning id`,
      [TENANT, sha, keyPath, tiles.length],
    )
    const bm = await one(
      `insert into basemap_versions (tenant_id, project_id, space_id, seq, source_asset_id, archive_asset_id, width, height, max_level, zoom_offset, status)
       values ($1, $2, $3, 1, $4, $4, 2000, 1000, 3, 10, 'ready') returning id`,
      [TENANT, ids.project, ids.space, asset],
    )
    await admin.query('update spaces set basemap_version_id = $1 where id = $2', [bm, ids.space])
    for (const [name, label] of [
      ['slotA', '东门'],
      ['slotB', '西门'],
      ['slotC', '北门'],
    ] as const) {
      ids[name] = await one(
        `insert into device_slots (tenant_id, project_id, name, space_id, x, y, floor, heading, status)
         values ($1, $2, $3, $4, 100, 200, 0, 90, 'active') returning id`,
        [TENANT, ids.project, label, ids.space],
      )
    }
    for (const [k, label, slot] of [
      ['a', '东门导览屏', ids.slotA],
      ['b', '西门导览屏', ids.slotB],
      ['c', '北门导览屏', ids.slotC],
    ] as const) {
      devices[k] = await one(
        `insert into devices (tenant_id, project_id, name, lifecycle, slot_id, space_id, x, y, floor)
         values ($1, $2, $3, 'active', $4, $5, 100, 200, 0) returning id`,
        [TENANT, ids.project, label, slot, ids.space],
      )
    }

    pool = createPool({ url: database.appUrl })
    db = createDatabase(pool)
    fleet = new DeviceFleetService({ db, signer: DeviceTokenSigner.ephemeral('n5'), bus })
    const downloads = new DownloadSigner('test-secret', 'http://placeholder')
    service = new ReleaseService({
      db,
      storage,
      fleet,
      downloads,
      signingKey: key,
      enqueueBuild: (job) => service.build(job.tenantId, job.releaseId),
      // 测试不等 20 秒：tick 一到就把「送达后没回执」的目标当作超时
      staleDeliveryMs: 0,
    })
    const release = await service.create(ACTOR, { projectId: ids.project, notes: '首版' })
    expect(release.status).toBe('ready')
    releaseId = release.id
  }, 180_000)

  afterAll(async () => {
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('分批下发：一开始给全部目标发提示（含后批），只有第一批拿到更新指令', async () => {
    bus.online = new Set([devices.a, devices.b, devices.c])
    bus.sent.length = 0
    const rollout = await service.createRollout(ACTOR, {
      releaseId,
      targetKind: 'all',
      strategy: 'staged',
      batchPercent: 34,
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    expect(rollout.batches).toBeGreaterThan(1)
    // 每台都先收到 rollout.notice
    for (const id of [devices.a, devices.b, devices.c]) {
      const notices = bus.envelopes(id, 'rollout.notice')
      expect(notices, `${id} 应收到开始提示`).toHaveLength(1)
      const payload = notices[0]?.payload as {
        versionLabel: string
        batch: number
        kind: string
        title: string
      }
      expect(payload.versionLabel).toBe(`ZJ1.${rollout.releaseSeq}`)
      expect(payload.title).toBe('有新内容正在更新')
      expect(payload.kind).toBe('content')
      expect(payload.batch).toBeGreaterThanOrEqual(0)
    }
    // 只有第一批有 updateContent 指令
    const firstBatch = rollout.targets.filter((t) => t.batch === 0).map((t) => t.deviceId)
    for (const id of firstBatch) expect(bus.envelopes(id, 'command').length).toBe(1)
    for (const t of rollout.targets.filter((x) => x.batch > 0)) {
      expect(bus.envelopes(t.deviceId, 'command')).toHaveLength(0)
    }
    // updateContent 带可选 notice：该设备按整包算（没有可用的差分基线）
    const first = bus.envelopes(firstBatch[0] as string, 'command')[0]
    expect(first).toBeTruthy()
    const params = (first as { payload: { params: unknown } }).payload.params as {
      notice?: { kind: string; quiet: boolean; estimatedBytes: number }
      full: { size: number }
    }
    expect(params.notice).toBeTruthy()
    expect(params.notice?.quiet).toBe(false)
    expect(params.notice?.estimatedBytes).toBe(params.full.size)
    // 再推进一次不会重复发提示（notice_sent_at 抢占）
    bus.sent.length = 0
    await service.advance(TENANT, rollout.id)
    expect(bus.sent.filter((s) => s.message.op === 'command')).toHaveLength(0)
  })

  it('指令送达后没有回执：tick 重投同一条指令，不需要重新发布', async () => {
    bus.online = new Set([devices.a])
    bus.sent.length = 0
    const rollout = await service.createRollout(ACTOR, {
      releaseId,
      targetKind: 'device',
      targetDeviceId: devices.a,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'immediate',
    })
    const commands = () =>
      bus
        .envelopes(devices.a, 'command')
        .map(
          (e) => e.payload as { commandId: string; kind: string; params: Record<string, unknown> },
        )
        .filter((p) => p.kind === 'updateContent')
    expect(commands()).toHaveLength(1)

    // 模拟「帧在网关这一跳丢了」：终端没收到、也没回执；tick 后应重投同一条指令
    await service.tick([TENANT])
    const retried = commands()
    expect(retried.length).toBeGreaterThanOrEqual(2)
    expect(new Set(retried.map((c) => c.commandId)).size).toBe(1)

    // 终端按重投的指令装完并回执：下发直接完成，不需要再发一版
    const t = await target(rollout.id, devices.a)
    const params = retried[0]?.params as { contentHash: string; releaseSeq: number }
    await service.onCommandAck(TENANT, devices.a, {
      commandId: t.command_id as string,
      phase: 'received',
      error: null,
      result: null,
    })
    await service.onCommandAck(TENANT, devices.a, {
      commandId: t.command_id as string,
      phase: 'succeeded',
      error: null,
      result: { contentHash: params.contentHash, releaseSeq: params.releaseSeq, via: 'full' },
    })
    const done = await service.getRollout(ACTOR, rollout.id)
    expect(done.status).toBe('completed')
    expect(done.targets.every((x) => x.status === 'active')).toBe(true)
  })

  it('回执与「提示已显示」分别记成已通知、已显示', async () => {
    bus.online = new Set([devices.a])
    bus.sent.length = 0
    const rollout = await service.createRollout(ACTOR, {
      releaseId,
      targetKind: 'device',
      targetDeviceId: devices.a,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'immediate',
    })
    const t = await target(rollout.id, devices.a)
    expect(t.delivered_at).toBeTruthy()
    expect(t.notified_at).toBeNull()
    await service.onCommandAck(TENANT, devices.a, {
      commandId: t.command_id as string,
      phase: 'received',
      error: null,
      result: null,
    })
    const acked = await target(rollout.id, devices.a)
    expect(acked.notified_at).toBeTruthy()
    expect(acked.notice_shown_at).toBeNull()
    await service.onNoticeShown(TENANT, devices.a, rollout.id)
    const shown = await target(rollout.id, devices.a)
    expect(shown.notice_shown_at).toBeTruthy()
  })

  it('离线设备上线后补发一次开始提示', async () => {
    bus.online = new Set()
    bus.sent.length = 0
    const rollout = await service.createRollout(ACTOR, {
      releaseId,
      targetKind: 'device',
      targetDeviceId: devices.b,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'immediate',
    })
    const before = await target(rollout.id, devices.b)
    expect(before.delivered_at).toBeNull()
    expect(bus.envelopes(devices.b, 'rollout.notice')).toHaveLength(0)
    bus.online = new Set([devices.b])
    await service.notifyDeviceOnline(TENANT, devices.b)
    expect(bus.envelopes(devices.b, 'rollout.notice')).toHaveLength(1)
  })
})
