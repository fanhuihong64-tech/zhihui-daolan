import { readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { readZip, sha256Hex } from '@zhijing/pack'
import { createZhijingClient, toUserFacingError, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { MemoryDeviceGuards } from '../src/modules/device/limits.js'
import { DeviceTokenSigner } from '../src/modules/device/tokens.js'
import { TAKEAWAY_LIMITS } from '../src/modules/takeaway/router.js'
import { TakeawayService, takeawayTokenHash } from '../src/modules/takeaway/service.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000e1'
const OTHER = '019a5d00-0000-7000-8000-0000000000e2'

/**
 * 扫码带走（M3 I4）：设备令牌换短链 → 手机按 token 读快照（多语言文本、mp3、路线、底图）→ 文件 Range →
 * 过期 410 → 限流 429 → 错误令牌 / 别的项目 / 不在版本里的点位被拒；库里只有 token 摘要，没有访客信息。
 * 已发布版本直接用安卓夹具 fixture-v12.zip（测试底图 + 沿底图道路画的路网 + 测试音调），按它的项目 ID 建项目。
 */
describe.skipIf(!hasTestDatabase())('扫码带走（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let client: ZhijingClient
  let baseUrl = ''
  let clock = new Date('2026-11-08T08:00:00Z')
  const storage = new MemoryObjectStorage()
  const signer = DeviceTokenSigner.ephemeral('t1')
  const guards = new MemoryDeviceGuards()
  const zip = readFileSync(
    new URL('../../../../android/app/src/test/resources/fixture-v12.zip', import.meta.url),
  )
  const entries = new Map(readZip(zip).map((e) => [e.path, e.data]))
  const json = (path: string) => JSON.parse(Buffer.from(entries.get(path) as Uint8Array).toString())
  const manifest = json('manifest.json')
  const pois = json('pois.json').pois as Array<{ id: string; texts: Array<{ title: string }> }>
  const routes = json('routes.json') as { nodes: Array<{ id: string; slotId: string | null }> }
  const poi = (title: string) => pois.find((p) => p.texts[0]?.title === title)?.id as string
  const startNode = routes.nodes.find((n) => n.slotId)?.id as string
  let deviceId = ''
  let otherDevice = ''
  const tokenFor = (device: string, project = manifest.projectId as string, tenant = TENANT) =>
    signer.sign({ sub: device, tid: tenant, pid: project, sid: null, cid: device }, 900, clock)
      .token

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    for (const [id, slug] of [
      [TENANT, 'e1'],
      [OTHER, 'e2'],
    ])
      await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
        id,
        slug,
        slug,
      ])
    await admin.query(
      `insert into projects (id, tenant_id, name, code, status, kind, languages) values ($1, $2, '端到端测试项目', 'TK', 'active', 'park', '{zh,en}')`,
      [manifest.projectId, TENANT],
    )
    const otherProject = (
      await admin.query<{ id: string }>(
        `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '另一项目', 'TK2', 'active', 'park', '{zh}') returning id`,
        [OTHER],
      )
    ).rows[0]?.id as string
    deviceId = (
      await admin.query<{ id: string }>(
        `insert into devices (tenant_id, project_id, name) values ($1, $2, '测试终端') returning id`,
        [TENANT, manifest.projectId],
      )
    ).rows[0]?.id as string
    otherDevice = (
      await admin.query<{ id: string }>(
        `insert into devices (tenant_id, project_id, name) values ($1, $2, '别的终端') returning id`,
        [OTHER, otherProject],
      )
    ).rows[0]?.id as string
    const release = (
      await admin.query<{ id: string }>(
        `insert into releases (tenant_id, project_id, seq, status, content_hash, key_id, signature, manifest)
         values ($1, $2, $3, 'ready', $4, $5, 'sig', $6) returning id`,
        [
          TENANT,
          manifest.projectId,
          manifest.releaseSeq,
          manifest.contentHash,
          manifest.keyId,
          manifest,
        ],
      )
    ).rows[0]?.id as string
    await storage.put(`releases/${release}/full.zip`, zip, { contentType: 'application/zip' })
    await admin.query(
      `insert into release_artifacts (tenant_id, release_id, kind, storage_key, size, sha256) values ($1, $2, 'full', $3, $4, $5)`,
      [TENANT, release, `releases/${release}/full.zip`, zip.length, sha256Hex(zip)],
    )

    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const takeaways = new TakeawayService({
      db,
      storage,
      signer,
      h5BaseUrl: 'https://h5.example.test/',
      now: () => clock,
    })
    app = await buildApp({ logger: false, storage, takeaways, deviceGuards: guards })
    await app.listen({ host: '127.0.0.1', port: 0 })
    baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    client = createZhijingClient({ baseUrl })
  })

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('导航中扫码：短链带三站顺游路线、多语言文本、mp3 讲解与底图；库里只存 token 摘要', async () => {
    const link = await client.takeaway.create({
      accessToken: tokenFor(deviceId),
      releaseSeq: manifest.releaseSeq,
      poiIds: [poi('VIEW C'), poi('GATE A'), poi('HALL B')],
      route: true,
      startNodeId: startNode,
      accessible: false,
      optimizeOrder: true,
      lang: 'en',
    })
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(link.url).toBe(`https://h5.example.test/t/${link.token}`)
    expect(new Date(link.expiresAt).getTime() - clock.getTime()).toBe(7 * 86_400_000)

    const view = await client.takeaway.get({ token: link.token })
    expect(view.kind).toBe('route')
    expect(view.lang).toBe('en')
    expect(view.here).toEqual({ x: 600, y: 480 })
    expect(view.stops.map((s) => s.texts[0]?.title)).toEqual(['VIEW C', 'GATE A', 'HALL B'])
    // 测试底图没有尺度：路线只给几何，不编米数与时间
    expect(view.route?.unit).toBe('px')
    expect(view.route?.meters).toBeNull()
    expect(view.route?.seconds).toBeNull()
    expect(view.route?.legs).toHaveLength(3)
    expect([...(view.route?.order ?? [])].sort()).toEqual([0, 1, 2])
    expect(view.route?.legs[0]?.points.slice(0, 2)).toEqual([600, 480])
    const hall = view.stops.find((s) => s.texts[0]?.title === 'HALL B')
    expect(hall?.audio.map((a) => a.lang).sort()).toEqual(['en', 'zh-Hans'])
    expect(hall?.audio.every((a) => a.file.endsWith('.mp3'))).toBe(true)
    expect(hall?.image).toMatch(/\.webp$/)
    expect(view.basemap.file).toMatch(/\.pmtiles$/)

    const rows = await admin.query('select token_hash, payload, device_id from takeaways')
    expect(rows.rows).toHaveLength(1)
    expect(rows.rows[0].token_hash).toBe(takeawayTokenHash(link.token))
    expect(JSON.stringify(rows.rows[0])).not.toContain(link.token)
  })

  it('带走文件：mp3 整读与 Range、底图 PMTiles 按段读；快照没引用的文件读不到', async () => {
    const link = await client.takeaway.create({
      accessToken: tokenFor(deviceId),
      poiIds: [poi('HALL B')],
      route: false,
      accessible: false,
      optimizeOrder: false,
      lang: 'zh-Hans',
    })
    const view = await client.takeaway.get({ token: link.token })
    expect(view.kind).toBe('poi')
    expect(view.route).toBeNull()
    const mp3 = view.stops[0]?.audio.find((a) => a.lang === 'zh-Hans')?.file as string
    const full = await fetch(`${baseUrl}/v1/takeaways/${link.token}/files/${mp3}`)
    expect(full.status).toBe(200)
    expect(full.headers.get('content-type')).toBe('audio/mpeg')
    const bytes = Buffer.from(await full.arrayBuffer())
    expect(sha256Hex(bytes)).toBe(mp3.slice(0, 64))
    const part = await fetch(`${baseUrl}/v1/takeaways/${link.token}/files/${view.basemap.file}`, {
      headers: { range: 'bytes=0-126' },
    })
    expect(part.status).toBe(206)
    expect(
      Buffer.from(await part.arrayBuffer())
        .subarray(0, 7)
        .toString(),
    ).toBe('PMTiles')
    const stranger = `${'0'.repeat(64)}.mp3`
    expect((await fetch(`${baseUrl}/v1/takeaways/${link.token}/files/${stranger}`)).status).toBe(
      404,
    )
  })

  it('过期：7 天后打开返回 410 与可读原因，文件也读不到', async () => {
    const link = await client.takeaway.create({
      accessToken: tokenFor(deviceId),
      poiIds: [poi('GATE A')],
      route: false,
      accessible: false,
      optimizeOrder: false,
      lang: 'zh-Hans',
    })
    const view = await client.takeaway.get({ token: link.token })
    const saved = clock
    clock = new Date(saved.getTime() + 7 * 86_400_000 + 1000)
    try {
      const error = await client.takeaway.get({ token: link.token }).catch((e) => e)
      expect(toUserFacingError(error).key).toBe('TAKEAWAY_EXPIRED')
      expect(
        (await fetch(`${baseUrl}/v1/takeaways/${link.token}/files/${view.basemap.file}`)).status,
      ).toBe(410)
    } finally {
      clock = saved
    }
    const missing = await client.takeaway.get({ token: 'A'.repeat(22) }).catch((e) => e)
    expect(toUserFacingError(missing).key).toBe('TAKEAWAY_NOT_FOUND')
  })

  it('鉴权：坏令牌、别的租户的项目、不在版本里的点位、不可达的起点都被拒', async () => {
    const base = {
      poiIds: [poi('HALL B')],
      route: false,
      accessible: false,
      optimizeOrder: false,
      lang: 'zh-Hans',
    }
    const bad = await client.takeaway
      .create({ ...base, accessToken: `${tokenFor(deviceId)}x` })
      .catch((e) => e)
    expect(toUserFacingError(bad).key).toBe('DEVICE_AUTH_FAILED')
    const foreign = await client.takeaway
      .create({ ...base, accessToken: tokenFor(otherDevice, manifest.projectId, OTHER) })
      .catch((e) => e)
    expect(toUserFacingError(foreign).key).toBe('TAKEAWAY_UNAVAILABLE')
    const stray = await client.takeaway
      .create({ ...base, accessToken: tokenFor(deviceId), poiIds: ['not-in-release'] })
      .catch((e) => e)
    expect(toUserFacingError(stray).key).toBe('TAKEAWAY_UNAVAILABLE')
    const noStart = await client.takeaway
      .create({ ...base, accessToken: tokenFor(deviceId), route: true, startNodeId: 'nope' })
      .catch((e) => e)
    expect(toUserFacingError(noStart).key).toBe('TAKEAWAY_UNAVAILABLE')
  })

  it('限流：同一台设备生成过多、同一来源打开过多都返回 429', async () => {
    const accessToken = tokenFor(deviceId)
    const base = {
      accessToken,
      poiIds: [poi('GATE A')],
      route: false,
      accessible: false,
      optimizeOrder: false,
      lang: 'zh-Hans',
    }
    // 前面的用例已经生成过 4 次
    let last: unknown = null
    for (let i = 0; i < TAKEAWAY_LIMITS.createPerDevice.limit; i++)
      last = await client.takeaway.create(base).catch((e) => e)
    expect(toUserFacingError(last).key).toBe('RATE_LIMITED')
    const row = await admin.query<{ token_hash: string }>(
      'select token_hash from takeaways limit 1',
    )
    expect(row.rows).toHaveLength(1)
    let opened: unknown = null
    for (let i = 0; i <= TAKEAWAY_LIMITS.getPerIp.limit; i++)
      opened = await client.takeaway.get({ token: 'B'.repeat(22) }).catch((e) => e)
    expect(toUserFacingError(opened).key).toBe('RATE_LIMITED')
  })
})
