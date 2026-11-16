import type { AddressInfo } from 'node:net'
import { packageManifestSchema, packagePoisSchema } from '@zhijing/contract'
import { scriptSource } from '@zhijing/core'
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
  pickAudio,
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
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { buildSsml, synthHash, voiceSettingsFor } from '../src/modules/content/speech.js'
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
  const deviceSigner = DeviceTokenSigner.ephemeral('t1')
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
    const fleet = new DeviceFleetService({ db, signer: deviceSigner })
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
      // 成功回执报的哈希必须是这条指令参数里的哈希（真机装完校验的就是它）：
      // 服务端按 G3d 核对回执哈希与期望，编个假哈希会被判未收敛并重发
      const [cmd] = await withTenant(db, TENANT, (tx) =>
        tx
          .select({ params: deviceCommands.params })
          .from(deviceCommands)
          .where(eq(deviceCommands.id, t.commandId as string)),
      )
      const commandedHash = (cmd?.params as { contentHash?: string } | undefined)?.contentHash
      await service.onCommandAck(TENANT, t.deviceId, {
        commandId: t.commandId,
        phase,
        error: phase === 'failed' ? { code: 'DISK_FULL', message: '剩余 12 MB' } : null,
        result:
          phase === 'succeeded'
            ? { contentHash: commandedHash as string, releaseSeq: 1, via: 'full' }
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
    expect(outside.issues.map((i) => [i.code, i.targetName])).toEqual([
      ['poi_unplaced', '二号馆'],
      ['poi_missing_script', '一号馆'],
    ])
    await admin.query('update pois set x = 900, y = 400 where id = $1', [ids.poiB])
    const report = await client.release.check({ projectId: ids.project })
    expect(report.blocking).toBe(false)
    expect(report.summary.pois).toBe(2)
    expect(report.issues.map((i) => i.message)).toEqual([
      '1 个点位没有英文名称，终端切到英文时显示中文',
      '2 个点位没有已审核的中文讲解稿（项目默认语种），终端详情页不出讲解音频：「一号馆」「二号馆」',
    ])

    const v1 = await client.release.create({ projectId: ids.project, notes: '首次发布' })
    expect(v1.seq).toBe(1)
    const ready = await client.release.get({ id: v1.id })
    expect(ready.status).toBe('ready')
    expect(ready.keyId).toBe(keyIdOf(publicKeyBytes(key)))
    expect(ready.warnings.map((w) => w.code)).toEqual([
      'poi_missing_language',
      'poi_missing_script',
    ])
    expect(ready.changes?.texts).toMatchObject({ entries: 3, added: 3, bytesBefore: null })
    expect(ready.changes?.audio).toMatchObject({ entries: 0, bytes: 0, bytesNew: 0 })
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

  it('多空间时发布前检查提醒：终端只认第一个空间（B1-2c）', async () => {
    // 第二个空间（底图复用第一个空间的测试资产），建好后清理，不影响后面的用例
    const space2 = (
      await admin.query<{ id: string }>(
        `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"二层空间"}') returning id`,
        [TENANT, ids.project],
      )
    ).rows[0]?.id as string
    const asset = (
      await admin.query<{ archive_asset_id: string }>(
        'select archive_asset_id from basemap_versions where space_id = $1',
        [ids.space],
      )
    ).rows[0]?.archive_asset_id
    const bm2 = (
      await admin.query<{ id: string }>(
        `insert into basemap_versions (tenant_id, project_id, space_id, seq, source_asset_id, archive_asset_id, width, height, max_level, zoom_offset, status)
         values ($1, $2, $3, 1, $4, $4, 2000, 1000, 3, 10, 'ready') returning id`,
        [TENANT, ids.project, space2, asset],
      )
    ).rows[0]?.id
    await admin.query('update spaces set basemap_version_id = $1 where id = $2', [bm2, space2])
    try {
      const report = await client.release.check({ projectId: ids.project })
      const warn = report.issues.find((i) => i.code === 'terminal_first_space_only')
      expect(warn?.severity).toBe('warning')
      expect(warn?.message).toContain('2 个空间')
      expect(warn?.message).toContain('「园区」')
      expect(report.blocking).toBe(false)
    } finally {
      await admin.query('delete from basemap_versions where space_id = $1', [space2])
      await admin.query('delete from spaces where id = $1', [space2])
    }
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
    // I3：失败先进自动重发链——反复回失败并借对账提前补发，走完 5 次重发、
    // 第 6 次失败才判最终失败并计入失败率，批次随即自动暂停
    for (let round = 0; round < 6; round++) {
      await ackAll(rollout.id, 'failed')
      const ts = await withTenant(db, TENANT, (tx) =>
        tx.select().from(rolloutTargets).where(eq(rolloutTargets.rolloutId, rollout.id)),
      )
      for (const t of ts)
        if (t.status === 'pending' && t.errorCode === 'AUTO_RESEND')
          await service.desiredFor(TENANT, t.deviceId, null)
    }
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

  it('内容包 v1.1：已审核的多语言文本、讲解音频、设备层进包；检查提示缺讲解稿与音频过期；下发带设备位', async () => {
    // 语言设置：日文缺内容先回退英文
    for (const [lang, isDefault, sort, fallback, display] of [
      ['zh-Hans', true, 0, null, '简体中文'],
      ['en', false, 1, null, 'English'],
      ['ja', false, 2, 'en', '日本語'],
    ] as const)
      await admin.query(
        `insert into project_languages (tenant_id, project_id, lang, enabled, is_default, sort, fallback_lang, display_name)
         values ($1, $2, $3, true, $4, $5, $6, $7)`,
        [TENANT, ids.project, lang, isDefault, sort, fallback, display],
      )
    // v1.8：一号馆挂一个三语种类型，用来核对 pois.json 的 types 与 typeId
    const typeA = (
      await admin.query<{ id: string }>(
        `insert into poi_types (tenant_id, project_id, name, sort, icon_key)
         values ($1, $2, $3, 10, 'ic_poi_exhibition') returning id`,
        [TENANT, ids.project, { zh: '一号馆类', en: 'Hall 1 type', ja: '一号館' }],
      )
    ).rows[0]?.id as string
    await admin.query('update pois set type_id = $1 where id = $2', [typeA, ids.poiA])
    const hash = (s: string) => sha256Hex(s)
    const textId = async (poi: string, lang: string, f: Record<string, string>, status: string) =>
      (
        await admin.query<{ id: string }>(
          `insert into poi_texts (tenant_id, project_id, poi_id, lang, title, summary, body, script, status, content_hash, script_hash)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
          [
            TENANT,
            ids.project,
            poi,
            lang,
            f.title ?? '',
            f.summary ?? '',
            f.body ?? '',
            f.script ?? '',
            status,
            hash(JSON.stringify(f)),
            hash(scriptSource(f)),
          ],
        )
      ).rows[0]?.id as string
    const zhA = {
      title: '一号馆',
      summary: '常设展',
      body: '一号馆正文。',
      script: '欢迎来到一号馆。',
    }
    const enA = {
      title: 'Hall 1',
      summary: 'Permanent exhibition',
      body: 'Hall 1 body.',
      script: '',
    }
    const zhTextA = await textId(ids.poiA, 'zh-Hans', zhA, 'approved')
    const enTextA = await textId(ids.poiA, 'en', enA, 'locked')
    // 二号馆的稿子还在待审：不进包，检查提示缺讲解稿
    await textId(ids.poiB, 'zh-Hans', { title: '二号馆', script: '待审稿。' }, 'review')

    // 测试音频字节（不是真实录音；真实转码链路由 @release e2e 用 ffmpeg 测试音调覆盖）
    const audioAsset = async (body: Buffer, contentType: string) => {
      const sha = sha256Hex(body)
      const keyPath = `t/${TENANT}/sha256/${sha.slice(0, 2)}/${sha}`
      await storage.put(keyPath, body, { contentType })
      return (
        await admin.query<{ id: string }>(
          `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size) values ($1, $2, $3, $4, $5) returning id`,
          [TENANT, sha, keyPath, contentType, body.length],
        )
      ).rows[0]?.id as string
    }
    const zhVoice = voiceSettingsFor({
      lang: 'zh-Hans',
      voice: null,
      voiceLocale: null,
      rate: 1,
      pitch: 0,
    })
    const zhSynth = synthHash(
      'edge-readaloud',
      zhVoice,
      buildSsml(scriptSource(zhA), zhVoice, []).ssmlHash,
      -16,
    )
    const audio = [
      [zhTextA, 'zh-Hans', 'opus', Buffer.from('OggS test opus zh'), 'audio/ogg', zhSynth],
      [zhTextA, 'zh-Hans', 'mp3', Buffer.from('ID3 test mp3 zh'), 'audio/mpeg', zhSynth],
      // 英文稿改过、音频没重新生成：合成哈希对不上
      [enTextA, 'en', 'mp3', Buffer.from('ID3 test mp3 en'), 'audio/mpeg', 'f'.repeat(64)],
    ] as const
    for (const [textRow, lang, format, body, type, synth] of audio)
      await admin.query(
        `insert into audio_assets (tenant_id, project_id, poi_text_id, lang, provider, voice, voice_locale, lexicon_hash, ssml_hash, synth_hash, format, asset_id, duration_ms, status, is_current)
         values ($1, $2, $3, $4, 'edge-readaloud', 'v', 'zh-CN', $5, $5, $6, $7, $8, 1000, 'ready', true)`,
        [
          TENANT,
          ids.project,
          textRow,
          lang,
          '0'.repeat(64),
          synth,
          format,
          await audioAsset(body, type),
        ],
      )
    const audioBytes = audio.reduce((n, a) => n + a[3].length, 0)

    // 设备位：入口机（竖屏，朝东）绑定测试终端 01
    const slot = (
      await admin.query<{ id: string }>(
        `insert into device_slots (tenant_id, project_id, space_id, name, x, y, heading, orientation, status)
         values ($1, $2, $3, '入口机', 640, 480, 90, 'portrait', 'active') returning id`,
        [TENANT, ids.project, ids.space],
      )
    ).rows[0]?.id as string
    await admin.query('update devices set slot_id = $1 where id = $2', [slot, ids.dev1])

    const report = await client.release.check({ projectId: ids.project })
    expect(report.blocking).toBe(false)
    expect(report.issues.map((i) => i.code)).toEqual([
      'poi_missing_language',
      'poi_missing_script',
      'audio_stale',
    ])
    expect(report.issues.find((i) => i.code === 'poi_missing_script')?.targetName).toBe('二号馆')
    expect(report.issues.find((i) => i.code === 'audio_stale')?.message).toContain('英文讲解稿改过')

    const v = await client.release.get({
      id: (await client.release.create({ projectId: ids.project, notes: '多语言与讲解' })).id,
    })
    expect(v.status).toBe('ready')
    expect(v.changes?.texts).toMatchObject({ entries: 3, removed: 0 })
    expect(v.changes?.texts?.changed).toBeGreaterThanOrEqual(2)
    expect(v.changes?.audio).toMatchObject({
      entries: 3,
      added: 3,
      changed: 0,
      removed: 0,
      bytes: audioBytes,
      bytesNew: audioBytes,
    })
    const zip = (await storage.get(`t/${TENANT}/releases/${v.id}/full.zip`))?.body as Uint8Array
    const files = new Map(readZip(Buffer.from(zip)).map((e) => [e.path, e.data]))
    const manifest = packageManifestSchema.parse(
      JSON.parse(Buffer.from(files.get('manifest.json') as Uint8Array).toString()),
    )
    expect(manifest.formatRevision).toBe(8)
    expect(manifest.languages).toEqual(['zh-Hans', 'en', 'ja'])
    expect(manifest.languageSettings?.find((l) => l.lang === 'ja')?.fallbackLang).toBe('en')
    expect(manifest.deviceLayers).toEqual([
      { slotId: slot, file: `devices/${slot}.json`, deviceType: 'guide', deviceIds: [ids.dev1] },
    ])
    const layer = JSON.parse(
      Buffer.from(files.get(`devices/${slot}.json`) as Uint8Array).toString(),
    )
    expect(layer).toMatchObject({ hereX: 640, hereY: 480, headingDeg: 90, orientation: 'portrait' })
    const poisJson = packagePoisSchema.parse(
      JSON.parse(Buffer.from(files.get('pois.json') as Uint8Array).toString()),
    )
    const pois = poisJson.pois
    const typeInPackage = poisJson.types?.find((t) => t.id === typeA)
    expect(typeInPackage?.iconKey).toBe('ic_poi_exhibition')
    expect(typeInPackage?.names).toEqual([
      { lang: 'zh-Hans', text: '一号馆类' },
      { lang: 'en', text: 'Hall 1 type' },
      { lang: 'ja', text: '一号館' },
    ])
    expect(pois.find((p) => p.id === ids.poiA)?.typeId).toBe(typeA)
    expect(pois.find((p) => p.id === ids.poiB)?.typeId).toBeUndefined()
    const a = pois.find((p) => p.id === ids.poiA)
    expect(a?.texts.find((t) => t.lang === 'zh-Hans')).toEqual({ lang: 'zh-Hans', ...zhA })
    expect(a?.audio.map((x) => [x.lang, x.format])).toEqual([
      ['en', 'mp3'],
      ['zh-Hans', 'mp3'],
      ['zh-Hans', 'opus'],
    ])
    for (const x of a?.audio ?? [])
      expect(sha256Hex(files.get(x.file) as Uint8Array)).toBe(x.sha256)
    expect(pickAudio(manifest, a as never, 'ja')).toMatchObject({ lang: 'en', fallback: true })
    // 待审的二号馆中文稿不进包：仍用名称
    expect(pois.find((p) => p.id === ids.poiB)?.texts[0]?.script ?? null).toBeNull()

    const rollout = await client.rollout.create({
      releaseId: v.id,
      targetKind: 'device',
      targetDeviceId: ids.dev1,
    })
    const [row] = await withTenant(db, TENANT, (tx) =>
      tx.select().from(rolloutTargets).where(eq(rolloutTargets.rolloutId, rollout.id)),
    )
    const [command] = await withTenant(db, TENANT, (tx) =>
      tx
        .select()
        .from(deviceCommands)
        .where(eq(deviceCommands.id, row?.commandId as string)),
    )
    expect((command?.params as { slotId: string | null } | undefined)?.slotId).toBe(slot)
    await client.rollout.cancel({ id: rollout.id })
  })

  it('期望内容版本：活指令复用、失效重下、失败自动重发且超限标失败后只在刷新指令时重下、一致记生效、漂移重下；旧终端拒绝刷新时服务端代为对账', async () => {
    const [latest] = (await client.release.list({ projectId: ids.project })).items
    const release = await client.release.get({ id: latest?.id as string })
    const hash = release.contentHash as string
    const rollout = await client.rollout.create({
      releaseId: release.id,
      targetKind: 'device',
      targetDeviceId: ids.dev2,
    })
    const target = async () =>
      (
        await withTenant(db, TENANT, (tx) =>
          tx.select().from(rolloutTargets).where(eq(rolloutTargets.rolloutId, rollout.id)),
        )
      )[0] as typeof rolloutTargets.$inferSelect
    const first = await target()
    expect(first.status).toBe('queued')

    // 指令还活着：回同一条指令与参数
    const live = await service.desiredFor(TENANT, ids.dev2, null)
    expect(live).toMatchObject({
      state: 'update',
      commandId: first.commandId,
      rolloutId: rollout.id,
    })
    expect((live.params as { contentHash: string }).contentHash).toBe(hash)

    // 指令过期了（终端长期离线）：重连对账时目标重进队列并立即下发新指令
    await withTenant(db, TENANT, (tx) =>
      tx
        .update(deviceCommands)
        .set({ status: 'expired' })
        .where(eq(deviceCommands.id, first.commandId as string)),
    )
    const redo = await service.desiredFor(TENANT, ids.dev2, null, 'reconnect')
    expect(redo.state).toBe('update')
    expect(redo.commandId).not.toBe(first.commandId)
    const second = await target()
    expect(second).toMatchObject({ status: 'queued', commandId: redo.commandId, attempts: 2 })

    // 失败（I3）：先进自动重发链——回 pending 打重发标记、失败链计数 1；对账提前补发
    await ackAll(rollout.id, 'failed')
    expect(await target()).toMatchObject({
      status: 'pending',
      errorCode: 'AUTO_RESEND',
      retryCount: 1,
    })
    const resent = await service.desiredFor(TENANT, ids.dev2, null, 'boot')
    expect(resent.state).toBe('update')
    expect((await target()).status).toBe('queued')
    // 把失败链走完：再失败 5 次，第 6 次失败才标最终失败
    for (let round = 0; round < 5; round++) {
      await ackAll(rollout.id, 'failed')
      if (round < 4) await service.desiredFor(TENANT, ids.dev2, null, 'boot')
    }
    expect(await target()).toMatchObject({ status: 'failed', retryCount: 5 })
    // 标失败后：例行对账不越过后台的失败处理，「刷新内容」才重下且失败链清零
    expect((await service.desiredFor(TENANT, ids.dev2, null, 'boot')).state).toBe('waiting')
    const manual = await service.desiredFor(TENANT, ids.dev2, null, 'command')
    expect(manual.state).toBe('update')
    expect((await target()).commandId).toBe(manual.commandId)
    expect((await target()).retryCount).toBe(0)

    // 终端报告已是这个版本（回执丢了）：记为生效、无需下载
    const current = await service.desiredFor(TENANT, ids.dev2, hash)
    expect(current).toMatchObject({ state: 'current', commandId: null, params: null })
    expect(await target()).toMatchObject({ status: 'active', via: 'none', progress: 100 })
    // 心跳里的前 12 位也认
    expect((await service.desiredFor(TENANT, ids.dev2, hash.slice(0, 12))).state).toBe('current')
    expect((await service.desiredFor(TENANT, ids.dev2, hash.slice(0, 8))).state).toBe('update')

    // 设备接口：令牌换期望版本；本机内容漂移（重装后没有内容）→ 重下
    await withTenant(db, TENANT, (tx) =>
      tx
        .update(rolloutTargets)
        .set({ status: 'active' })
        .where(eq(rolloutTargets.rolloutId, rollout.id)),
    )
    const { token } = deviceSigner.sign(
      { sub: ids.dev2, tid: TENANT, pid: ids.project, sid: null, cid: ids.dev2 },
      600,
      new Date(),
    )
    const viaApi = await fetch(`${baseUrl}/v1/device-auth/content`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accessToken: token, contentHash: null, trigger: 'command' }),
    })
    const body = (await viaApi.json()) as { commandId: string | null }
    expect(viaApi.status, JSON.stringify(body)).toBe(200)
    expect(body).toMatchObject({ state: 'update', releaseId: release.id, releaseSeq: release.seq })
    expect(body.commandId).toBe((await target()).commandId)
    const forged = await fetch(`${baseUrl}/v1/device-auth/content`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accessToken: `${token.slice(0, -4)}AAAA`, contentHash: null }),
    })
    expect(((await forged.json()) as { code: string }).code).toBe('DEVICE_AUTH_FAILED')

    // 后台设备详情：当前版本来自心跳，期望版本来自最新下发
    await admin.query('update devices set content_version = $2 where id = $1', [
      ids.dev2,
      `v${release.seq} ${hash.slice(0, 12)}`,
    ])
    const status = await client.device.content({ id: ids.dev2 })
    expect(status).toMatchObject({
      currentSeq: release.seq,
      upToDate: true,
      desired: { releaseId: release.id, rolloutId: rollout.id },
    })

    // 只报序号（测试终端 / 旧终端）也认：序号对上即最新
    await admin.query('update devices set content_version = $2 where id = $1', [
      ids.dev2,
      `v${release.seq}`,
    ])
    expect(await client.device.content({ id: ids.dev2 })).toMatchObject({
      currentSeq: release.seq,
      upToDate: true,
    })
    // 认不出的版本串、或终端没报：upToDate 为 null，后台显示「版本未知」而不是已是最新
    await admin.query('update devices set content_version = $2 where id = $1', [
      ids.dev2,
      '看不懂的版本',
    ])
    expect(await client.device.content({ id: ids.dev2 })).toMatchObject({
      currentSeq: null,
      upToDate: null,
    })
    await admin.query('update devices set content_version = null where id = $1', [ids.dev2])
    expect(await client.device.content({ id: ids.dev2 })).toMatchObject({
      currentSeq: null,
      upToDate: null,
    })
    // 序号或哈希对不上才是明确的「待更新」
    await admin.query('update devices set content_version = $2 where id = $1', [
      ids.dev2,
      `v${release.seq} ffffffffffff`,
    ])
    expect(await client.device.content({ id: ids.dev2 })).toMatchObject({
      currentSeq: release.seq,
      upToDate: false,
    })

    // 旧终端不认识「刷新内容」：回执 rejected/not_implemented → 服务端按心跳哈希代它对账
    await ackAll(rollout.id, 'succeeded')
    await admin.query('update devices set content_version = $2 where id = $1', [
      ids.dev2,
      'v1 0123456789ab',
    ])
    const fleet = new DeviceFleetService({ db, signer: deviceSigner })
    const refresh = await fleet.createCommand(
      { tenantId: TENANT, userId: null, scope: undefined },
      { deviceId: ids.dev2, kind: 'refreshContent', params: {} },
    )
    const before = (await target()).commandId
    await service.onCommandAck(TENANT, ids.dev2, {
      commandId: refresh.id,
      phase: 'rejected',
      error: { code: 'not_implemented', message: '内容同步尚未接入' },
      result: null,
    })
    const after = await target()
    expect(after.status).toBe('queued')
    expect(after.commandId).not.toBe(before)
    // 已完成的下发里重下的那台照常回执收尾（已完成的下发不能取消）
    await ackAll(rollout.id, 'succeeded')
    expect((await target()).status).toBe('active')
  })

  it('越租户读不到发布与下发', async () => {
    const [v] = (await client.release.list({ projectId: ids.project })).items
    const error = await other.release.get({ id: v?.id as string }).catch((e) => e)
    expect(toUserFacingError(error).key).toBe('RELEASE_NOT_FOUND')
    const listError = await other.release.list({ projectId: ids.project }).catch((e) => e)
    expect(toUserFacingError(listError).key).toBe('PROJECT_NOT_FOUND')
  })

  it('项目自定义点位图标进包：原件 + 终端 128 位图（同一张图两个图标位只存一份）', async () => {
    // 测试图形：一个方块（中性占位，不是任何真实标识）
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M3 3h18v18H3z"/></svg>',
    )
    const sha = sha256Hex(svg)
    const keyPath = `t/${TENANT}/sha256/${sha.slice(0, 2)}/${sha}`
    await storage.put(keyPath, svg, { contentType: 'image/svg+xml' })
    const asset = (
      await admin.query<{ id: string }>(
        `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size) values ($1, $2, $3, 'image/svg+xml', $4) returning id`,
        [TENANT, sha, keyPath, svg.length],
      )
    ).rows[0]?.id
    for (const iconKey of ['ic_poi_food', 'ic_poi_toilet'])
      await admin.query(
        `insert into project_poi_icons (tenant_id, project_id, icon_key, asset_id, format, file_name) values ($1, $2, $3, $4, 'svg', 'square.svg')`,
        [TENANT, ids.project, iconKey, asset],
      )
    const v = await client.release.get({
      id: (await client.release.create({ projectId: ids.project, notes: '换图标' })).id,
    })
    expect(v.status).toBe('ready')
    const zip = (await storage.get(`t/${TENANT}/releases/${v.id}/full.zip`))?.body as Uint8Array
    const files = new Map(readZip(Buffer.from(zip)).map((e) => [e.path, e.data]))
    const icons =
      packagePoisSchema.parse(JSON.parse(Buffer.from(files.get('pois.json') ?? []).toString()))
        .icons ?? []
    expect(icons.map((i) => i.iconKey)).toEqual(['ic_poi_food', 'ic_poi_toilet'])
    expect(icons[0]?.file).toBe(`blobs/${sha}.svg`)
    expect(icons[1]?.rasterFile).toBe(icons[0]?.rasterFile)
    const raster = files.get(icons[0]?.rasterFile as string) as Uint8Array
    const meta = await sharp(Buffer.from(raster)).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['png', 128, 128])
    const manifest = packageManifestSchema.parse(
      JSON.parse(Buffer.from(files.get('manifest.json') as Uint8Array).toString()),
    )
    expect(manifest.files.filter((f) => f.path === icons[0]?.file).map((f) => f.role)).toEqual([
      'image',
    ])
  })
})
