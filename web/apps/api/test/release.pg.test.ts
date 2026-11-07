import type { AddressInfo } from 'node:net'
import { packageManifestSchema } from '@zhijing/contract'
import {
  createDatabase,
  createPool,
  deviceCommands,
  eq,
  rolloutTargets,
  withTenant,
} from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import {
  contentHash,
  keyIdOf,
  privateKeyFromSeed,
  publicKeyBytes,
  readZip,
  sha256Hex,
  verifyManifest,
} from '@zhijing/pack'
import { createZhijingClient, toUserFacingError, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { DeviceFleetService } from '../src/modules/device/fleet.pg.js'
import { DeviceTokenSigner } from '../src/modules/device/tokens.js'
import { DownloadSigner } from '../src/modules/release/downloads.js'
import { ReleaseService } from '../src/modules/release/service.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000f1'
const OTHER = '019a5d00-0000-7000-8000-0000000000f2'
// 公开的测试种子（与内容包测试向量同一规则：0x01…0x20），只用于本测试
const SEED = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1))

/**
 * 发布与下发（M3 I1）：发布前检查阻断 → 生成签名快照（同数据同哈希）→ 下发到两台设备 → 签名链接 Range 下载 →
 * 回执推进 → 改点位再发布走差分 → 分批失败自动暂停 → 一键回滚 → 越租户读不到。
 * 设备、底图都是构造的测试数据（不是真实场所）；终端回执直接调服务模拟（网关链路由 device-sim 端到端覆盖）。
 */
