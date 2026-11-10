import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { privateKeyFromSeed, readZip, sha256Hex } from '@zhijing/pack'
import { MemoryObjectStorage } from '@zhijing/storage'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DeviceFleetService } from '../src/modules/device/fleet.pg.js'
import { DeviceTokenSigner } from '../src/modules/device/tokens.js'
import { DownloadSigner } from '../src/modules/release/downloads.js'
import { ReleaseService } from '../src/modules/release/service.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000d2'
const USER = '019a5d00-0000-7000-8000-0000000000d9'
// 公开的测试种子（与内容包测试向量同一规则：0x01…0x20），只用于本测试
const SEED = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1))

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
  const state = { releaseId: '', releaseHash: '', overlay1Hash: '', overlay2Hash: '' }

  type UpdateParams = {
    contentHash: string
    full: { url: string; size: number; sha256: string }
    deltas: Array<{ url: string; size: number; sha256: string; baseContentHash: string }>
  }

  /** 按服务端真实供包口径取一个下载 URL 指向的对象（变体 v=full 走侧车清单指的合并整包键） */
  async function servedObject(url: string): Promise<Buffer> {
    const u = new URL(url)
    const artifactId = u.pathname.split('/').pop() as string
    let storageKey: string
    if (u.searchParams.get('v') === 'full') {
      const metaStored = await storage.get(
        `t/${TENANT}/releases/${state.releaseId}/layer-overlay-full.json`,
      )
      expect(metaStored, '合并整包侧车应存在').toBeTruthy()
      const meta = JSON.parse(Buffer.from(metaStored?.body as Uint8Array).toString()) as {
        size: number
        sha256: string
      }
      storageKey = `t/${TENANT}/releases/${state.releaseId}/layer-overlay-full.zip`
      const obj = await storage.get(storageKey)
      expect(obj).toBeTruthy()
      const body = Buffer.from(obj?.body as Uint8Array)
      expect(body.length).toBe(meta.size)
      expect(sha256Hex(body)).toBe(meta.sha256)
      return body
    }
    const row = (
      await admin.query<{ storage_key: string }>(
        'select storage_key from release_artifacts where id = $1',
        [artifactId],
      )
    ).rows[0]
    expect(row, '产物行应存在').toBeTruthy()
    storageKey = row?.storage_key as string
    const obj = await storage.get(storageKey)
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
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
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
      // 与 server.ts 同款接线：改位 → 发布服务重生成设备层覆盖
      onSlotPositionChanged: (info) => service.refreshDeviceLayers(info.tenantId, info.projectId),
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
    await admin?.end()
    await database?.drop()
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
})
