import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { privateKeyFromSeed, readZip, sha256Hex } from '@zhijing/pack'
import { MemoryObjectStorage } from '@zhijing/storage'
import Fastify from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DeviceFleetService } from '../src/modules/device/fleet.pg.js'
import { DeviceTokenSigner } from '../src/modules/device/tokens.js'
import { DownloadSigner, registerArtifactDownloads } from '../src/modules/release/downloads.js'
import { ReleaseService } from '../src/modules/release/service.pg.js'

/** 记录每次对象读写的存储替身：H2 流式断言用（数整包有没有被整读、分段多大、走没走流式写） */
class RecordingStorage extends MemoryObjectStorage {
  calls: Array<{ op: string; key: string; length?: number; chunks?: number }> = []
  #inRange = 0

  reset(): void {
    this.calls = []
  }

  override async get(key: string) {
    const found = await super.get(key)
    // 内存驱动的 getRange 内部借道 get（真实驱动是磁盘/对象存储的真分段读）：
    // 分段读期间的整读是驱动实现细节，不记作服务层的整包读
    if (this.#inRange === 0) this.calls.push({ op: 'get', key, length: found?.byteSize })
    return found
  }

  override async getRange(key: string, offset: number, length: number) {
    this.#inRange += 1
    try {
      const found = await super.getRange(key, offset, length)
      this.calls.push({ op: 'getRange', key, length })
      return found
    } finally {
      this.#inRange -= 1
    }
  }

  override async putStream(
    key: string,
    source: AsyncIterable<Uint8Array>,
    opts: { contentType: string },
  ) {
    let chunks = 0
    const counted = (async function* () {
      for await (const chunk of source) {
        chunks += 1
        yield chunk
      }
    })()
    const written = await super.putStream(key, counted, opts)
    this.calls.push({ op: 'putStream', key, chunks })
    return written
  }
}

const TENANT = '019a5d00-0000-7000-8000-0000000000d2'
const USER = '019a5d00-0000-7000-8000-0000000000d9'
// 公开的测试种子（与内容包测试向量同一规则：0x01…0x20），只用于本测试
const SEED = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1))

let sharedDatabase: TestDatabase | undefined
let sharedAdmin: pg.Client | undefined

/**
 * 本文件三组用例共用一个已迁移的临时库。此前每组各自 createTestDatabase()，
 * 每次都要跑一遍全部迁移；低配机或并行跑测试时单次迁移就可能超过 10 秒，三组钩子依次超时。
 * 共用后只跑一遍迁移；数据仍按租户隔离（每组用自己的租户 ID）。
 */
beforeAll(async () => {
  sharedDatabase = await createTestDatabase()
  sharedAdmin = new pg.Client({ connectionString: sharedDatabase.adminUrl })
  await sharedAdmin.connect()
}, 120_000)

afterAll(async () => {
  await sharedAdmin?.end()
  await sharedDatabase?.drop()
})

/**
 * R2：改设备位位置后终端不生效 —— 设备层只在发布时写进内容包、期望哈希只认版本哈希，
 * refreshContent 对账永远 current。修法：改位钩子让发布服务用发布管线同款收集现算设备层，
 * 为受影响版本重建「设备层覆盖」自差分，本设备的期望哈希改成覆盖目标的哈希。
 * 本套件直接调服务层验证：改位 → 期望变 update + 新哈希 → 覆盖差分里的设备层坐标 == 新位置 →
 * 终端报新哈希后回到 current。
 */