describe.skipIf(!hasTestDatabase())('发布与下发（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let otherApp: FastifyInstance
  let client: ZhijingClient
  let other: ZhijingClient
  let service: ReleaseService
  let db: ReturnType<typeof createDatabase>
  let baseUrl = ''
  const storage = new MemoryObjectStorage()
  const key = privateKeyFromSeed(SEED)
  const ids = {} as Record<'project' | 'space' | 'poiA' | 'poiB' | 'dev1' | 'dev2', string>

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    for (const [id, slug] of [
      [TENANT, 'f1'],
      [OTHER, 'f2'],
    ])
      await admin.query('insert into tenants (id, name, slug, features) values ($1, $2, $3, $4)', [
        id,
        slug,
        slug,
        ['release'],
      ])
    const one = async (text: string, params: unknown[]) =>
      (await admin.query<{ id: string }>(text, params)).rows[0]?.id as string
    ids.project = await one(
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '测试园区', 'PUB', 'active', 'park', '{zh,en}') returning id`,
      [TENANT],
    )
    ids.space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"园区"}') returning id`,
      [TENANT, ids.project],
    )
    ids.poiA = await one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh":"一号馆","en":"Hall 1"}', 100, 200, 'active') returning id`,
      [TENANT, ids.project, ids.space],
    )
    ids.poiB = await one(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh":"二号馆"}', 5000, 5000, 'active') returning id`,
      [TENANT, ids.project, ids.space],
    )
    ids.dev1 = await one(
      `insert into devices (tenant_id, project_id, name) values ($1, $2, '测试终端 01') returning id`,
      [TENANT, ids.project],
    )
    ids.dev2 = await one(
      `insert into devices (tenant_id, project_id, name) values ($1, $2, '测试终端 02') returning id`,
      [TENANT, ids.project],
    )

    pool = createPool({ url: database.appUrl })
    db = createDatabase(pool)
    const fleet = new DeviceFleetService({ db, signer: DeviceTokenSigner.ephemeral('t1') })
    const downloads = new DownloadSigner('test-secret', 'http://placeholder')
    service = new ReleaseService({
      db,
      storage,
      fleet,
      downloads,
      signingKey: key,
      enqueueBuild: (job) => service.build(job.tenantId, job.releaseId),
    })
    const make = async (tenantId: string) => {
      const instance = await buildApp({
        logger: false,
        deviceFleet: fleet,
        releases: service,
        artifactDownloads: { db, storage, signer: downloads },
        storage,
        resolvePrincipal: () => createPrincipal({ userId: null as never, tenantId }),
      })
      await instance.listen({ host: '127.0.0.1', port: 0 })
      const url = `http://127.0.0.1:${(instance.server.address() as AddressInfo).port}`
      return { instance, url, client: createZhijingClient({ baseUrl: url }) }
    }
    const a = await make(TENANT)
    app = a.instance
    client = a.client
    baseUrl = a.url
    ;({ instance: otherApp, client: other } = await make(OTHER))
  })

  afterAll(async () => {
    await app?.close()
    await otherApp?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  const ackAll = async (rolloutId: string, phase: 'succeeded' | 'failed', only?: string) => {
    const targets = await withTenant(db, TENANT, (tx) =>
      tx.select().from(rolloutTargets).where(eq(rolloutTargets.rolloutId, rolloutId)),
    )
    for (const t of targets) {
      if (!t.commandId || (only && t.deviceId !== only)) continue
      await service.onCommandAck(TENANT, t.deviceId, {
        commandId: t.commandId,
        phase: 'progress',
        error: null,
        result: { stage: 'downloading', via: 'full', bytes: 50, total: 100 },
      })
      await service.onCommandAck(TENANT, t.deviceId, {
        commandId: t.commandId,
        phase,
        error: phase === 'failed' ? { code: 'DISK_FULL', message: '剩余 12 MB' } : null,
        result:
          phase === 'succeeded'
            ? { contentHash: 'a'.repeat(64), releaseSeq: 1, via: 'full' }
            : null,
      })
    }
  }

  it('底图没切好时发布前检查阻断，并用人话列出问题', async () => {
    const report = await client.release.check({ projectId: ids.project })
    expect(report.blocking).toBe(true)
    expect(report.issues.map((i) => i.code)).toEqual(['basemap_not_tiled'])
    expect(report.issues.find((i) => i.code === 'basemap_not_tiled')?.message).toContain('园区')
    const error = await client.release.create({ projectId: ids.project, notes: '' }).catch((e) => e)
    expect(toUserFacingError(error).key).toBe('RELEASE_CHECK_FAILED')
  })

  it('生成签名快照；同样的数据两次发布得到同样的内容哈希', async () => {
    // 构造的底图文件（测试字节，不是真实瓦片）
    const tiles = Buffer.from('PMTiles test bytes')
    const sha = sha256Hex(tiles)
    const keyPath = `t/${TENANT}/sha256/${sha.slice(0, 2)}/${sha}`
    await storage.put(keyPath, tiles, { contentType: 'application/vnd.pmtiles' })
    const asset = (
      await admin.query<{ id: string }>(
        `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size) values ($1, $2, $3, 'application/vnd.pmtiles', $4) returning id`,
        [TENANT, sha, keyPath, tiles.length],
      )
    ).rows[0]?.id
    const bm = (
      await admin.query<{ id: string }>(
        `insert into basemap_versions (tenant_id, project_id, space_id, seq, source_asset_id, archive_asset_id, width, height, max_level, zoom_offset, status)
         values ($1, $2, $3, 1, $4, $4, 2000, 1000, 3, 10, 'ready') returning id`,
        [TENANT, ids.project, ids.space, asset],
      )
    ).rows[0]?.id
    await admin.query('update spaces set basemap_version_id = $1 where id = $2', [bm, ids.space])

    const outside = await client.release.check({ projectId: ids.project })
    expect(outside.blocking).toBe(true)
    expect(outside.issues.map((i) => [i.code, i.targetName])).toEqual([['poi_unplaced', '二号馆']])
    await admin.query('update pois set x = 900, y = 400 where id = $1', [ids.poiB])
    const report = await client.release.check({ projectId: ids.project })
    expect(report.blocking).toBe(false)
    expect(report.summary.pois).toBe(2)
    expect(report.issues.map((i) => i.message)).toEqual([
      '1 个点位没有英文名称，终端切到英文时显示中文',
    ])

    const v1 = await client.release.create({ projectId: ids.project, notes: '首次发布' })
    expect(v1.seq).toBe(1)
    const ready = await client.release.get({ id: v1.id })
    expect(ready.status).toBe('ready')
    expect(ready.keyId).toBe(keyIdOf(publicKeyBytes(key)))
    expect(ready.warnings.map((w) => w.code)).toEqual(['poi_missing_language'])
    expect(ready.changes?.poisAdded.map((p) => p.name).sort()).toEqual(['一号馆', '二号馆'])
    const full = ready.artifacts.find((a) => a.kind === 'full')
    expect(full).toBeDefined()
    const zip = (await storage.get(`t/${TENANT}/releases/${v1.id}/full.zip`))?.body as Uint8Array
    const files = new Map(readZip(Buffer.from(zip)).map((e) => [e.path, e.data]))
    const manifestBytes = files.get('manifest.json') as Uint8Array
    const sig = Buffer.from(files.get('manifest.sig') as Uint8Array).toString()
    expect(verifyManifest(manifestBytes, sig, publicKeyBytes(key))).toBe(true)
    const manifest = packageManifestSchema.parse(JSON.parse(Buffer.from(manifestBytes).toString()))
    expect(contentHash(manifest.files)).toBe(ready.contentHash)

    const v2 = await client.release.get({
      id: (await client.release.create({ projectId: ids.project, notes: '' })).id,
    })
    expect(v2.contentHash).toBe(ready.contentHash)
    expect(v2.changes?.poisAdded).toEqual([])
  })

  it('下发到全部设备：签名链接可 Range 续传，回执推进到已切换', async () => {
    const [v1] = (await client.release.list({ projectId: ids.project })).items.slice(-1)
    const rollout = await client.rollout.create({ releaseId: v1?.id as string })
    expect(rollout.targets).toHaveLength(2)
    expect(rollout.targets.every((t) => t.status === 'queued')).toBe(true)

    const target = rollout.targets[0]
    const [row] = await withTenant(db, TENANT, (tx) =>
      tx
        .select()
        .from(rolloutTargets)
        .where(eq(rolloutTargets.deviceId, target?.deviceId as string)),
    )
    const [command] = await withTenant(db, TENANT, (tx) =>
      tx
        .select()
        .from(deviceCommands)
        .where(eq(deviceCommands.id, row?.commandId as string)),
    )
    const params = command?.params as { full: { url: string; size: number; sha256: string } }
    const url = params.full.url.replace('http://placeholder', baseUrl)
    const head = await fetch(url, { headers: { range: 'bytes=0-9' } })
    expect(head.status).toBe(206)
    expect(head.headers.get('content-range')).toBe(`bytes 0-9/${params.full.size}`)
    const rest = await fetch(url, { headers: { range: 'bytes=10-' } })
    const whole = Buffer.concat([
      Buffer.from(await head.arrayBuffer()),
      Buffer.from(await rest.arrayBuffer()),
    ])
    expect(sha256Hex(whole)).toBe(params.full.sha256)
    expect((await fetch(url.replace(/s=[^&]+/, 's=bad'))).status).toBe(403)

    await ackAll(rollout.id, 'succeeded')
    const done = await client.rollout.get({ id: rollout.id })
    expect(done.status).toBe('completed')
    expect(done.counts.active).toBe(2)
    expect((await client.release.get({ id: v1?.id as string })).activeDevices).toBe(2)
  })

  it('改一个点位再发布：生成相对在用版本的差分包，变更摘要列出改动', async () => {
    await admin.query('update pois set x = 150 where id = $1', [ids.poiA])
    const v3 = await client.release.get({
      id: (await client.release.create({ projectId: ids.project, notes: '挪了一号馆' })).id,
    })
    expect(v3.status).toBe('ready')
    expect(v3.changes?.poisModified.map((p) => p.name)).toEqual(['一号馆'])
    expect(v3.changes?.filesChanged).toBeGreaterThan(0)
    const deltas = v3.artifacts.filter((a) => a.kind === 'delta')
    expect(deltas.map((d) => d.baseSeq).sort()).toEqual([1, 2])
    const full = v3.artifacts.find((a) => a.kind === 'full')
    expect(deltas.every((d) => d.size < (full?.size ?? 0))).toBe(true)
  })

  it('分批下发：第一批失败率超阈值自动暂停，失败原因可见，可重试', async () => {
    const [v3] = (await client.release.list({ projectId: ids.project })).items
    const rollout = await client.rollout.create({
      releaseId: v3?.id as string,
      strategy: 'staged',
      batchPercent: 50,
      failureThreshold: 0,
    })
    expect(rollout.batches).toBe(2)
    expect(rollout.targets.filter((t) => t.status === 'queued')).toHaveLength(1)
    expect(rollout.targets.filter((t) => t.status === 'pending')).toHaveLength(1)
    await ackAll(rollout.id, 'failed')
    const paused = await client.rollout.get({ id: rollout.id })
    expect(paused.status).toBe('paused')
    expect(paused.pausedReason).toContain('自动暂停')
    expect(paused.targets.find((t) => t.status === 'failed')?.errorCode).toBe('DISK_FULL')
    const retried = await client.rollout.retry({ id: rollout.id })
    expect(retried.targets.filter((t) => t.status === 'queued')).toHaveLength(1)
    await client.rollout.cancel({ id: rollout.id })
  })

  it('一键回滚：以上一版为目标对全部设备新建下发', async () => {
    const back = await client.rollout.rollback({ projectId: ids.project })
    expect(back.kind).toBe('rollback')
    expect(back.releaseSeq).toBe(2)
    expect(back.targets).toHaveLength(2)
  })

  it('越租户读不到发布与下发', async () => {
    const [v] = (await client.release.list({ projectId: ids.project })).items
    const error = await other.release.get({ id: v?.id as string }).catch((e) => e)
    expect(toUserFacingError(error).key).toBe('RELEASE_NOT_FOUND')
    const listError = await other.release.list({ projectId: ids.project }).catch((e) => e)
    expect(toUserFacingError(listError).key).toBe('PROJECT_NOT_FOUND')
  })
})