describe.skipIf(!hasTestDatabase())('R2 改位后设备层覆盖（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let db: ReturnType<typeof createDatabase>
  let fleet: DeviceFleetService
  let service: ReleaseService
  const storage = new MemoryObjectStorage()
  const key = privateKeyFromSeed(SEED)
  const ids = {} as Record<'project' | 'space' | 'poi' | 'slot' | 'device', string>
  const actor = { tenantId: TENANT, userId: USER, scope: undefined }
  const state = {
    releaseId: '',
    releaseHash: '',
    overlay1Hash: '',
    overlay2Hash: '',
    v2Id: '',
    v2Hash: '',
    v3Id: '',
    v3Hash: '',
    v4Id: '',
    v4Hash: '',
    v4Seq: 0,
  }

  type UpdateParams = {
    contentHash: string
    full: { url: string; size: number; sha256: string }
    deltas: Array<{ url: string; size: number; sha256: string; baseContentHash: string }>
  }

  /** 按服务端真实供包口径取一个下载 URL 指向的对象（变体 v=full 按代寻址：差分 → 目标哈希 → 同代侧车 → 整包） */
  async function servedObject(url: string): Promise<Buffer> {
    const u = new URL(url)
    const artifactId = u.pathname.split('/').pop() as string
    const row = (
      await admin.query<{ storage_key: string; release_id: string }>(
        'select storage_key, release_id from release_artifacts where id = $1',
        [artifactId],
      )
    ).rows[0]
    expect(row, '产物行应存在').toBeTruthy()
    if (u.searchParams.get('v') === 'full') {
      const deltaObj = await storage.get(row?.storage_key as string)
      expect(deltaObj, '覆盖差分应存在').toBeTruthy()
      const files = new Map(
        readZip(Buffer.from(deltaObj?.body as Uint8Array)).map((e) => [e.path, e.data]),
      )
      const dj = JSON.parse(Buffer.from(files.get('delta.json') as Uint8Array).toString()) as {
        targetContentHash: string
      }
      const gen = dj.targetContentHash.slice(0, 16)
      const metaStored = await storage.get(
        `t/${TENANT}/releases/${row?.release_id}/layer-overlay-full-${gen}.json`,
      )
      expect(metaStored, '同代合并整包侧车应存在').toBeTruthy()
      const meta = JSON.parse(Buffer.from(metaStored?.body as Uint8Array).toString()) as {
        targetContentHash: string
        key: string
        size: number
        sha256: string
      }
      expect(meta.targetContentHash).toBe(dj.targetContentHash)
      const obj = await storage.get(meta.key)
      expect(obj).toBeTruthy()
      const body = Buffer.from(obj?.body as Uint8Array)
      expect(body.length).toBe(meta.size)
      expect(sha256Hex(body)).toBe(meta.sha256)
      return body
    }
    const obj = await storage.get(row?.storage_key as string)
    expect(obj).toBeTruthy()
    return Buffer.from(obj?.body as Uint8Array)
  }

  /**
   * 按终端 ContentUpdater 口径模拟收敛：当前哈希能对上某条差分的基线就走差分
   * （装完必须到达 params.contentHash）；否则走整包（整包清单哈希必须等于
   * params.contentHash）。任一路径对不上就是 HASH_MISMATCH。
   */
  async function expectTerminalConverges(
    params: UpdateParams,
    currentHash: string | null,
  ): Promise<'delta' | 'full'> {
    const delta = currentHash
      ? params.deltas.find((d) => d.baseContentHash === currentHash)
      : undefined
    if (delta) {
      const body = await servedObject(delta.url)
      expect(body.length).toBe(delta.size)
      expect(sha256Hex(body)).toBe(delta.sha256)
      const files = new Map(readZip(body).map((e) => [e.path, e.data]))
      const dj = JSON.parse(Buffer.from(files.get('delta.json') as Uint8Array).toString()) as {
        baseContentHash: string
        targetContentHash: string
      }
      expect(dj.baseContentHash).toBe(currentHash)
      expect(dj.targetContentHash).toBe(params.contentHash)
      return 'delta'
    }
    const body = await servedObject(params.full.url)
    expect(body.length).toBe(params.full.size)
    expect(sha256Hex(body)).toBe(params.full.sha256)
    const files = new Map(readZip(body).map((e) => [e.path, e.data]))
    const manifest = JSON.parse(
      Buffer.from(files.get('manifest.json') as Uint8Array).toString(),
    ) as { contentHash: string }
    expect(manifest.contentHash).toBe(params.contentHash)
    return 'full'
  }

  beforeAll(async () => {
    database = sharedDatabase as TestDatabase
    admin = sharedAdmin as pg.Client
    await admin.query('insert into tenants (id, name, slug, features) values ($1, $2, $3, $4)', [
      TENANT,
      'd2',
      'd2',
      ['release'],
    ])
    await admin.query(
      `insert into users (id, display_name, email) values ($1, '发布员', 'd2@example.test')`,
      [USER],
    )
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    ids.project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '改位测试园区', 'MV', 'active', 'park', '{zh}') returning id`,
      [TENANT],
    )
    ids.space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"园区"}') returning id`,
      [TENANT, ids.project],
    )
    ids.poi = await one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh":"大门"}', 100, 100, 'active') returning id`,
      [TENANT, ids.project, ids.space],
    )
    // 底图（构造的测试字节）：发布前检查要求空间挂 ready 底图
    const tiles = Buffer.from('PMTiles layer-refresh test bytes')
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
    // 设备位（带位置）+ 在役设备绑定
    ids.slot = await one(
      `insert into device_slots (tenant_id, project_id, name, space_id, x, y, floor, heading, status)
       values ($1, $2, '大厅导览屏', $3, 100, 200, 0, 90, 'active') returning id`,
      [TENANT, ids.project, ids.space],
    )
    ids.device = await one(
      `insert into devices (tenant_id, project_id, name, lifecycle, slot_id, space_id, x, y, floor)
       values ($1, $2, '大厅导览屏', 'active', $3, $4, 100, 200, 0) returning id`,
      [TENANT, ids.project, ids.slot, ids.space],
    )

    pool = createPool({ url: database.appUrl })
    db = createDatabase(pool)
    fleet = new DeviceFleetService({
      db,
      signer: DeviceTokenSigner.ephemeral('d2'),
      // 与 server.ts 同款接线：设备层输入变化 → 发布服务重生成覆盖并对账
      onDeviceLayersChanged: (info) => service.refreshDeviceLayers(info.tenantId, info.projectId),
    })
    const downloads = new DownloadSigner('test-secret', 'http://placeholder')
    service = new ReleaseService({
      db,
      storage,
      fleet,
      downloads,
      signingKey: key,
      enqueueBuild: (job) => service.build(job.tenantId, job.releaseId),
    })
  })

  afterAll(async () => {
    await pool?.end()
  })

  it('改位后：期望哈希变化判 update，覆盖差分里的设备层是新坐标，报新哈希后回 current', async () => {
    const release = await service.create(actor, { projectId: ids.project, notes: '首版' })
    expect(release.status).toBe('ready')
    expect(release.contentHash).toBeTruthy()
    const rollout = await service.createRollout(actor, {
      releaseId: release.id,
      targetKind: 'device',
      targetDeviceId: ids.device,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    expect(rollout.id).toBeTruthy()
    // 模拟终端把首版装上：回执成功，目标置 applied（否则在途指令会让对账一直是 updating）
    const target = (
      await admin.query<{ command_id: string }>(
        'select command_id from rollout_targets where rollout_id = $1 and device_id = $2',
        [rollout.id, ids.device],
      )
    ).rows[0]
    await service.onCommandAck(TENANT, ids.device, {
      commandId: target?.command_id as string,
      phase: 'succeeded',
      error: null,
      result: { contentHash: release.contentHash as string, releaseSeq: release.seq, via: 'full' },
    })

    // 终端在版本哈希上：对账 current
    const before = await service.desiredFor(TENANT, ids.device, release.contentHash as string)
    expect(before.state).toBe('current')
    expect(before.contentHash).toBe(release.contentHash)

    // 改位（走 fleet 正式入口：同步设备行 + 钩子重生成覆盖 + refreshContent）
    const slotRow = (
      await admin.query<{ version: number }>('select version from device_slots where id = $1', [
        ids.slot,
      ])
    ).rows[0]
    const moved = await fleet.updateSlot(actor, {
      id: ids.slot,
      expectedVersion: slotRow?.version as number,
      position: { pixel: { x: 640, y: 360 }, floor: 0 },
      heading: 180,
    })
    expect(moved.position).toEqual({ pixel: { x: 640, y: 360 }, floor: 0 })

    // 对账：同一台终端（还报版本哈希）→ update，且期望哈希已不是版本哈希
    const after = await service.desiredFor(TENANT, ids.device, release.contentHash as string)
    expect(after.state).toBe('update')
    expect(after.contentHash).not.toBe(release.contentHash)
    expect(after.params?.contentHash).toBe(after.contentHash)

    // 覆盖产物：以本版本为基线的自差分，里面的设备层是新的坐标与朝向
    const artifact = (
      await admin.query<{ storage_key: string }>(
        `select storage_key from release_artifacts
          where release_id = $1 and base_release_id = $1 and kind = 'delta'`,
        [release.id],
      )
    ).rows[0]
    expect(artifact).toBeDefined()
    const stored = await storage.get(artifact?.storage_key as string)
    const files = new Map(
      readZip(Buffer.from(stored?.body as Uint8Array)).map((e) => [e.path, e.data]),
    )
    const delta = JSON.parse(Buffer.from(files.get('delta.json') as Uint8Array).toString()) as {
      targetContentHash: string
    }
    expect(delta.targetContentHash).toBe(after.contentHash)
    const layer = JSON.parse(
      Buffer.from(files.get(`devices/${ids.slot}.json`) as Uint8Array).toString(),
    ) as { hereX: number; hereY: number; headingDeg: number }
    expect(layer.hereX).toBe(640)
    expect(layer.hereY).toBe(360)
    expect(layer.headingDeg).toBe(180)

    // 终端应用覆盖后报新哈希 → 回到 current
    const settled = await service.desiredFor(TENANT, ids.device, after.contentHash as string)
    expect(settled.state).toBe('current')
    expect(settled.contentHash).toBe(after.contentHash)

    // F2 收敛基线：在版本哈希上的终端走覆盖差分即达期望（差分基线 == 版本哈希）
    state.releaseId = release.id
    state.releaseHash = release.contentHash as string
    state.overlay1Hash = after.contentHash as string
    const viaDelta = await expectTerminalConverges(
      after.params as unknown as UpdateParams,
      release.contentHash as string,
    )
    expect(viaDelta).toBe('delta')
  })

  it('F2-a：在第一次覆盖哈希上再改位，整包回退收敛到新目标（无 HASH_MISMATCH）', async () => {
    const slotRow = (
      await admin.query<{ version: number }>('select version from device_slots where id = $1', [
        ids.slot,
      ])
    ).rows[0]
    const moved = await fleet.updateSlot(actor, {
      id: ids.slot,
      expectedVersion: slotRow?.version as number,
      position: { pixel: { x: 900, y: 700 }, floor: 0 },
      heading: 270,
    })
    expect(moved.position).toEqual({ pixel: { x: 900, y: 700 }, floor: 0 })

    // 终端还停在第一次覆盖的哈希上：新差分基线是版本哈希，对不上 → 只能走整包
    const res = await service.desiredFor(TENANT, ids.device, state.overlay1Hash)
    expect(res.state).toBe('update')
    expect(res.contentHash).not.toBe(state.overlay1Hash)
    expect(res.contentHash).not.toBe(state.releaseHash)
    const params = res.params as unknown as UpdateParams
    expect(params.contentHash).toBe(res.contentHash)
    const via = await expectTerminalConverges(params, state.overlay1Hash)
    expect(via).toBe('full')

    state.overlay2Hash = res.contentHash as string
    const settled = await service.desiredFor(TENANT, ids.device, state.overlay2Hash)
    expect(settled.state).toBe('current')
  })

  it('F2-b：覆盖已存在后新激活的设备，首次整包即收敛（无 HASH_MISMATCH）', async () => {
    // 换机/重新激活的真实语义：新设备绑回原位时旧设备退役（一槽一台在役）
    await admin.query(`update devices set lifecycle = 'retired' where id = $1`, [ids.device])
    const device2 = (
      await admin.query<{ id: string }>(
        `insert into devices (tenant_id, project_id, name, lifecycle, slot_id, space_id, x, y, floor)
         values ($1, $2, '大厅导览屏（换机）', 'active', $3, $4, 900, 700, 0) returning id`,
        [TENANT, ids.project, ids.slot, ids.space],
      )
    ).rows[0]?.id as string
    const rollout = await service.createRollout(actor, {
      releaseId: state.releaseId,
      targetKind: 'device',
      targetDeviceId: device2,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    expect(rollout.id).toBeTruthy()

    // 全新终端（本地无内容）：没有差分基线可对，只能走整包——整包必须是合并整包
    const fresh = await service.desiredFor(TENANT, device2, null)
    expect(fresh.state).toBe('update')
    expect(fresh.contentHash).toBe(state.overlay2Hash)
    const freshParams = fresh.params as unknown as UpdateParams
    const viaFresh = await expectTerminalConverges(freshParams, null)
    expect(viaFresh).toBe('full')

    // 重装/重新激活但本地还留着版本包：差分基线对得上，走差分同样收敛
    const kept = await service.desiredFor(TENANT, device2, state.releaseHash)
    expect(kept.state).toBe('update')
    const keptParams = kept.params as unknown as UpdateParams
    expect(keptParams.contentHash).toBe(state.overlay2Hash)
    const viaKept = await expectTerminalConverges(keptParams, state.releaseHash)
    expect(viaKept).toBe('delta')
  })

  // ── G3（第三轮返工）：覆盖的资源与一致性 ──────────────────────────────
  // 以下四条共用 F2-b 之后的状态：在役设备是换机后的 device2（按 slot 查），
  // 当前收敛在 state.overlay2Hash。move 辅助走 fleet 正式入口（同步 + 钩子重建覆盖）。
  async function activeDeviceId(): Promise<string> {
    const row = (
      await admin.query<{ id: string }>(
        `select id from devices where slot_id = $1 and lifecycle = 'active' and deleted_at is null`,
        [ids.slot],
      )
    ).rows[0]
    return row?.id as string
  }
  async function moveSlot(x: number, y: number, heading: number) {
    const slotRow = (
      await admin.query<{ version: number }>('select version from device_slots where id = $1', [
        ids.slot,
      ])
    ).rows[0]
    await fleet.updateSlot(actor, {
      id: ids.slot,
      expectedVersion: slotRow?.version as number,
      position: { pixel: { x, y }, floor: 0 },
      heading,
    })
  }
  async function targetOf(deviceId: string) {
    return (
      await admin.query<{ status: string; command_id: string }>(
        `select status, command_id from rollout_targets
          where device_id = $1 order by updated_at desc limit 1`,
        [deviceId],
      )
    ).rows[0] as { status: string; command_id: string }
  }
  const g3 = { h3: '', h4: '', h5: '' }

  /** 读某版本当前覆盖差分里的设备层文件（按产物行现指的代） */
  async function servedLayerOf(releaseId: string, slotId: string): Promise<Buffer> {
    const artifact = (
      await admin.query<{ storage_key: string }>(
        `select storage_key from release_artifacts
          where release_id = $1 and base_release_id = $1 and kind = 'delta'`,
        [releaseId],
      )
    ).rows[0]
    const stored = await storage.get(artifact?.storage_key as string)
    expect(stored, '覆盖差分应存在').toBeTruthy()
    const files = new Map(
      readZip(Buffer.from(stored?.body as Uint8Array)).map((e) => [e.path, e.data]),
    )
    return Buffer.from(files.get(`devices/${slotId}.json`) as Uint8Array)
  }

  it('G3d：succeeded 回执报旧哈希不判收敛——目标不置 active，对账补发新指令，报对才生效', async () => {
    const deviceId = await activeDeviceId()
    await moveSlot(700, 300, 90)
    const res = await service.desiredFor(TENANT, deviceId, state.overlay2Hash)
    expect(res.state).toBe('update')
    const h3 = res.contentHash as string
    expect(h3).not.toBe(state.overlay2Hash)
    g3.h3 = h3
    const t1 = await targetOf(deviceId)
    // 终端把旧指令装完回 succeeded，但报的是旧哈希：装的不是期望内容
    await service.onCommandAck(TENANT, deviceId, {
      commandId: t1.command_id,
      phase: 'succeeded',
      error: null,
      result: { contentHash: state.overlay2Hash, releaseSeq: 1, via: 'full' },
    })
    // H4 语义：不判收敛、也不立即判失败——目标回 pending 打自动重发标记，等退避/对账补发
    const t2 = await targetOf(deviceId)
    expect(t2.status).toBe('pending')
    expect(t2.command_id).toBe(t1.command_id)
    const marked = (
      await admin.query<{ error_code: string }>(
        'select error_code from rollout_targets where device_id = $1 order by updated_at desc limit 1',
        [deviceId],
      )
    ).rows[0]
    expect(marked?.error_code).toBe('AUTO_RESEND')
    // 终端来对账（在线）→ 不等退避，立即补发一条新指令
    const again = await service.desiredFor(TENANT, deviceId, state.overlay2Hash)
    expect(again.state).toBe('update')
    expect(again.commandId).toBeTruthy()
    expect(again.commandId).not.toBe(t1.command_id)
    // 重发的指令报对哈希才置 active
    await service.onCommandAck(TENANT, deviceId, {
      commandId: again.commandId as string,
      phase: 'succeeded',
      error: null,
      result: { contentHash: h3, releaseSeq: 1, via: 'delta' },
    })
    const t3 = await targetOf(deviceId)
    expect(t3.status).toBe('active')
    const settled = await service.desiredFor(TENANT, deviceId, h3)
    expect(settled.state).toBe('current')
  })

  it('G3c：在途指令参数已过期时，对账作废旧指令并下发与顶层一致的新参数', async () => {
    const deviceId = await activeDeviceId()
    await moveSlot(500, 500, 45)
    const first = await service.desiredFor(TENANT, deviceId, g3.h3)
    expect(first.state).toBe('update')
    const h4 = first.contentHash as string
    g3.h4 = h4
    const staleCommandId = first.commandId as string
    expect((first.params as unknown as UpdateParams).contentHash).toBe(h4)
    // 指令还开着的时候又改了一次位：覆盖目标再变，旧指令参数过期
    await moveSlot(550, 550, 135)
    const second = await service.desiredFor(TENANT, deviceId, g3.h3)
    expect(second.state).toBe('update')
    const h5 = second.contentHash as string
    expect(h5).not.toBe(h4)
    g3.h5 = h5
    // 顶层哈希与参数哈希必须一致，且不是过期的那条指令
    expect((second.params as unknown as UpdateParams).contentHash).toBe(h5)
    expect(second.commandId).not.toBe(staleCommandId)
    const staleRow = (
      await admin.query<{ status: string }>('select status from device_commands where id = $1', [
        staleCommandId,
      ])
    ).rows[0]
    expect(staleRow?.status).toBe('cancelled')
    const t = await targetOf(deviceId)
    await service.onCommandAck(TENANT, deviceId, {
      commandId: t.command_id,
      phase: 'succeeded',
      error: null,
      result: { contentHash: h5, releaseSeq: 1, via: 'delta' },
    })
    expect((await targetOf(deviceId)).status).toBe('active')
  })

  it('G3b/H3：覆盖三件按代写键；上一代不立即删，进保留期（代际登记可查）', async () => {
    const prefix = `t/${TENANT}/releases/${state.releaseId}`
    const gen = (h: string) => h.slice(0, 16)
    const artifact = (
      await admin.query<{ storage_key: string }>(
        `select storage_key from release_artifacts
          where release_id = $1 and base_release_id = $1 and kind = 'delta'`,
        [state.releaseId],
      )
    ).rows[0]
    // 当前代：产物行指向按代键，整包与侧车同代齐全
    expect(artifact?.storage_key).toBe(`${prefix}/layer-overlay-${gen(g3.h5)}.zip`)
    expect(await storage.get(`${prefix}/layer-overlay-full-${gen(g3.h5)}.zip`)).toBeTruthy()
    expect(await storage.get(`${prefix}/layer-overlay-full-${gen(g3.h5)}.json`)).toBeTruthy()
    // 上几代（H3 前是立即回收）：下载可能还在分段读它们，改判保留——三件都还在
    for (const h of [g3.h4, g3.h3, state.overlay2Hash]) {
      expect(await storage.get(`${prefix}/layer-overlay-${gen(h)}.zip`)).toBeTruthy()
      expect(await storage.get(`${prefix}/layer-overlay-full-${gen(h)}.zip`)).toBeTruthy()
      expect(await storage.get(`${prefix}/layer-overlay-full-${gen(h)}.json`)).toBeTruthy()
    }
    // 代际登记：当前代 = h5；被取代的代都打了保留到期时间
    const indexStored = await storage.get(`${prefix}/layer-overlay-index.json`)
    expect(indexStored).toBeTruthy()
    const index = JSON.parse(Buffer.from(indexStored?.body as Uint8Array).toString()) as {
      current: string
      generations: Record<string, { retainUntil: string | null }>
    }
    expect(index.current).toBe(gen(g3.h5))
    expect(index.generations[gen(g3.h5)]?.retainUntil).toBeNull()
    expect(index.generations[gen(g3.h4)]?.retainUntil).toBeTruthy()
    // F2 时期固定键仍是立即回收的历史残留
    expect(await storage.get(`${prefix}/layer-overlay.zip`)).toBeNull()
    expect(await storage.get(`${prefix}/layer-overlay-full.zip`)).toBeNull()
    expect(await storage.get(`${prefix}/layer-overlay-full.json`)).toBeNull()
  })

  it('G3a：只给在用版本重建覆盖；不再被使用的版本停建并转入保留期', async () => {
    const deviceId = await activeDeviceId()
    // 第二个 ready 版本：从没下发给任何设备，不在用
    const release2 = await service.create(actor, { projectId: ids.project, notes: '无人用版' })
    expect(release2.status).toBe('ready')
    await moveSlot(600, 620, 200)
    const overlayOf = async (releaseId: string) =>
      (
        await admin.query<{ storage_key: string }>(
          `select storage_key from release_artifacts
            where release_id = $1 and base_release_id = $1 and kind = 'delta'`,
          [releaseId],
        )
      ).rows[0]
    // 不在用：连覆盖产物行都不该生成（更不会有整包对象被白白构建）
    expect(await overlayOf(release2.id)).toBeUndefined()
    // 在用版本：覆盖照常重建到新目标
    const res = await service.desiredFor(TENANT, deviceId, g3.h5)
    expect(res.state).toBe('update')
    const h6 = res.contentHash as string
    const artifact = await overlayOf(state.releaseId)
    expect(artifact?.storage_key).toBe(
      `t/${TENANT}/releases/${state.releaseId}/layer-overlay-${h6.slice(0, 16)}.zip`,
    )
    expect(await storage.get(artifact?.storage_key as string)).toBeTruthy()
    // 让在用版本「不再被使用」：目标作废后再次改位，不再重建（行指针不动），
    // 对象转入保留期（H3）——可能还有终端在分段读这一代，不能立即删
    await admin.query(`update rollout_targets set status = 'superseded' where device_id = $1`, [
      deviceId,
    ])
    await moveSlot(620, 640, 220)
    expect(await storage.get(artifact?.storage_key as string)).toBeTruthy()
    expect(
      await storage.get(
        `t/${TENANT}/releases/${state.releaseId}/layer-overlay-full-${h6.slice(0, 16)}.zip`,
      ),
    ).toBeTruthy()
    const indexStored = await storage.get(
      `t/${TENANT}/releases/${state.releaseId}/layer-overlay-index.json`,
    )
    const index = JSON.parse(Buffer.from(indexStored?.body as Uint8Array).toString()) as {
      current: string | null
      generations: Record<string, { retainUntil: string | null }>
    }
    expect(index.current).toBeNull()
    expect(index.generations[h6.slice(0, 16)]?.retainUntil).toBeTruthy()
  })

  // ── H（第四轮返工）：下发时补建、真在用判定、按代下载、服务端自愈 ──────────

  it('H2：设备换版后旧版不再重建——改位只重建当前装着的版本', async () => {
    const deviceId = await activeDeviceId()
    // 当前装着的版本（release1）：记下它的覆盖行
    const before = (
      await admin.query<{ storage_key: string; sha256: string }>(
        `select storage_key, sha256 from release_artifacts
          where release_id = $1 and base_release_id = $1 and kind = 'delta'`,
        [state.releaseId],
      )
    ).rows[0]
    // 发布新版并下发装上（真实流程：建下发 → 回执生效）
    const v2 = await service.create(actor, { projectId: ids.project, notes: '换版目标' })
    expect(v2.status).toBe('ready')
    const rollout2 = await service.createRollout(actor, {
      releaseId: v2.id,
      targetKind: 'device',
      targetDeviceId: deviceId,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    const t2 = (
      await admin.query<{ command_id: string }>(
        'select command_id from rollout_targets where rollout_id = $1 and device_id = $2',
        [rollout2.id, deviceId],
      )
    ).rows[0]
    await service.onCommandAck(TENANT, deviceId, {
      commandId: t2?.command_id as string,
      phase: 'succeeded',
      error: null,
      result: { contentHash: v2.contentHash as string, releaseSeq: v2.seq, via: 'full' },
    })
    expect((await targetOf(deviceId)).status).toBe('active')
    // 改位：v2（装着）应重建覆盖；release1（已换下）不应重建——产物行逐字不变
    await moveSlot(300, 320, 60)
    const v2Overlay = (
      await admin.query<{ storage_key: string }>(
        `select storage_key from release_artifacts
          where release_id = $1 and base_release_id = $1 and kind = 'delta'`,
        [v2.id],
      )
    ).rows[0]
    expect(v2Overlay?.storage_key).toContain('layer-overlay-')
    expect(await storage.get(v2Overlay?.storage_key as string)).toBeTruthy()
    const afterOld = (
      await admin.query<{ storage_key: string; sha256: string }>(
        `select storage_key, sha256 from release_artifacts
          where release_id = $1 and base_release_id = $1 and kind = 'delta'`,
        [state.releaseId],
      )
    ).rows[0]
    expect(afterOld?.storage_key).toBe(before?.storage_key)
    expect(afterOld?.sha256).toBe(before?.sha256)
    // 设备对账收敛到 v2 的覆盖目标
    const res = await service.desiredFor(TENANT, deviceId, v2.contentHash as string)
    expect(res.state).toBe('update')
    const layer = JSON.parse((await servedLayerOf(v2.id, ids.slot)).toString()) as {
      hereX: number
      hereY: number
    }
    expect(layer.hereX).toBe(300)
    expect(layer.hereY).toBe(320)
    await service.onCommandAck(TENANT, deviceId, {
      commandId: res.commandId as string,
      phase: 'succeeded',
      error: null,
      result: { contentHash: res.contentHash as string, releaseSeq: v2.seq, via: 'delta' },
    })
    expect((await targetOf(deviceId)).status).toBe('active')
    state.v2Id = v2.id
    state.v2Hash = res.contentHash as string
  })

  it('H1-a：先发布、后改位、再下发——下发时补建覆盖，期望是新坐标的合并包', async () => {
    const deviceId = await activeDeviceId()
    // 发布 v3（此刻槽位停在 H2 末尾的 300,320）
    const v3 = await service.create(actor, { projectId: ids.project, notes: '先发布后改位' })
    expect(v3.status).toBe('ready')
    // 改位到 640,360：v3 没下发给任何设备，刷新不会为它建覆盖
    await moveSlot(640, 360, 120)
    const overlayRow = (
      await admin.query(
        `select 1 from release_artifacts
          where release_id = $1 and base_release_id = $1 and kind = 'delta'`,
        [v3.id],
      )
    ).rows[0]
    expect(overlayRow).toBeUndefined()
    // 下发：建指令时必须先补建覆盖，参数哈希 = 含新坐标的覆盖目标，不是版本哈希本身
    const rollout = await service.createRollout(actor, {
      releaseId: v3.id,
      targetKind: 'device',
      targetDeviceId: deviceId,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    const t = (
      await admin.query<{ command_id: string }>(
        'select command_id from rollout_targets where rollout_id = $1 and device_id = $2',
        [rollout.id, deviceId],
      )
    ).rows[0]
    const cmd = (
      await admin.query<{ params: UpdateParams }>(
        'select params from device_commands where id = $1',
        [t?.command_id],
      )
    ).rows[0]
    expect(cmd?.params.contentHash).not.toBe(v3.contentHash)
    // 参数指向的合并整包里，设备层就是改位后的 640/360（不是发布时的旧坐标）
    const body = await servedObject(cmd?.params.full.url as string)
    const files = new Map(readZip(body).map((e) => [e.path, e.data]))
    const layer = JSON.parse(
      Buffer.from(files.get(`devices/${ids.slot}.json`) as Uint8Array).toString(),
    ) as { hereX: number; hereY: number }
    expect(layer.hereX).toBe(640)
    expect(layer.hereY).toBe(360)
    const via = await expectTerminalConverges(cmd?.params as unknown as UpdateParams, state.v2Hash)
    await service.onCommandAck(TENANT, deviceId, {
      commandId: t?.command_id as string,
      phase: 'succeeded',
      error: null,
      result: { contentHash: cmd?.params.contentHash as string, releaseSeq: v3.seq, via },
    })
    expect((await targetOf(deviceId)).status).toBe('active')
    state.v3Id = v3.id
    state.v3Hash = cmd?.params.contentHash as string
  })

  it('H1-b：回滚到旧版（覆盖已停建）——下发时补建，期望含当前坐标', async () => {
    const deviceId = await activeDeviceId()
    // 再改位：当前装着的 v3 重建覆盖；v2 已换下、覆盖停在旧坐标
    await moveSlot(200, 240, 30)
    const v2Row = (
      await admin.query<{ content_hash: string }>(
        'select content_hash from releases where id = $1',
        [state.v2Id],
      )
    ).rows[0]
    const rollout = await service.rollback(actor, {
      projectId: ids.project,
      toReleaseId: state.v2Id,
    })
    const t = (
      await admin.query<{ command_id: string }>(
        'select command_id from rollout_targets where rollout_id = $1 and device_id = $2',
        [rollout.id, deviceId],
      )
    ).rows[0]
    const cmd = (
      await admin.query<{ params: UpdateParams }>(
        'select params from device_commands where id = $1',
        [t?.command_id],
      )
    ).rows[0]
    // 期望哈希是含当前坐标（200,240）的合并目标，不是 v2 版本哈希、也不是旧覆盖哈希
    expect(cmd?.params.contentHash).not.toBe(v2Row?.content_hash)
    expect(cmd?.params.contentHash).not.toBe(state.v2Hash)
    const layer = JSON.parse((await servedLayerOf(state.v2Id, ids.slot)).toString()) as {
      hereX: number
      hereY: number
    }
    expect(layer.hereX).toBe(200)
    expect(layer.hereY).toBe(240)
    await service.onCommandAck(TENANT, deviceId, {
      commandId: t?.command_id as string,
      phase: 'succeeded',
      error: null,
      result: {
        contentHash: cmd?.params.contentHash as string,
        releaseSeq: 2,
        via: 'full',
      },
    })
    expect((await targetOf(deviceId)).status).toBe('active')
    state.v2Hash = cmd?.params.contentHash as string
  })

  it('H1-c：排程下发——排程后改位，到点触发时补建，期望含触发时坐标', async () => {
    const deviceId = await activeDeviceId()
    const v4 = await service.create(actor, { projectId: ids.project, notes: '排程版' })
    expect(v4.status).toBe('ready')
    const rollout = await service.createRollout(actor, {
      releaseId: v4.id,
      targetKind: 'device',
      targetDeviceId: deviceId,
      strategy: 'scheduled',
      scheduledAt: new Date(Date.now() + 1500).toISOString(),
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    // 排程后、触发前改位
    await moveSlot(480, 260, 75)
    // 等到点并跑维护循环（线上由 server 每分钟调同一入口）
    await new Promise((r) => setTimeout(r, 1800))
    await service.maintain([TENANT])
    const t = (
      await admin.query<{ command_id: string | null }>(
        'select command_id from rollout_targets where rollout_id = $1 and device_id = $2',
        [rollout.id, deviceId],
      )
    ).rows[0]
    expect(t?.command_id).toBeTruthy()
    const cmd = (
      await admin.query<{ params: UpdateParams }>(
        'select params from device_commands where id = $1',
        [t?.command_id],
      )
    ).rows[0]
    expect(cmd?.params.contentHash).not.toBe(v4.contentHash)
    const layer = JSON.parse((await servedLayerOf(v4.id, ids.slot)).toString()) as {
      hereX: number
      hereY: number
    }
    expect(layer.hereX).toBe(480)
    expect(layer.hereY).toBe(260)
    await service.onCommandAck(TENANT, deviceId, {
      commandId: t?.command_id as string,
      phase: 'succeeded',
      error: null,
      result: { contentHash: cmd?.params.contentHash as string, releaseSeq: v4.seq, via: 'full' },
    })
    expect((await targetOf(deviceId)).status).toBe('active')
    state.v4Id = v4.id
    state.v4Hash = cmd?.params.contentHash as string
    state.v4Seq = v4.seq
  })

  it('H4：改位时服务端直接作废在途旧指令并重下——不依赖终端来查', async () => {
    const deviceId = await activeDeviceId()
    // 改位并对账，拿到一条在途指令（终端正在下载这一代）
    await moveSlot(520, 300, 10)
    const res = await service.desiredFor(TENANT, deviceId, state.v4Hash)
    expect(res.state).toBe('update')
    const staleCommandId = res.commandId as string
    const staleHash = res.contentHash as string
    // 终端下载中（不来对账）又改位——服务端在改位时就该作废旧指令、换上新指令
    await moveSlot(560, 340, 20)
    const old = (
      await admin.query<{ status: string }>('select status from device_commands where id = $1', [
        staleCommandId,
      ])
    ).rows[0]
    expect(old?.status).toBe('cancelled')
    const t = await targetOf(deviceId)
    expect(t.command_id).not.toBe(staleCommandId)
    const cmd = (
      await admin.query<{ params: UpdateParams }>(
        'select params from device_commands where id = $1',
        [t.command_id],
      )
    ).rows[0]
    expect(cmd?.params.contentHash).not.toBe(staleHash)
    const layer = JSON.parse((await servedLayerOf(state.v4Id, ids.slot)).toString()) as {
      hereX: number
      hereY: number
    }
    expect(layer.hereX).toBe(560)
    expect(layer.hereY).toBe(340)
    // 旧指令迟到的成功回执（装完旧坐标报旧哈希）：目标已指向新指令，不能被旧回执置 active
    await service.onCommandAck(TENANT, deviceId, {
      commandId: staleCommandId,
      phase: 'succeeded',
      error: null,
      result: { contentHash: staleHash, releaseSeq: state.v4Seq, via: 'full' },
    })
    expect((await targetOf(deviceId)).status).not.toBe('active')
    // 新指令报对才生效
    await service.onCommandAck(TENANT, deviceId, {
      commandId: t.command_id,
      phase: 'succeeded',
      error: null,
      result: {
        contentHash: cmd?.params.contentHash as string,
        releaseSeq: state.v4Seq,
        via: 'delta',
      },
    })
    expect((await targetOf(deviceId)).status).toBe('active')
    state.v4Hash = cmd?.params.contentHash as string
  })

  it('H4/I1/I2：失败回执自动重发——退避 5/10/20/40/60 按失败链计、到点补发、超限标失败可见', async () => {
    const deviceId = await activeDeviceId()
    const rollout = await service.createRollout(actor, {
      releaseId: state.v4Id,
      targetKind: 'device',
      targetDeviceId: deviceId,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    // 可调假时钟：退避到期以失败盖戳（真实时钟）为基准，偏移越过本轮退避即到期
    let offsetMs = 0
    const clock = new ReleaseService({
      db,
      storage,
      fleet,
      downloads: new DownloadSigner('test-secret', 'http://placeholder'),
      signingKey: key,
      enqueueBuild: (job) => service.build(job.tenantId, job.releaseId),
      now: () => new Date(Date.now() + offsetMs),
    })
    const full = async () =>
      (
        await admin.query<{
          status: string
          retry_count: number
          attempts: number
          error_code: string
          error_message: string
        }>(
          'select status, retry_count, attempts, error_code, error_message from rollout_targets where rollout_id = $1 and device_id = $2',
          [rollout.id, deviceId],
        )
      ).rows[0]
    const backoffs = [5_000, 10_000, 20_000, 40_000, 60_000]
    let t = await targetOf(deviceId)
    expect(t.command_id).toBeTruthy()
    for (let round = 1; round <= 5; round++) {
      await service.onCommandAck(TENANT, deviceId, {
        commandId: t.command_id,
        phase: 'failed',
        error: { code: 'DOWNLOAD_FAILED', message: '网络中断' },
        result: null,
      })
      const marked = await full()
      expect(marked?.status).toBe('pending')
      // 失败链计数随重发递增（I1）：第 round 次失败记 round
      expect(marked?.retry_count).toBe(round)
      // 退避没到（真实时钟）：推进不派新指令，指令号不变
      await service.advance(TENANT, rollout.id)
      expect((await targetOf(deviceId)).command_id).toBe(t.command_id)
      // 退避到点（假时钟越过本轮退避）：补发新指令
      offsetMs = (backoffs[round - 1] as number) + 5_000
      await clock.advance(TENANT, rollout.id)
      const next = await targetOf(deviceId)
      expect(next.command_id).not.toBe(t.command_id)
      expect(next.status).toBe('queued')
      t = next
    }
    // 第 6 次失败：失败链 5 次重发已用尽 → 标失败且原因可见；
    // attempts 是总派发数（首发 + 5 次重发 = 6），不参与超限判断（I1）
    await service.onCommandAck(TENANT, deviceId, {
      commandId: t.command_id,
      phase: 'failed',
      error: { code: 'DOWNLOAD_FAILED', message: '网络中断' },
      result: null,
    })
    const final = await full()
    expect(final?.status).toBe('failed')
    expect(final?.retry_count).toBe(5)
    expect(final?.attempts).toBe(6)
    expect(final?.error_code).toBe('DOWNLOAD_FAILED')
    expect(final?.error_message).toContain('已自动重发 5 次')
  })

  it('H3：分段下载中途改位——旧链接按代读完旧包校验通过，随后新指令更新到新坐标', async () => {
    const deviceId = await activeDeviceId()
    const app = Fastify()
    registerArtifactDownloads(app, {
      db,
      storage,
      signer: new DownloadSigner('test-secret', 'http://placeholder'),
    })
    try {
      // 前置：上一条（H4 上限测试）把 v4 目标打到 failed——运维重新下发一次 v4，
      // 设备按当前覆盖哈希回执生效，回到健康的在役状态
      const reRollout = await service.createRollout(actor, {
        releaseId: state.v4Id,
        targetKind: 'device',
        targetDeviceId: deviceId,
        strategy: 'immediate',
        failureThreshold: 20,
        switchWhen: 'idle',
      })
      const t0 = (
        await admin.query<{ command_id: string }>(
          'select command_id from rollout_targets where rollout_id = $1 and device_id = $2',
          [reRollout.id, deviceId],
        )
      ).rows[0]
      await service.onCommandAck(TENANT, deviceId, {
        commandId: t0?.command_id as string,
        phase: 'succeeded',
        error: null,
        result: { contentHash: state.v4Hash, releaseSeq: state.v4Seq, via: 'none' },
      })
      expect((await targetOf(deviceId)).status).toBe('active')
      // 改位生成新一代 A，对账拿到带代号的参数
      await moveSlot(600, 200, 140)
      const resA = await service.desiredFor(TENANT, deviceId, state.v4Hash)
      expect(resA.state).toBe('update')
      const paramsA = resA.params as unknown as UpdateParams
      const genA = (paramsA.contentHash as string).slice(0, 16)
      expect(paramsA.full.url).toContain(`g=${genA}`)
      const size = paramsA.full.size
      const third = Math.floor(size / 3)
      const get = async (url: string, range: string) => {
        const u = new URL(url)
        return app.inject({ url: `${u.pathname}${u.search}`, headers: { range } })
      }
      // 限速终端的样子：先读第一段
      const head = await get(paramsA.full.url, `bytes=0-${third - 1}`)
      expect(head.statusCode).toBe(206)
      // 下载中途又改位 → 新一代 B 建成，产物行指针切走
      await moveSlot(660, 220, 160)
      // 旧链接继续读完剩余两段：必须仍是 A 代字节，拼起来整包哈希与要约一致
      const mid = await get(paramsA.full.url, `bytes=${third}-${third * 2 - 1}`)
      const tail = await get(paramsA.full.url, `bytes=${third * 2}-`)
      expect(mid.statusCode).toBe(206)
      expect(tail.statusCode).toBe(206)
      const assembled = Buffer.concat([head.rawPayload, mid.rawPayload, tail.rawPayload])
      expect(assembled.length).toBe(size)
      expect(sha256Hex(assembled)).toBe(paramsA.full.sha256)
      const filesA = new Map(readZip(assembled).map((e) => [e.path, e.data]))
      const layerA = JSON.parse(
        Buffer.from(filesA.get(`devices/${ids.slot}.json`) as Uint8Array).toString(),
      ) as { hereX: number; hereY: number }
      expect(layerA.hereX).toBe(600)
      expect(layerA.hereY).toBe(200)
      // 旧差分链接同样按代取：改位后仍能取到 A 代差分且哈希对得上
      const v4Row = (
        await admin.query<{ content_hash: string }>(
          'select content_hash from releases where id = $1',
          [state.v4Id],
        )
      ).rows[0]
      const selfDelta = paramsA.deltas.find((d) => d.baseContentHash === v4Row?.content_hash)
      expect(selfDelta).toBeTruthy()
      const deltaRes = await get(selfDelta?.url as string, `bytes=0-`)
      expect(deltaRes.statusCode).toBe(206)
      expect(sha256Hex(deltaRes.rawPayload)).toBe(selfDelta?.sha256)
      // 终端装完 A 并回执：期望已是 B → 不判收敛；对账补发 B
      await service.onCommandAck(TENANT, deviceId, {
        commandId: resA.commandId as string,
        phase: 'succeeded',
        error: null,
        result: { contentHash: paramsA.contentHash, releaseSeq: state.v4Seq, via: 'full' },
      })
      const resB = await service.desiredFor(TENANT, deviceId, paramsA.contentHash)
      expect(resB.state).toBe('update')
      const layerB = JSON.parse((await servedLayerOf(state.v4Id, ids.slot)).toString()) as {
        hereX: number
        hereY: number
      }
      expect(layerB.hereX).toBe(660)
      expect(layerB.hereY).toBe(220)
      await service.onCommandAck(TENANT, deviceId, {
        commandId: resB.commandId as string,
        phase: 'succeeded',
        error: null,
        result: { contentHash: resB.contentHash as string, releaseSeq: state.v4Seq, via: 'delta' },
      })
      expect((await targetOf(deviceId)).status).toBe('active')
      state.v4Hash = resB.contentHash as string
    } finally {
      await app.close()
    }
  })

  it('I1：多次改位重下不吃失败链额度——改位后再失败仍有完整 5 次重发', async () => {
    const deviceId = await activeDeviceId()
    const rollout = await service.createRollout(actor, {
      releaseId: state.v4Id,
      targetKind: 'device',
      targetDeviceId: deviceId,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    const full = async () =>
      (
        await admin.query<{
          status: string
          command_id: string
          retry_count: number
          attempts: number
        }>(
          'select status, command_id, retry_count, attempts from rollout_targets where rollout_id = $1 and device_id = $2',
          [rollout.id, deviceId],
        )
      ).rows[0]
    // 连改三次位：每次服务端作废重下（attempts 累加到 4），失败链计数始终清零
    for (const [x, y] of [
      [680, 240],
      [700, 260],
      [720, 280],
    ] as const) {
      const before = await full()
      await moveSlot(x, y, 100)
      const after = await full()
      expect(after?.command_id).not.toBe(before?.command_id)
      expect(after?.status).toBe('queued')
      expect(after?.retry_count).toBe(0)
    }
    expect((await full())?.attempts).toBe(4)
    // 改位后再失败：仍从第 1 次重发算起（I1 的实测场景：此前 attempts=6 就误判超限）
    let t = await full()
    for (let round = 1; round <= 5; round++) {
      await service.onCommandAck(TENANT, deviceId, {
        commandId: t?.command_id as string,
        phase: 'failed',
        error: { code: 'DOWNLOAD_FAILED', message: '网络中断' },
        result: null,
      })
      const marked = await full()
      expect(marked?.status).toBe('pending')
      expect(marked?.retry_count).toBe(round)
      const res = await service.desiredFor(TENANT, deviceId, null)
      expect(res.state).toBe('update')
      t = await full()
      expect(t?.status).toBe('queued')
    }
    await service.onCommandAck(TENANT, deviceId, {
      commandId: t?.command_id as string,
      phase: 'failed',
      error: { code: 'DOWNLOAD_FAILED', message: '网络中断' },
      result: null,
    })
    const final = await full()
    expect(final?.status).toBe('failed')
    expect(final?.retry_count).toBe(5)
  })

  it('I1：判失败后同指令真回执到达——哈希一致重新判为已收敛', async () => {
    const deviceId = await activeDeviceId()
    const rollout = await service.createRollout(actor, {
      releaseId: state.v4Id,
      targetKind: 'device',
      targetDeviceId: deviceId,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    const full = async () =>
      (
        await admin.query<{ status: string; command_id: string; retry_count: number }>(
          'select status, command_id, retry_count from rollout_targets where rollout_id = $1 and device_id = $2',
          [rollout.id, deviceId],
        )
      ).rows[0]
    // 把失败链走完：第 6 次失败标 failed
    let t = await full()
    for (let round = 1; round <= 5; round++) {
      await service.onCommandAck(TENANT, deviceId, {
        commandId: t?.command_id as string,
        phase: 'failed',
        error: { code: 'DOWNLOAD_FAILED', message: '网络中断' },
        result: null,
      })
      await service.desiredFor(TENANT, deviceId, null)
      t = await full()
    }
    await service.onCommandAck(TENANT, deviceId, {
      commandId: t?.command_id as string,
      phase: 'failed',
      error: { code: 'DOWNLOAD_FAILED', message: '网络中断' },
      result: null,
    })
    expect((await full())?.status).toBe('failed')
    const lastCommandId = (await full())?.command_id as string
    const cmd = (
      await admin.query<{ params: { contentHash: string } }>(
        'select params from device_commands where id = $1',
        [lastCommandId],
      )
    ).rows[0]
    // 哈希对不上的迟到成功回执：不复活
    await service.onCommandAck(TENANT, deviceId, {
      commandId: lastCommandId,
      phase: 'succeeded',
      error: null,
      result: { contentHash: '0'.repeat(64), releaseSeq: state.v4Seq, via: 'full' },
    })
    expect((await full())?.status).toBe('failed')
    // 同一指令的真回执（哈希与期望一致）：重新判为已收敛，失败链清零
    await service.onCommandAck(TENANT, deviceId, {
      commandId: lastCommandId,
      phase: 'succeeded',
      error: null,
      result: {
        contentHash: cmd?.params.contentHash as string,
        releaseSeq: state.v4Seq,
        via: 'full',
      },
    })
    const revived = await full()
    expect(revived?.status).toBe('active')
    expect(revived?.retry_count).toBe(0)
  })

  it('I2：tick 精确推进——排程到点开跑、退避未到不派到点派', async () => {
    const deviceId = await activeDeviceId()
    const byRollout = async (rolloutId: string) =>
      (
        await admin.query<{ status: string; command_id: string | null }>(
          'select status, command_id from rollout_targets where rollout_id = $1 and device_id = $2',
          [rolloutId, deviceId],
        )
      ).rows[0]
    const clockService = (offsetMs: number) =>
      new ReleaseService({
        db,
        storage,
        fleet,
        downloads: new DownloadSigner('test-secret', 'http://placeholder'),
        signingKey: key,
        enqueueBuild: (job) => service.build(job.tenantId, job.releaseId),
        now: () => new Date(Date.now() + offsetMs),
      })
    // 排程下发：到点前 tick 不动；假时钟到点后 tick 开跑并派发
    const rollout = await service.createRollout(actor, {
      releaseId: state.v4Id,
      targetKind: 'device',
      targetDeviceId: deviceId,
      strategy: 'scheduled',
      scheduledAt: new Date(Date.now() + 60_000).toISOString(),
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    await service.tick([TENANT])
    expect((await byRollout(rollout.id))?.command_id).toBeNull()
    await clockService(61_000).tick([TENANT])
    const started = await byRollout(rollout.id)
    expect(started?.command_id).toBeTruthy()
    expect(started?.status).toBe('queued')
    // 退避：失败后真实时钟 tick 不派（5 秒未到）；假时钟越过 5 秒 tick 补发
    await service.onCommandAck(TENANT, deviceId, {
      commandId: started?.command_id as string,
      phase: 'failed',
      error: { code: 'DOWNLOAD_FAILED', message: '网络中断' },
      result: null,
    })
    expect((await byRollout(rollout.id))?.status).toBe('pending')
    await service.tick([TENANT])
    expect((await byRollout(rollout.id))?.command_id).toBe(started?.command_id)
    await clockService(6_000).tick([TENANT])
    const resent = await byRollout(rollout.id)
    expect(resent?.command_id).not.toBe(started?.command_id)
    expect(resent?.status).toBe('queued')
    // 收尾：报对生效
    const cmd = (
      await admin.query<{ params: { contentHash: string } }>(
        'select params from device_commands where id = $1',
        [resent?.command_id],
      )
    ).rows[0]
    await service.onCommandAck(TENANT, deviceId, {
      commandId: resent?.command_id as string,
      phase: 'succeeded',
      error: null,
      result: {
        contentHash: cmd?.params.contentHash as string,
        releaseSeq: state.v4Seq,
        via: 'full',
      },
    })
    expect((await byRollout(rollout.id))?.status).toBe('active')
  })

  it('J1：completed 下发单经 desiredFor 重下后失败，只靠 tick 走满 5 次重发并标 failed', async () => {
    const deviceId = await activeDeviceId()
    const byRollout = async (rolloutId: string) =>
      (
        await admin.query<{ status: string; command_id: string | null }>(
          'select status, command_id from rollout_targets where rollout_id = $1 and device_id = $2',
          [rolloutId, deviceId],
        )
      ).rows[0]
    const rolloutStatus = async (rolloutId: string) =>
      (
        await admin.query<{ status: string }>('select status from rollouts where id = $1', [
          rolloutId,
        ])
      ).rows[0]?.status
    const rollout = await service.createRollout(actor, {
      releaseId: state.v4Id,
      targetKind: 'device',
      targetDeviceId: deviceId,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    let current = await byRollout(rollout.id)
    expect(current?.command_id).toBeTruthy()
    const firstCmd = (
      await admin.query<{ params: { contentHash: string } }>(
        'select params from device_commands where id = $1',
        [current?.command_id],
      )
    ).rows[0]
    await service.onCommandAck(TENANT, deviceId, {
      commandId: current?.command_id as string,
      phase: 'succeeded',
      error: null,
      result: {
        contentHash: firstCmd?.params.contentHash as string,
        releaseSeq: state.v4Seq,
        via: 'full',
      },
    })
    expect(await rolloutStatus(rollout.id)).toBe('completed')

    // completed 下发单上的 active 目标经 desiredFor 重下；修复后应同事务翻回 running
    const rearmed = await service.desiredFor(TENANT, deviceId, null)
    expect(rearmed.state).toBe('update')
    const afterRearm = await byRollout(rollout.id)
    expect(afterRearm?.command_id).not.toBe(current?.command_id)
    expect(afterRearm?.status).toBe('queued')
    expect(await rolloutStatus(rollout.id)).toBe('running')

    const clockService = (offsetMs: number) =>
      new ReleaseService({
        db,
        storage,
        fleet,
        downloads: new DownloadSigner('test-secret', 'http://placeholder'),
        signingKey: key,
        enqueueBuild: (job) => service.build(job.tenantId, job.releaseId),
        now: () => new Date(Date.now() + offsetMs),
      })
    const backoffs = [5_000, 10_000, 20_000, 40_000, 60_000]
    current = afterRearm
    for (let round = 1; round <= 5; round++) {
      await service.onCommandAck(TENANT, deviceId, {
        commandId: current?.command_id as string,
        phase: 'failed',
        error: { code: 'DOWNLOAD_FAILED', message: '网络中断' },
        result: null,
      })
      const pending = await byRollout(rollout.id)
      expect(pending?.status).toBe('pending')
      expect(await rolloutStatus(rollout.id)).toBe('running')
      // 退避未到：只 tick 不派
      await service.tick([TENANT])
      expect((await byRollout(rollout.id))?.command_id).toBe(pending?.command_id)
      // 退避到点：只靠 tick 补发，不手动调 desiredFor
      await clockService((backoffs[round - 1] as number) + 5_000).tick([TENANT])
      const next = await byRollout(rollout.id)
      expect(next?.command_id).not.toBe(pending?.command_id)
      expect(next?.status).toBe('queued')
      current = next
    }
    await service.onCommandAck(TENANT, deviceId, {
      commandId: current?.command_id as string,
      phase: 'failed',
      error: { code: 'DOWNLOAD_FAILED', message: '网络中断' },
      result: null,
    })
    const final = (
      await admin.query<{ status: string; retry_count: number; error_code: string }>(
        'select status, retry_count, error_code from rollout_targets where rollout_id = $1 and device_id = $2',
        [rollout.id, deviceId],
      )
    ).rows[0]
    expect(final?.status).toBe('failed')
    expect(final?.retry_count).toBe(5)
    expect(final?.error_code).toBe('DOWNLOAD_FAILED')
  })

  it('N1：改另一台设备位后，已生效的 G 也收到重下指令', async () => {
    const deviceId = await activeDeviceId()
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    const hSlot = await one(
      `insert into device_slots (tenant_id, project_id, name, space_id, x, y, floor, heading, status)
       values ($1, $2, '另一台', $3, 200, 200, 0, 0, 'active') returning id`,
      [TENANT, ids.project, ids.space],
    )
    const hDevice = await one(
      `insert into devices (tenant_id, project_id, name, lifecycle, slot_id, space_id, x, y, floor)
       values ($1, $2, '另一台', 'active', $3, $4, 200, 200, 0) returning id`,
      [TENANT, ids.project, hSlot, ids.space],
    )
    expect(hDevice).toBeTruthy()
    // 新版本包同时含 G/H 两层；先挪 G 让覆盖差分里带 G 层，再收敛。之后改 H 时，
    // G 的覆盖目标哈希会跟着变（合并包口径），但 G 自己的设备层没有变。
    const release = await service.create(actor, { projectId: ids.project, notes: 'N1 双设备' })
    const gSlotRow = (
      await admin.query<{ version: number }>('select version from device_slots where id = $1', [
        ids.slot,
      ])
    ).rows[0]
    await fleet.updateSlot(actor, {
      id: ids.slot,
      expectedVersion: gSlotRow?.version as number,
      position: { pixel: { x: 120, y: 220 }, floor: 0 },
      heading: 0,
    })
    const rollout = await service.createRollout(actor, {
      releaseId: release.id,
      targetKind: 'device',
      targetDeviceId: deviceId,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    const before = await targetOf(deviceId)
    const beforeCmd = (
      await admin.query<{ params: { contentHash: string } }>(
        'select params from device_commands where id = $1',
        [before.command_id],
      )
    ).rows[0]
    await service.onCommandAck(TENANT, deviceId, {
      commandId: before.command_id,
      phase: 'succeeded',
      error: null,
      result: {
        contentHash: beforeCmd?.params.contentHash as string,
        releaseSeq: release.seq,
        via: 'full',
      },
    })
    expect((await targetOf(deviceId)).status).toBe('active')
    const [done] = (
      await admin.query<{ status: string }>('select status from rollouts where id = $1', [
        rollout.id,
      ])
    ).rows
    expect(done?.status).toBe('completed')

    const slotRow = (
      await admin.query<{ version: number }>('select version from device_slots where id = $1', [
        hSlot,
      ])
    ).rows[0]
    await fleet.updateSlot(actor, {
      id: hSlot,
      expectedVersion: slotRow?.version as number,
      position: { pixel: { x: 320, y: 260 }, floor: 0 },
      heading: 0,
    })

    const after = await targetOf(deviceId)
    expect(after.command_id).not.toBe(before.command_id)
    expect(after.status).toBe('queued')
    const [running] = (
      await admin.query<{ status: string }>('select status from rollouts where id = $1', [
        rollout.id,
      ])
    ).rows
    expect(running?.status).toBe('running')
    const afterCmd = (
      await admin.query<{
        params: { contentHash: string; deltas: { baseContentHash: string }[] }
      }>('select params from device_commands where id = $1', [after.command_id])
    ).rows[0]
    expect(afterCmd?.params.contentHash).not.toBe(beforeCmd?.params.contentHash)
    // 覆盖存在时只下覆盖自差分，普通版差分不能混进来（否则终端会装错目标）
    expect(afterCmd?.params.deltas).toHaveLength(1)
    expect(afterCmd?.params.deltas[0]?.baseContentHash).toBe(release.contentHash)
  })

  it('N2：发布后新建设备位，单台下发前补建覆盖，不拿版本自身哈希', async () => {
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    const project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, 'N2 园区', 'N2', 'active', 'park', '{zh}') returning id`,
      [TENANT],
    )
    const space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"园区"}') returning id`,
      [TENANT, project],
    )
    await one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh":"大门"}', 100, 100, 'active') returning id`,
      [TENANT, project, space],
    )
    const tiles = Buffer.from('N2 layer test bytes')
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
      [TENANT, project, space, asset],
    )
    await admin.query('update spaces set basemap_version_id = $1 where id = $2', [bm, space])
    const release = await service.create(actor, { projectId: project, notes: 'N2 无设备层' })
    expect(release.status).toBe('ready')
    const manifestRow = (
      await admin.query<{ manifest: { files: { path: string }[] } }>(
        'select manifest from releases where id = $1',
        [release.id],
      )
    ).rows[0]
    expect(manifestRow?.manifest).toBeTruthy()
    const base = manifestRow?.manifest as { files: { path: string }[] }
    expect(base.files.some((f) => f.path.startsWith('devices/'))).toBe(false)

    const slot = await one(
      `insert into device_slots (tenant_id, project_id, name, space_id, x, y, floor, heading, status)
       values ($1, $2, 'N2 屏', $3, 300, 300, 0, 0, 'active') returning id`,
      [TENANT, project, space],
    )
    const device = await one(
      `insert into devices (tenant_id, project_id, name, lifecycle, slot_id, space_id, x, y, floor)
       values ($1, $2, 'N2 屏', 'active', $3, $4, 300, 300, 0) returning id`,
      [TENANT, project, slot, space],
    )
    const rollout = await service.createRollout(actor, {
      releaseId: release.id,
      targetKind: 'device',
      targetDeviceId: device,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    expect(rollout.id).toBeTruthy()
    const target = (
      await admin.query<{ command_id: string | null }>(
        'select command_id from rollout_targets where rollout_id = $1 and device_id = $2',
        [rollout.id, device],
      )
    ).rows[0]
    const cmd = (
      await admin.query<{ params: { contentHash: string } }>(
        'select params from device_commands where id = $1',
        [target?.command_id],
      )
    ).rows[0]
    expect(cmd?.params.contentHash).not.toBe(release.contentHash)
    const artifact = (
      await admin.query<{ storage_key: string }>(
        `select storage_key from release_artifacts
          where release_id = $1 and base_release_id = $1 and kind = 'delta'`,
        [release.id],
      )
    ).rows[0]
    expect(artifact).toBeDefined()
    const stored = await storage.get(artifact?.storage_key as string)
    const files = new Map(
      readZip(Buffer.from(stored?.body as Uint8Array)).map((e) => [e.path, e.data]),
    )
    expect(files.has(`devices/${slot}.json`)).toBe(true)
    const delta = JSON.parse(Buffer.from(files.get('delta.json') as Uint8Array).toString()) as {
      targetContentHash: string
    }
    expect(delta.targetContentHash).toBe(cmd?.params.contentHash)
  })

  async function seedProject(label: string, code: string) {
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    const project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, $2, $3, 'active', 'park', '{zh}') returning id`,
      [TENANT, label, code],
    )
    const space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"园区"}') returning id`,
      [TENANT, project],
    )
    await one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh":"大门"}', 100, 100, 'active') returning id`,
      [TENANT, project, space],
    )
    const tiles = Buffer.from(`${code} layer test bytes`)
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
      [TENANT, project, space, asset],
    )
    await admin.query('update spaces set basemap_version_id = $1 where id = $2', [bm, space])
    return { project, space }
  }

  async function addSlotAndDevice(
    project: string,
    space: string,
    name: string,
    x: number,
    y: number,
  ): Promise<{ slot: string; device: string }> {
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    const slot = await one(
      `insert into device_slots (tenant_id, project_id, name, space_id, x, y, floor, heading, status)
       values ($1, $2, $3, $4, $5, $6, 0, 0, 'active') returning id`,
      [TENANT, project, name, space, x, y],
    )
    const device = await one(
      `insert into devices (tenant_id, project_id, name, lifecycle, slot_id, space_id, x, y, floor)
       values ($1, $2, $3, 'active', $4, $5, $6, $7, 0) returning id`,
      [TENANT, project, name, slot, space, x, y],
    )
    return { slot, device }
  }

  async function ackRollout(rolloutId: string, releaseSeq = 0) {
    const rows = (
      await admin.query<{ device_id: string; command_id: string }>(
        'select device_id, command_id from rollout_targets where rollout_id = $1 and command_id is not null',
        [rolloutId],
      )
    ).rows
    for (const row of rows) {
      const command = (
        await admin.query<{ params: { contentHash: string; releaseSeq?: number } }>(
          'select params from device_commands where id = $1',
          [row.command_id],
        )
      ).rows[0]
      await service.onCommandAck(TENANT, row.device_id, {
        commandId: row.command_id,
        phase: 'succeeded',
        error: null,
        result: {
          contentHash: command?.params.contentHash as string,
          releaseSeq: command?.params.releaseSeq ?? releaseSeq,
          via: 'full',
        },
      })
    }
  }

  async function ackLatest(deviceId: string, releaseSeq = 0, via = 'full') {
    const target = await targetOf(deviceId)
    const command = (
      await admin.query<{ params: { contentHash: string; releaseSeq?: number } }>(
        'select params from device_commands where id = $1',
        [target.command_id],
      )
    ).rows[0]
    await service.onCommandAck(TENANT, deviceId, {
      commandId: target.command_id,
      phase: 'succeeded',
      error: null,
      result: {
        contentHash: command?.params.contentHash as string,
        releaseSeq: command?.params.releaseSeq ?? releaseSeq,
        via,
      },
    })
  }

  it('P1：分批升级后挪已升级设备，只重下当前版本，旧下发不被翻回 running', async () => {
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    const g = await activeDeviceId()
    const zSlot = await one(
      `insert into device_slots (tenant_id, project_id, name, space_id, x, y, floor, heading, status)
       values ($1, $2, 'P1-Z', $3, 500, 500, 0, 0, 'active') returning id`,
      [TENANT, ids.project, ids.space],
    )
    await one(
      `insert into devices (tenant_id, project_id, name, lifecycle, slot_id, space_id, x, y, floor)
       values ($1, $2, 'P1-Z', 'active', $3, $4, 500, 500, 0) returning id`,
      [TENANT, ids.project, zSlot, ids.space],
    )
    const v2 = await service.create(actor, { projectId: ids.project, notes: 'P1 v2' })
    const r2 = await service.createRollout(actor, {
      releaseId: v2.id,
      targetKind: 'all',
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    await ackRollout(r2.id)
    const r2status = (
      await admin.query<{ status: string }>('select status from rollouts where id = $1', [r2.id])
    ).rows[0]?.status
    expect(r2status).toBe('completed')

    const v3 = await service.create(actor, { projectId: ids.project, notes: 'P1 v3' })
    const r3 = await service.createRollout(actor, {
      releaseId: v3.id,
      targetKind: 'device',
      targetDeviceId: g,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    await ackLatest(g, v3.seq)
    const beforeIds = new Set(
      (
        await admin.query<{ id: string }>('select id from device_commands where device_id = $1', [
          g,
        ])
      ).rows.map((r) => r.id),
    )
    await moveSlot(720, 720, 0)

    const fresh = (
      await admin.query<{ id: string; kind: string; params: { releaseId?: string } }>(
        'select id, kind, params from device_commands where device_id = $1',
        [g],
      )
    ).rows.filter((r) => !beforeIds.has(r.id))
    const freshUpdates = fresh.filter((r) => r.kind === 'updateContent')
    expect(freshUpdates.length).toBeGreaterThan(0)
    // v2 的旧 active 目标不能再被翻出来给已经升到 v3 的设备
    expect(freshUpdates.every((r) => r.params.releaseId === v3.id)).toBe(true)
    expect(freshUpdates.some((r) => r.params.releaseId === v2.id)).toBe(false)
    const [oldRollout, currentRollout] = (
      await admin.query<{ id: string; status: string }>(
        'select id, status from rollouts where id = any($1::uuid[])',
        [[r2.id, r3.id]],
      )
    ).rows
    expect(oldRollout?.id).toBe(r2.id)
    expect(oldRollout?.status).toBe('completed')
    expect(currentRollout?.status).toBe('running')
  })

  it('P2：新建、挪动未绑定设备位、删除设备位，已生效设备都收到重下', async () => {
    const g = await activeDeviceId()
    const first = await targetOf(g)
    const created = await fleet.createSlot(actor, {
      projectId: ids.project,
      name: 'P2 空位',
      spaceId: ids.space,
      position: { pixel: { x: 410, y: 410 }, floor: 0 },
    })
    const afterCreate = await targetOf(g)
    expect(afterCreate.command_id).not.toBe(first.command_id)
    expect(afterCreate.status).toBe('queued')
    await ackLatest(g, 0)

    const slotRow = (
      await admin.query<{ version: number }>('select version from device_slots where id = $1', [
        created.slot.id,
      ])
    ).rows[0]
    const afterCreateCmd = afterCreate.command_id
    await fleet.updateSlot(actor, {
      id: created.slot.id,
      expectedVersion: slotRow?.version as number,
      position: { pixel: { x: 430, y: 430 }, floor: 0 },
    })
    const afterMove = await targetOf(g)
    expect(afterMove.command_id).not.toBe(afterCreateCmd)
    expect(afterMove.status).toBe('queued')
    await ackLatest(g, 0)

    const afterMoveCmd = afterMove.command_id
    await fleet.deleteSlot(actor, created.slot.id)
    const afterDelete = await targetOf(g)
    expect(afterDelete.command_id).not.toBe(afterMoveCmd)
    expect(afterDelete.status).toBe('queued')
    await ackLatest(g)
    expect((await targetOf(g)).status).toBe('active')
  })

  it('P3：设备层缓存已热时新建设备位，首条下发就含本机层', async () => {
    const { project, space } = await seedProject('P3 缓存园区', 'P3')
    const release = await service.create(actor, { projectId: project, notes: 'P3 无设备位' })
    expect(release.status).toBe('ready')
    // 预热 3 秒缓存：此时的设备层还不含即将新建的设备位
    await service.refreshDeviceLayers(TENANT, project)
    const { slot, device } = await addSlotAndDevice(project, space, 'P3 屏', 260, 260)
    const rollout = await service.createRollout(actor, {
      releaseId: release.id,
      targetKind: 'device',
      targetDeviceId: device,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    const target = (
      await admin.query<{ command_id: string }>(
        'select command_id from rollout_targets where rollout_id = $1 and device_id = $2',
        [rollout.id, device],
      )
    ).rows[0]
    const cmd = (
      await admin.query<{ params: { contentHash: string } }>(
        'select params from device_commands where id = $1',
        [target?.command_id],
      )
    ).rows[0]
    expect(cmd?.params.contentHash).not.toBe(release.contentHash)
    const artifact = (
      await admin.query<{ storage_key: string }>(
        `select storage_key from release_artifacts
          where release_id = $1 and base_release_id = $1 and kind = 'delta'`,
        [release.id],
      )
    ).rows[0]
    const stored = await storage.get(artifact?.storage_key as string)
    const files = new Map(
      readZip(Buffer.from(stored?.body as Uint8Array)).map((e) => [e.path, e.data]),
    )
    expect(files.has(`devices/${slot}.json`)).toBe(true)
  })

  it('P4：全部设备下发 completed 后新设备开机对账，立即拿到指令并回 completed', async () => {
    const { project, space } = await seedProject('P4 新设备园区', 'P4')
    const a = await addSlotAndDevice(project, space, 'P4-A', 100, 100)
    const release = await service.create(actor, { projectId: project, notes: 'P4 全部设备' })
    const rollout = await service.createRollout(actor, {
      releaseId: release.id,
      targetKind: 'all',
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    await ackLatest(a.device, release.seq)
    const completed = (
      await admin.query<{ status: string }>('select status from rollouts where id = $1', [
        rollout.id,
      ])
    ).rows[0]?.status
    expect(completed).toBe('completed')

    const b = await addSlotAndDevice(project, space, 'P4-B', 300, 300)
    const desired = await service.desiredFor(TENANT, b.device, null, 'boot')
    expect(desired.state).toBe('update')
    expect(desired.commandId).toBeTruthy()
    expect(desired.params).toBeTruthy()
    const running = (
      await admin.query<{ status: string }>('select status from rollouts where id = $1', [
        rollout.id,
      ])
    ).rows[0]?.status
    expect(running).toBe('running')
    await ackLatest(b.device, release.seq)
    const done = (
      await admin.query<{ status: string }>('select status from rollouts where id = $1', [
        rollout.id,
      ])
    ).rows[0]?.status
    expect(done).toBe('completed')
  })
  it('B3-3 C：改草稿路网（不发布）后挪设备位，覆盖里的路线只反映挪位', async () => {
    // 在编路网 R0：A(0,300)-F(100,300)-B(2000,300)，设备位 S 与点位 P 各用一段短线挂到 F
    const n = (suffix: string) => `019a5d00-0000-7000-8000-00000000${suffix}`
    const networkId = n('c001')
    await admin.query(
      `insert into route_networks (id, tenant_id, project_id, space_id, walk_speed, accessible_speed, stairs_penalty, node_count, edge_count, version)
       values ($1,$2,$3,$4,1.1,0.8,3,5,4,1)`,
      [networkId, TENANT, ids.project, ids.space],
    )
    const nodes: Array<[string, number, number, string | null, string | null]> = [
      [n('c101'), 0, 300, null, null],
      [n('c102'), 100, 300, null, null],
      [n('c103'), 2000, 300, null, null],
      [n('c104'), 100, 200, null, ids.slot],
      [n('c105'), 100, 100, ids.poi, null],
    ]
    for (const [id, x, y, poiId, slotId] of nodes)
      await admin.query(
        `insert into route_nodes (id, tenant_id, network_id, x, y, poi_id, slot_id) values ($1,$2,$3,$4,$5,$6,$7)`,
        [id, TENANT, networkId, x, y, poiId, slotId],
      )
    const edges: Array<[string, string, string]> = [
      [n('c201'), n('c101'), n('c102')],
      [n('c202'), n('c102'), n('c103')],
      [n('c203'), n('c104'), n('c102')],
      [n('c204'), n('c105'), n('c102')],
    ]
    for (const [id, from, to] of edges)
      await admin.query(
        `insert into route_edges (id, tenant_id, network_id, from_node, to_node, kind, accessible, oneway, length_px, length_m)
         values ($1,$2,$3,$4,$5,'walkway',true,false,0,null)`,
        [id, TENANT, networkId, from, to],
      )

    const release = await service.create(actor, { projectId: ids.project, notes: 'B3-3 C' })
    expect(release.status).toBe('ready')
    const deviceId = await activeDeviceId()
    await service.createRollout(actor, {
      releaseId: release.id,
      targetKind: 'device',
      targetDeviceId: deviceId,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })

    // 只挪设备位：覆盖里的单点路线从新位置出发
    await moveSlot(600, 340, 0)
    const first = await servedLayerOf(release.id, ids.slot)
    const firstLayer = JSON.parse(Buffer.from(first).toString()) as {
      routes?: Array<{ path: number[] }>
      routeOrigin?: { x: number; y: number; anchorNodeId: string | null }
    }
    expect(firstLayer.routeOrigin).toMatchObject({ x: 600, y: 340 })
    expect(firstLayer.routes?.[0]?.path.slice(0, 2)).toEqual([600, 340])

    // 挪位后的期望哈希（覆盖目标）
    const moved = await service.desiredFor(TENANT, deviceId, release.contentHash as string)
    expect(moved.state).toBe('update')
    expect(moved.contentHash).not.toBe(release.contentHash)
    const movedHash = moved.contentHash as string

    // 改草稿路网（把 B 挪远），不发布，再刷新覆盖：期望哈希必须还是刚才那个
    // （草稿改动一点都不能进设备层的路线；进一点哈希就会变）
    await admin.query('update route_nodes set y = 900 where id = $1', [n('c103')])
    await service.refreshDeviceLayers(TENANT, ids.project)
    const afterDraft = await service.desiredFor(TENANT, deviceId, release.contentHash as string)
    expect(afterDraft.state).toBe('update')
    expect(afterDraft.contentHash).toBe(movedHash)

    // 覆盖里的设备层仍是新位置，路线起点也在新位置
    const second = await servedLayerOf(release.id, ids.slot)
    const secondLayer = JSON.parse(Buffer.from(second).toString()) as {
      hereX: number
      hereY: number
      routes?: Array<{ path: number[] }>
    }
    expect([secondLayer.hereX, secondLayer.hereY]).toEqual([600, 340])
    expect(secondLayer.routes?.[0]?.path.slice(0, 2)).toEqual([600, 340])
    expect(sha256Hex(Buffer.from(second))).toBe(sha256Hex(Buffer.from(first)))
  })
})

describe.skipIf(!hasTestDatabase())('H2 覆盖重建流式拼装（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: ReturnType<typeof createPool>
  let db: ReturnType<typeof createDatabase>
  let rec: RecordingStorage
  let fleet2: DeviceFleetService
  let service2: ReleaseService
  // 三组共用一个库：本组用独立租户与用户，避免和另外两组撞主键
  const TENANT = '019a5d00-0000-7000-8000-0000000000d3'
  const USER = '019a5d00-0000-7000-8000-0000000000d8'
  const key = privateKeyFromSeed(SEED)
  const actor = { tenantId: TENANT, userId: USER, scope: undefined }
  const p: Record<string, string> = {}

  beforeAll(async () => {
    database = sharedDatabase as TestDatabase
    admin = sharedAdmin as pg.Client
    await admin.query('insert into tenants (id, name, slug, features) values ($1, $2, $3, $4)', [
      TENANT,
      'd2s',
      'd2s',
      ['release'],
    ])
    await admin.query(
      `insert into users (id, display_name, email) values ($1, '发布员', 'd2s@example.test')`,
      [USER],
    )
    rec = new RecordingStorage()
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    p.project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '流式测试园区', 'ST', 'active', 'park', '{zh}') returning id`,
      [TENANT],
    )
    p.space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"园区"}') returning id`,
      [TENANT, p.project],
    )
    p.poi = await one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh":"大门"}', 100, 100, 'active') returning id`,
      [TENANT, p.project, p.space],
    )
    // 大底图归档（~5MB 测试字节）：让版本整包里有一个明显的大文件条目
    const tiles = Buffer.alloc(5 * 1024 * 1024, 7)
    const sha = sha256Hex(tiles)
    const keyPath = `t/${TENANT}/sha256/${sha.slice(0, 2)}/${sha}`
    await rec.put(keyPath, tiles, { contentType: 'application/vnd.pmtiles' })
    const asset = await one(
      `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size) values ($1, $2, $3, 'application/vnd.pmtiles', $4) returning id`,
      [TENANT, sha, keyPath, tiles.length],
    )
    const bm = await one(
      `insert into basemap_versions (tenant_id, project_id, space_id, seq, source_asset_id, archive_asset_id, width, height, max_level, zoom_offset, status)
       values ($1, $2, $3, 1, $4, $4, 2000, 1000, 3, 10, 'ready') returning id`,
      [TENANT, p.project, p.space, asset],
    )
    await admin.query('update spaces set basemap_version_id = $1 where id = $2', [bm, p.space])
    p.slot = await one(
      `insert into device_slots (tenant_id, project_id, name, space_id, x, y, floor, heading, status)
       values ($1, $2, '流式屏', $3, 100, 200, 0, 90, 'active') returning id`,
      [TENANT, p.project, p.space],
    )
    p.device = await one(
      `insert into devices (tenant_id, project_id, name, lifecycle, slot_id, space_id, x, y, floor)
       values ($1, $2, '流式屏', 'active', $3, $4, 100, 200, 0) returning id`,
      [TENANT, p.project, p.slot, p.space],
    )
    pool = createPool({ url: database.appUrl })
    db = createDatabase(pool)
    fleet2 = new DeviceFleetService({
      db,
      signer: DeviceTokenSigner.ephemeral('d2s'),
      onDeviceLayersChanged: (info) => service2.refreshDeviceLayers(info.tenantId, info.projectId),
    })
    service2 = new ReleaseService({
      db,
      storage: rec,
      fleet: fleet2,
      downloads: new DownloadSigner('test-secret', 'http://placeholder'),
      signingKey: key,
      enqueueBuild: (job) => service2.build(job.tenantId, job.releaseId),
    })
  }, 30_000)

  afterAll(async () => {
    await pool?.end()
  })

  it('改位重建：基线整包只分段读（≤2MB）、合并整包流式写，不整包进内存', async () => {
    const release = await service2.create(actor, {
      projectId: p.project as string,
      notes: '流式版',
    })
    expect(release.status).toBe('ready')
    const rollout = await service2.createRollout(actor, {
      releaseId: release.id,
      targetKind: 'device',
      targetDeviceId: p.device as string,
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })
    const t = (
      await admin.query<{ command_id: string }>(
        'select command_id from rollout_targets where rollout_id = $1 and device_id = $2',
        [rollout.id, p.device],
      )
    ).rows[0]
    await service2.onCommandAck(TENANT, p.device as string, {
      commandId: t?.command_id as string,
      phase: 'succeeded',
      error: null,
      result: { contentHash: release.contentHash as string, releaseSeq: release.seq, via: 'full' },
    })
    const baseFullKey = (
      await admin.query<{ storage_key: string }>(
        `select storage_key from release_artifacts where release_id = $1 and kind = 'full'`,
        [release.id],
      )
    ).rows[0]?.storage_key as string
    expect(baseFullKey).toBeTruthy()

    rec.reset()
    const slotRow = (
      await admin.query<{ version: number }>('select version from device_slots where id = $1', [
        p.slot,
      ])
    ).rows[0]
    await fleet2.updateSlot(actor, {
      id: p.slot as string,
      expectedVersion: slotRow?.version as number,
      position: { pixel: { x: 700, y: 400 }, floor: 0 },
      heading: 90,
    })

    // 基线整包没有被整包 get 过；对它的读全是分段 getRange 且每段 ≤ 2MB
    expect(rec.calls.filter((c) => c.op === 'get' && c.key === baseFullKey)).toEqual([])
    const ranges = rec.calls.filter((c) => c.op === 'getRange' && c.key === baseFullKey)
    expect(ranges.length).toBeGreaterThan(1)
    expect(Math.max(...ranges.map((c) => c.length ?? 0))).toBeLessThanOrEqual(2 * 1024 * 1024)
    // 合并整包走流式写，且至少分了 2 块（大底图条目被切段）
    const streams = rec.calls.filter(
      (c) => c.op === 'putStream' && c.key.includes('layer-overlay-full-'),
    )
    expect(streams.length).toBe(1)
    expect(streams[0]?.chunks ?? 0).toBeGreaterThan(1)
    // 结果正确性：对账给出 update；覆盖整包对象哈希与侧车一致，清单哈希 == 期望哈希
    const res = await service2.desiredFor(TENANT, p.device as string, release.contentHash as string)
    expect(res.state).toBe('update')
    const gen = (res.contentHash as string).slice(0, 16)
    const metaStored = await rec.get(
      `t/${TENANT}/releases/${release.id}/layer-overlay-full-${gen}.json`,
    )
    expect(metaStored).toBeTruthy()
    const meta = JSON.parse(Buffer.from(metaStored?.body as Uint8Array).toString()) as {
      key: string
      sha256: string
      targetContentHash: string
    }
    expect(meta.targetContentHash).toBe(res.contentHash)
    const body = await rec.get(meta.key)
    expect(body).toBeTruthy()
    expect(sha256Hex(Buffer.from(body?.body as Uint8Array))).toBe(meta.sha256)
    const files = new Map(
      readZip(Buffer.from(body?.body as Uint8Array)).map((e) => [e.path, e.data]),
    )
    const manifest = JSON.parse(
      Buffer.from(files.get('manifest.json') as Uint8Array).toString(),
    ) as { contentHash: string }
    expect(manifest.contentHash).toBe(res.contentHash)
    const layer = JSON.parse(
      Buffer.from(files.get(`devices/${p.slot}.json`) as Uint8Array).toString(),
    ) as { hereX: number; hereY: number }
    expect(layer.hereX).toBe(700)
    expect(layer.hereY).toBe(400)
  })
})

/**
 * 第七件 Hark 修复（fix/v07-hark）：R1 设备层缓存命中、R2 空间编辑器批量定位走统一入口、
 * N-a 对账只认每台最新目标、N-b/N-d 并发不多派孤儿指令、N-c 退役设备位只刷新一次、
 * 下发详情带 retryCount。独立库、独立项目，存储用计数替身数「整包收集」次数。
 */
describe.skipIf(!hasTestDatabase())('第七件 Hark 修复（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let db: ReturnType<typeof createDatabase>
  let fleet: DeviceFleetService
  let service: ReleaseService
  let layerHookCalls = 0
  // 三组共用一个库：本组用独立租户与用户，避免和另外两组撞主键
  const TENANT = '019a5d00-0000-7000-8000-0000000000d4'
  const USER = '019a5d00-0000-7000-8000-0000000000d7'
  const storage = new RecordingStorage()
  const key = privateKeyFromSeed(SEED)
  const actor = { tenantId: TENANT, userId: USER, scope: undefined }
  const tileKeys = new Set<string>()

  const one = async (text: string, params: unknown[]) =>
    (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string

  /** 整包收集读了几次底图（collectPackage 每次都把项目媒体整读一遍，底图是其中一件） */
  const collections = () =>
    storage.calls.filter((c) => c.op === 'get' && tileKeys.has(c.key)).length

  async function seedProject(code: string) {
    const project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, $2, $3, 'active', 'park', '{zh}') returning id`,
      [TENANT, `${code} 园区`, code],
    )
    const space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"园区"}') returning id`,
      [TENANT, project],
    )
    await one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh":"大门"}', 100, 100, 'active') returning id`,
      [TENANT, project, space],
    )
    // 64KB 底图：够当「整包里的大件」被数，又不拖慢测试
    const tiles = Buffer.alloc(64 * 1024, code.charCodeAt(0))
    tiles.write(code)
    const sha = sha256Hex(tiles)
    const keyPath = `t/${TENANT}/sha256/${sha.slice(0, 2)}/${sha}`
    tileKeys.add(keyPath)
    await storage.put(keyPath, tiles, { contentType: 'application/vnd.pmtiles' })
    const asset = await one(
      `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size) values ($1, $2, $3, 'application/vnd.pmtiles', $4) returning id`,
      [TENANT, sha, keyPath, tiles.length],
    )
    const bm = await one(
      `insert into basemap_versions (tenant_id, project_id, space_id, seq, source_asset_id, archive_asset_id, width, height, max_level, zoom_offset, status)
       values ($1, $2, $3, 1, $4, $4, 2000, 1000, 3, 10, 'ready') returning id`,
      [TENANT, project, space, asset],
    )
    await admin.query('update spaces set basemap_version_id = $1 where id = $2', [bm, space])
    return { project, space }
  }

  async function addDevice(project: string, space: string, name: string, x: number, y: number) {
    const slot = await one(
      `insert into device_slots (tenant_id, project_id, name, space_id, x, y, floor, heading, status)
       values ($1, $2, $3, $4, $5, $6, 0, 0, 'active') returning id`,
      [TENANT, project, name, space, x, y],
    )
    const device = await one(
      `insert into devices (tenant_id, project_id, name, lifecycle, slot_id, space_id, x, y, floor)
       values ($1, $2, $3, 'active', $4, $5, $6, $7, 0) returning id`,
      [TENANT, project, name, slot, space, x, y],
    )
    return { slot, device }
  }

  const rollout = (releaseId: string, deviceId?: string) =>
    service.createRollout(actor, {
      releaseId,
      targetKind: deviceId ? 'device' : 'all',
      ...(deviceId ? { targetDeviceId: deviceId } : {}),
      strategy: 'immediate',
      failureThreshold: 20,
      switchWhen: 'idle',
    })

  async function latestTarget(deviceId: string) {
    return (
      await admin.query<{ id: string; status: string; command_id: string; rollout_id: string }>(
        `select t.id, t.status, t.command_id, t.rollout_id from rollout_targets t
           join rollouts r on r.id = t.rollout_id
          where t.device_id = $1 and t.status not in ('cancelled', 'superseded')
          order by r.created_at desc limit 1`,
        [deviceId],
      )
    ).rows[0] as { id: string; status: string; command_id: string; rollout_id: string }
  }

  async function commandParams(id: string) {
    return (
      await admin.query<{ params: { contentHash: string; releaseId: string } }>(
        'select params from device_commands where id = $1',
        [id],
      )
    ).rows[0]?.params as { contentHash: string; releaseId: string }
  }

  /** 终端装完回成功（报指令参数里的哈希） */
  async function ack(deviceId: string) {
    const target = await latestTarget(deviceId)
    const params = await commandParams(target.command_id)
    await service.onCommandAck(TENANT, deviceId, {
      commandId: target.command_id,
      phase: 'succeeded',
      error: null,
      result: { contentHash: params.contentHash, via: 'full' },
    })
    // 指令本身的终态由 fleet 的上行回执处理落库（真栈里同一条回执）；这里补上同样的结果
    await admin.query(
      `update device_commands set status = 'succeeded', completed_at = now() where id = $1`,
      [target.command_id],
    )
    expect((await latestTarget(deviceId)).status).toBe('active')
    return params.contentHash
  }

  async function updateCommands(deviceId: string) {
    return (
      await admin.query<{
        id: string
        status: string
        params: { contentHash: string; releaseId: string }
      }>(
        `select id, status, params from device_commands
          where device_id = $1 and kind = 'updateContent' order by created_at`,
        [deviceId],
      )
    ).rows
  }

  /** 某版本当前覆盖里某设备位的设备层（没有覆盖或覆盖里没有这层返回 null） */
  async function overlayLayer(releaseId: string, slotId: string) {
    const artifact = (
      await admin.query<{ storage_key: string }>(
        `select storage_key from release_artifacts
          where release_id = $1 and base_release_id = $1 and kind = 'delta'`,
        [releaseId],
      )
    ).rows[0]
    if (!artifact) return null
    const stored = await storage.get(artifact.storage_key)
    const entry = readZip(Buffer.from(stored?.body as Uint8Array)).find(
      (e) => e.path === `devices/${slotId}.json`,
    )
    return entry
      ? (JSON.parse(Buffer.from(entry.data).toString()) as { hereX: number; hereY: number })
      : null
  }

  async function slotVersion(slotId: string) {
    return (
      await admin.query<{ version: number }>('select version from device_slots where id = $1', [
        slotId,
      ])
    ).rows[0]?.version as number
  }

  /** 让 X 的本机层进覆盖：发布后挪 X，再单台下发并收敛 */
  async function convergedInOverlay(code: string) {
    const { project, space } = await seedProject(code)
    const x = await addDevice(project, space, `${code}-X`, 640, 700)
    const release = await service.create(actor, { projectId: project, notes: `${code} 基线` })
    expect(release.status).toBe('ready')
    await fleet.updateSlot(actor, {
      id: x.slot,
      expectedVersion: await slotVersion(x.slot),
      position: { pixel: { x: 650, y: 700 }, floor: 0 },
    })
    await rollout(release.id, x.device)
    const hash = await ack(x.device)
    expect(hash).not.toBe(release.contentHash)
    expect((await overlayLayer(release.id, x.slot))?.hereX).toBe(650)
    return { project, space, x, release }
  }

  beforeAll(async () => {
    database = sharedDatabase as TestDatabase
    admin = sharedAdmin as pg.Client
    await admin.query('insert into tenants (id, name, slug, features) values ($1, $2, $3, $4)', [
      TENANT,
      'v7h',
      'v7h',
      ['release'],
    ])
    await admin.query(
      `insert into users (id, display_name, email) values ($1, '发布员', 'v7h@example.test')`,
      [USER],
    )
    pool = createPool({ url: database.appUrl })
    db = createDatabase(pool)
    fleet = new DeviceFleetService({ db, signer: DeviceTokenSigner.ephemeral('v7h') })
    // 与 server.ts 同款后挂钩子，外加计数（N-c）
    fleet.setDeviceLayersChangedHook(async (info) => {
      layerHookCalls += 1
      await service.refreshDeviceLayers(info.tenantId, info.projectId)
    })
    service = new ReleaseService({
      db,
      storage,
      fleet,
      downloads: new DownloadSigner('test-secret', 'http://placeholder'),
      signingKey: key,
      enqueueBuild: (job) => service.build(job.tenantId, job.releaseId),
    })
  }, 30_000)

  afterAll(async () => {
    await pool?.end()
  })

  it('R1：全部设备下发 8 台只整包收集 1 次；同一台连续 desiredFor ×5 收集 0 次', async () => {
    const { project, space } = await seedProject('RA')
    const devs: string[] = []
    for (let i = 0; i < 8; i++)
      devs.push((await addDevice(project, space, `RA-${i}`, 200 + i * 50, 300)).device)
    const release = await service.create(actor, { projectId: project, notes: 'R1 8 台' })
    expect(release.status).toBe('ready')
    storage.reset()
    const r = await rollout(release.id)
    const dispatched = (
      await admin.query<{ n: number }>(
        'select count(*)::int as n from rollout_targets where rollout_id = $1 and command_id is not null',
        [r.id],
      )
    ).rows[0]?.n
    expect(dispatched).toBe(8)
    expect(collections()).toBe(1)
    storage.reset()
    for (let i = 0; i < 5; i++)
      await service.desiredFor(TENANT, devs[1] as string, null, 'reconnect')
    expect(collections()).toBe(0)
  })

  it('R1/P3：缓存热时新建设备位并下发，首条指令含本机层；之后再对账不再现算', async () => {
    const { project, space } = await seedProject('RB')
    const release = await service.create(actor, { projectId: project, notes: 'R1 P3' })
    await service.refreshDeviceLayers(TENANT, project) // 预热：缓存里还没有即将新建的位
    const { slot, device } = await addDevice(project, space, 'RB-N', 260, 260)
    await rollout(release.id, device)
    const params = await commandParams((await latestTarget(device)).command_id)
    expect(params.contentHash).not.toBe(release.contentHash)
    expect((await overlayLayer(release.id, slot))?.hereX).toBe(260)
    storage.reset()
    for (let i = 0; i < 3; i++) await service.desiredFor(TENANT, device, null, 'reconnect')
    expect(collections()).toBe(0)
  })

  it('R2-a：空间编辑器批量定位拖未绑定设备位，已收敛设备收到含新层的指令', async () => {
    const { project, space, x, release } = await convergedInOverlay('PA')
    const created = await fleet.createSlot(actor, {
      projectId: project,
      name: 'PA 空位',
      spaceId: space,
      position: { pixel: { x: 300, y: 300 }, floor: 0 },
    })
    await ack(x.device) // 新建空位那次的重下先收敛
    const before = await latestTarget(x.device)
    layerHookCalls = 0
    await fleet.placeSlots(actor, [
      {
        id: created.slot.id,
        expectedVersion: await slotVersion(created.slot.id),
        spaceId: space,
        pixel: { x: 333, y: 344 },
        floor: 0,
      },
    ])
    expect(layerHookCalls).toBe(1)
    const after = await latestTarget(x.device)
    expect(after.command_id).not.toBe(before.command_id)
    expect(after.status).toBe('queued')
    const desired = await service.desiredFor(TENANT, x.device, null, 'reconnect')
    expect((await commandParams(after.command_id)).contentHash).toBe(desired.contentHash)
    expect((await overlayLayer(release.id, created.slot.id))?.hereX).toBe(333)
  })

  it('R2-b：缓存热时批量定位拖设备自己的位，首条新指令就是新坐标；整批多个位只刷新一次', async () => {
    const { space, x, release } = await convergedInOverlay('PB')
    // 预热缓存（后台读一次这台的内容）
    await service.contentStatus(TENANT, x.device, null)
    const extra = await fleet.createSlot(actor, {
      projectId: (
        await admin.query<{ project_id: string }>('select project_id from devices where id = $1', [
          x.device,
        ])
      ).rows[0]?.project_id as string,
      name: 'PB 空位',
      spaceId: space,
      position: { pixel: { x: 100, y: 120 }, floor: 0 },
    })
    await ack(x.device)
    await service.contentStatus(TENANT, x.device, null)
    const known = new Set((await updateCommands(x.device)).map((c) => c.id))
    layerHookCalls = 0
    await fleet.placeSlots(actor, [
      {
        id: x.slot,
        expectedVersion: await slotVersion(x.slot),
        spaceId: space,
        pixel: { x: 680, y: 660 },
        floor: 0,
      },
      {
        id: extra.slot.id,
        expectedVersion: await slotVersion(extra.slot.id),
        spaceId: space,
        pixel: { x: 110, y: 130 },
        floor: 0,
      },
    ])
    expect(layerHookCalls).toBe(1)
    const fresh = (await updateCommands(x.device)).filter((c) => !known.has(c.id))
    expect(fresh).toHaveLength(1)
    expect(fresh[0]?.status).toBe('queued')
    const layer = await overlayLayer(release.id, x.slot)
    expect(layer?.hereX).toBe(680)
    expect(layer?.hereY).toBe(660)
    const desired = await service.desiredFor(TENANT, x.device, null, 'reconnect')
    expect(fresh[0]?.params.contentHash).toBe(desired.contentHash)
    // 被挪的那台还会收到一条 refreshContent，让它尽快来对账
    const refresh = (
      await admin.query<{ n: number }>(
        `select count(*)::int as n from device_commands where device_id = $1 and kind = 'refreshContent'`,
        [x.device],
      )
    ).rows[0]?.n
    expect(refresh).toBeGreaterThan(0)
  })

  it('N-a：设备最新目标 failed 时挪位，不退回旧下发单重下旧版本', async () => {
    const { space, x: w, release: v2 } = await convergedInOverlay('NA')
    const r2 = (await latestTarget(w.device)).rollout_id
    // 心跳自报装着 v2（真栈 p1f 同形）：v2 仍算「在用」，覆盖照常重建
    const v2Hash = await commandParams((await latestTarget(w.device)).command_id)
    await admin.query('update devices set content_version = $1 where id = $2', [
      `v${v2.seq} ${v2Hash.contentHash}`,
      w.device,
    ])
    const v3 = await service.create(actor, {
      projectId: (
        await admin.query<{ project_id: string }>('select project_id from devices where id = $1', [
          w.device,
        ])
      ).rows[0]?.project_id as string,
      notes: 'N-a v3',
    })
    await rollout(v3.id, w.device)
    const t3 = await latestTarget(w.device)
    // v3 失败链走满：直接落成 failed（与 #resendOrFail 第 6 次失败同形）
    await admin.query(
      `update rollout_targets set status = 'failed', error_code = 'DOWNLOAD_FAILED', finished_at = now() where id = $1`,
      [t3.id],
    )
    await admin.query(`update device_commands set status = 'failed' where id = $1`, [t3.command_id])
    await admin.query(`update rollouts set status = 'completed' where id = $1`, [t3.rollout_id])
    const known = new Set((await updateCommands(w.device)).map((c) => c.id))
    await fleet.updateSlot(actor, {
      id: w.slot,
      expectedVersion: await slotVersion(w.slot),
      position: { pixel: { x: 700, y: 720 }, floor: 0 },
    })
    void space
    const fresh = (await updateCommands(w.device)).filter((c) => !known.has(c.id))
    expect(fresh.some((c) => c.params.releaseId === v2.id)).toBe(false)
    const r2status = (
      await admin.query<{ status: string }>('select status from rollouts where id = $1', [r2])
    ).rows[0]?.status
    expect(r2status).toBe('completed')
    expect((await latestTarget(w.device)).status).toBe('failed')
  })

  it('N-b/N-d：改位刷新、锁外对账、tick 与终端对账并发，每台只留一条在途 updateContent', async () => {
    const { project, space } = await seedProject('ND')
    const a = await addDevice(project, space, 'ND-A', 200, 200)
    const b = await addDevice(project, space, 'ND-B', 400, 200)
    const release = await service.create(actor, { projectId: project, notes: 'N-d' })
    await rollout(release.id)
    await ack(a.device)
    await ack(b.device)
    for (let round = 0; round < 3; round++) {
      await Promise.all([
        fleet.updateSlot(actor, {
          id: a.slot,
          expectedVersion: await slotVersion(a.slot),
          position: { pixel: { x: 210 + round * 10, y: 200 }, floor: 0 },
        }),
        service.refreshDeviceLayers(TENANT, project),
        service.tick([TENANT]),
        service.desiredFor(TENANT, a.device, 'stale-hash-000000', 'reconnect'),
        service.desiredFor(TENANT, b.device, 'stale-hash-000000', 'reconnect'),
        service.tick([TENANT]),
      ])
      await new Promise((resolve) => setTimeout(resolve, 50)) // 锁外对账（setTimeout 0）跑完
      await service.tick([TENANT])
      for (const d of [a.device, b.device]) {
        const open = (await updateCommands(d)).filter((c) =>
          ['queued', 'delivered', 'acknowledged'].includes(c.status),
        )
        expect(
          open.length,
          `第 ${round + 1} 轮 ${d === a.device ? 'A' : 'B'} 在途指令数`,
        ).toBeLessThanOrEqual(1)
        const target = await latestTarget(d)
        if (open.length === 1) expect(target.command_id).toBe(open[0]?.id)
      }
    }
  })

  it('N-d：新设备开机对账与 tick 并发加入已完成的全部设备下发，只派一条指令', async () => {
    const { project, space } = await seedProject('NE')
    const a = await addDevice(project, space, 'NE-A', 100, 100)
    const release = await service.create(actor, { projectId: project, notes: 'N-d 开机' })
    const r = await rollout(release.id)
    await ack(a.device)
    expect(
      (await admin.query<{ status: string }>('select status from rollouts where id = $1', [r.id]))
        .rows[0]?.status,
    ).toBe('completed')
    const b = await addDevice(project, space, 'NE-B', 300, 300)
    const [desired] = await Promise.all([
      service.desiredFor(TENANT, b.device, null, 'boot'),
      service.tick([TENANT]),
      service.tick([TENANT]),
      service.desiredFor(TENANT, b.device, null, 'boot'),
    ])
    await service.tick([TENANT])
    const cmds = await updateCommands(b.device)
    expect(cmds).toHaveLength(1)
    expect(['update', 'waiting']).toContain(desired.state)
    expect((await latestTarget(b.device)).command_id).toBe(cmds[0]?.id)
  })

  it('N-c：退役装着在役设备的设备位，设备层只刷新一次', async () => {
    const { project, space } = await seedProject('NC')
    const a = await addDevice(project, space, 'NC-A', 100, 100)
    layerHookCalls = 0
    await fleet.retireSlot(actor, a.slot)
    expect(layerHookCalls).toBe(1)
    const row = (
      await admin.query<{ lifecycle: string }>('select lifecycle from devices where id = $1', [
        a.device,
      ])
    ).rows[0]
    expect(row?.lifecycle).toBe('retired')
    // 单独退役设备（不经设备位）仍照常刷新
    const b = await addDevice(project, space, 'NC-B', 200, 200)
    layerHookCalls = 0
    await fleet.retireDevice(actor, b.device)
    expect(layerHookCalls).toBe(1)
  })

  it('老版本升到覆盖版本：两版哈希不同，没有可用差分，走真实整包下载并校验通过', async () => {
    const { project, space } = await seedProject('UP')
    const x = await addDevice(project, space, 'UP-X', 500, 500)
    const v1 = await service.create(actor, { projectId: project, notes: '升级 v1' })
    await rollout(v1.id, x.device)
    const h1 = await ack(x.device)
    expect(h1).toBe(v1.contentHash)
    // v2 内容真的变了（多一个点位），发布后再挪 X：v2 带覆盖，期望是覆盖目标哈希
    await one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh":"测试文本：新点位"}', 900, 400, 'active') returning id`,
      [TENANT, project, space],
    )
    const v2 = await service.create(actor, { projectId: project, notes: '升级 v2' })
    expect(v2.contentHash).not.toBe(v1.contentHash)
    await fleet.updateSlot(actor, {
      id: x.slot,
      expectedVersion: await slotVersion(x.slot),
      position: { pixel: { x: 520, y: 540 }, floor: 0 },
    })
    await rollout(v2.id, x.device)
    const target = await latestTarget(x.device)
    const params = (
      await admin.query<{
        params: {
          contentHash: string
          full: { url: string; size: number; sha256: string }
          deltas: { baseContentHash: string }[]
        }
      }>('select params from device_commands where id = $1', [target.command_id])
    ).rows[0]?.params
    expect(params?.contentHash).not.toBe(h1)
    expect(params?.contentHash).not.toBe(v2.contentHash)
    // 终端在 v1 上：没有以 v1 为基线的差分，只能整包
    expect(params?.deltas.some((d) => d.baseContentHash === h1)).toBe(false)
    const app = Fastify()
    registerArtifactDownloads(app, {
      db,
      storage,
      signer: new DownloadSigner('test-secret', 'http://placeholder'),
    })
    try {
      const u = new URL(params?.full.url as string)
      const res = await app.inject({ url: `${u.pathname}${u.search}` })
      expect(res.statusCode).toBe(200)
      const body = res.rawPayload
      expect(body.length).toBe(params?.full.size)
      expect(sha256Hex(body)).toBe(params?.full.sha256)
      const files = new Map(readZip(body).map((e) => [e.path, e.data]))
      const manifest = JSON.parse(
        Buffer.from(files.get('manifest.json') as Uint8Array).toString(),
      ) as {
        contentHash: string
      }
      expect(manifest.contentHash).toBe(params?.contentHash)
      const layer = JSON.parse(
        Buffer.from(files.get(`devices/${x.slot}.json`) as Uint8Array).toString(),
      ) as { hereX: number; hereY: number }
      expect([layer.hereX, layer.hereY]).toEqual([520, 540])
    } finally {
      await app.close()
    }
    await ack(x.device)
  })

  it('retryCount：下发详情的目标带失败链重发次数', async () => {
    const { project, space } = await seedProject('RC')
    const a = await addDevice(project, space, 'RC-A', 100, 100)
    const release = await service.create(actor, { projectId: project, notes: 'retryCount' })
    const r = await rollout(release.id, a.device)
    const first = await service.getRollout(actor, r.id)
    expect(first.targets[0]?.retryCount).toBe(0)
    const target = await latestTarget(a.device)
    await service.onCommandAck(TENANT, a.device, {
      commandId: target.command_id,
      phase: 'failed',
      error: { code: 'DOWNLOAD_FAILED', message: '测试文本：下载中断' },
      result: null,
    })
    const detail = await service.getRollout(actor, r.id)
    expect(detail.targets[0]?.retryCount).toBe(1)
    expect(detail.targets[0]?.status).toBe('pending')
  })
})
