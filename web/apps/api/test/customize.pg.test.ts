import type { AddressInfo } from 'node:net'
import {
  type PackageTerminalConfig,
  packageDeviceSchema,
  packageManifestSchema,
} from '@zhijing/contract'
import { contrastRatio } from '@zhijing/core'
import { createDatabase, createPool, sql, terminalCustomizations, withTenant } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { pickTerminal, privateKeyFromSeed, readZip, sha256Hex } from '@zhijing/pack'
import { createZhijingClient, toUserFacingError, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { CustomizeService } from '../src/modules/customize/service.pg.js'
import { DeviceFleetService } from '../src/modules/device/fleet.pg.js'
import { DeviceTokenSigner } from '../src/modules/device/tokens.js'
import { DownloadSigner } from '../src/modules/release/downloads.js'
import { ReleaseService } from '../src/modules/release/service.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000c1'
const OTHER = '019a5d00-0000-7000-8000-0000000000c2'
// 公开的测试种子（与内容包测试向量同一规则：0x01…0x20），只用于本测试
const SEED = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1))

/**
 * 终端定制（M3）：总览 → 逐项校验（品牌色对比度给替代色、「您在这里」不可定制、模板只在项目层）→ 乐观锁 →
 * 发布项目层生成内容包并自动下发全部设备 → 设备组层只进它成员的设备层 → 历史 → 放弃草稿 → 越租户读不到（RLS）。
 * 项目、底图、设备都是构造的测试数据。
 */
describe.skipIf(!hasTestDatabase())('终端定制（PostgreSQL）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let otherApp: FastifyInstance
  let client: ZhijingClient
  let other: ZhijingClient
  let db: ReturnType<typeof createDatabase>
  const storage = new MemoryObjectStorage()
  const ids = {} as Record<
    'project' | 'space' | 'slot1' | 'slot2' | 'dev1' | 'dev2' | 'group',
    string
  >

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    for (const [id, slug] of [
      [TENANT, 'c1'],
      [OTHER, 'c2'],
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
      `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '测试园区', 'CUS', 'active', 'park', '{zh,en}') returning id`,
      [TENANT],
    )
    ids.space = await one(
      `insert into spaces (tenant_id, project_id, kind, name) values ($1, $2, 'area', '{"zh":"园区"}') returning id`,
      [TENANT, ids.project],
    )
    await admin.query(
      `insert into pois (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '{"zh":"一号馆","en":"Hall 1"}', 100, 200, 'active')`,
      [TENANT, ids.project, ids.space],
    )
    const tiles = Buffer.from('PMTiles test bytes')
    const sha = sha256Hex(tiles)
    const key = `t/${TENANT}/sha256/${sha.slice(0, 2)}/${sha}`
    await storage.put(key, tiles, { contentType: 'application/vnd.pmtiles' })
    const asset = await one(
      `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size) values ($1, $2, $3, 'application/vnd.pmtiles', $4) returning id`,
      [TENANT, sha, key, tiles.length],
    )
    const bm = await one(
      `insert into basemap_versions (tenant_id, project_id, space_id, seq, source_asset_id, archive_asset_id, width, height, max_level, zoom_offset, status)
       values ($1, $2, $3, 1, $4, $4, 2000, 1000, 3, 10, 'ready') returning id`,
      [TENANT, ids.project, ids.space, asset],
    )
    await admin.query('update spaces set basemap_version_id = $1 where id = $2', [bm, ids.space])
    for (const n of [1, 2] as const) {
      ids[`slot${n}`] = await one(
        `insert into device_slots (tenant_id, project_id, space_id, name, x, y, orientation, screen, status)
         values ($1, $2, $3, $4, 300, 300, 'portrait', '{"diagonalInches":55}', 'active') returning id`,
        [TENANT, ids.project, ids.space, `测试位 0${n}`],
      )
      ids[`dev${n}`] = await one(
        `insert into devices (tenant_id, project_id, name, slot_id) values ($1, $2, $3, $4) returning id`,
        [TENANT, ids.project, `测试终端 0${n}`, ids[`slot${n}`]],
      )
    }
    ids.group = await one(
      `insert into device_groups (tenant_id, project_id, name, device_ids) values ($1, $2, '室内组', $3) returning id`,
      [TENANT, ids.project, [ids.dev2]],
    )

    pool = createPool({ url: database.appUrl })
    db = createDatabase(pool)
    const fleet = new DeviceFleetService({ db, signer: DeviceTokenSigner.ephemeral('t1') })
    const downloads = new DownloadSigner('test-secret', 'http://placeholder')
    const releases: ReleaseService = new ReleaseService({
      db,
      storage,
      fleet,
      downloads,
      signingKey: privateKeyFromSeed(SEED),
      enqueueBuild: (job) => releases.build(job.tenantId, job.releaseId),
    })
    const customize = new CustomizeService({ db, releases })
    const make = async (tenantId: string) => {
      const instance = await buildApp({
        logger: false,
        deviceFleet: fleet,
        releases,
        customize,
        artifactDownloads: { db, storage, signer: downloads },
        storage,
        resolvePrincipal: () => createPrincipal({ userId: null as never, tenantId }),
      })
      await instance.listen({ host: '127.0.0.1', port: 0 })
      const url = `http://127.0.0.1:${(instance.server.address() as AddressInfo).port}`
      return { instance, client: createZhijingClient({ baseUrl: url }) }
    }
    ;({ instance: app, client } = await make(TENANT))
    ;({ instance: otherApp, client: other } = await make(OTHER))
  })

  afterAll(async () => {
    await app?.close()
    await otherApp?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  const packageOf = async (releaseId: string) => {
    const zip = (await storage.get(`t/${TENANT}/releases/${releaseId}/full.zip`))
      ?.body as Uint8Array
    const files = new Map(readZip(Buffer.from(zip)).map((e) => [e.path, e.data]))
    const text = (p: string) => Buffer.from(files.get(p) as Uint8Array).toString()
    const manifest = packageManifestSchema.parse(JSON.parse(text('manifest.json')))
    const layer = (slotId: string) =>
      packageDeviceSchema.parse(JSON.parse(text(`devices/${slotId}.json`)))
    return { manifest, layer }
  }

  it('总览：平台默认、四个内置模板、作用对象；还没有任何方案', async () => {
    const o = await client.customize.overview({ projectId: ids.project })
    expect(o.projectName).toBe('测试园区')
    expect(o.languages).toEqual(['zh-Hans', 'en'])
    expect(o.platform['theme.mode']).toBe('dark')
    expect(o.templates.map((t) => t.id)).toEqual([
      'map-dark',
      'day-light',
      'large-access',
      'list-park',
    ])
    expect(o.schemes).toEqual([])
    expect(o.groups.map((g) => g.name)).toEqual(['室内组'])
    expect(o.devices.map((d) => [d.name, d.diagonalInches, d.orientation])).toEqual([
      ['测试终端 01', 55, 'portrait'],
      ['测试终端 02', 55, 'portrait'],
    ])
  })

  it('品牌色白字不到 4.5:1 拒收并给替代色；「您在这里」不能定制；模板只在项目层', async () => {
    const low = await client.customize
      .save({
        projectId: ids.project,
        scopeKind: 'project',
        patch: { 'theme.brandColor': '#E8A33D' },
      })
      .catch((e) => e)
    const err = toUserFacingError(low)
    expect(err.key).toBe('CUSTOMIZE_INVALID')
    const issue = (low.data as { issues: { field: string; suggestion?: string }[] }).issues[0]
    expect(issue?.field).toBe('theme.brandColor')
    expect(contrastRatio(issue?.suggestion as string, '#FFFFFF')).toBeGreaterThanOrEqual(4.5)

    const here = await client.customize
      .save({ projectId: ids.project, scopeKind: 'project', patch: { hereColor: '#2B5F92' } })
      .catch((e) => e)
    expect((here.data as { issues: { message: string }[] }).issues[0]?.message).toContain('朱砂')

    const tpl = await client.customize
      .save({
        projectId: ids.project,
        scopeKind: 'group',
        scopeId: ids.group,
        templateId: 'day-light',
        patch: {},
      })
      .catch((e) => e)
    expect(toUserFacingError(tpl).key).toBe('CUSTOMIZE_INVALID')

    const lang = await client.customize
      .save({
        projectId: ids.project,
        scopeKind: 'project',
        patch: { 'languages.enabled': ['ko'] },
      })
      .catch((e) => e)
    expect((lang.data as { issues: { message: string }[] }).issues[0]?.message).toContain('ko')
  })

  it('保存草稿带乐观锁；发布项目层生成内容包并自动下发全部设备', async () => {
    const saved = await client.customize.save({
      projectId: ids.project,
      scopeKind: 'project',
      templateId: 'day-light',
      patch: { 'idle.homeSeconds': 90, 'theme.brandColor': '#2B5F92' },
      expectedVersion: 0,
    })
    expect(saved).toMatchObject({
      version: 1,
      dirty: true,
      publishedVersion: 0,
      templateId: 'day-light',
    })
    const stale = await client.customize
      .save({ projectId: ids.project, scopeKind: 'project', patch: {}, expectedVersion: 0 })
      .catch((e) => e)
    expect(toUserFacingError(stale).key).toBe('VERSION_CONFLICT')

    const result = await client.customize.publish({ id: saved.id, notes: '白天浅色' })
    expect(result.problem).toBeNull()
    expect(result.scheme).toMatchObject({ publishedVersion: 1, dirty: false })
    const release = await client.release.get({ id: result.release?.id as string })
    expect(release.status).toBe('ready')
    expect(release.notes).toBe('终端外观（项目默认）v1：白天浅色')
    const { manifest, layer } = await packageOf(release.id)
    expect(manifest.terminal).toMatchObject({
      theme: 'light',
      brandColor: '#2B5F92',
      idleHomeSeconds: 90,
      themeSchedule: null,
    })
    // 只有项目层：设备层不带 terminal，终端用清单的
    expect(layer(ids.slot1).terminal).toBeUndefined()
    const rollouts = await client.rollout.list({ projectId: ids.project, releaseId: release.id })
    expect(rollouts.items.map((r) => [r.targetKind, r.targetLabel])).toEqual([['all', '全部设备']])
  })

  it('设备组层只进它成员的设备层，并自动下发到这个设备组', async () => {
    const g = await client.customize.save({
      projectId: ids.project,
      scopeKind: 'group',
      scopeId: ids.group,
      patch: { 'theme.mode': 'dark', 'idle.attractSeconds': 240 },
    })
    const result = await client.customize.publish({ id: g.id })
    expect(result.release?.notes).toBe('终端外观（设备组「室内组」）v1')
    const { manifest, layer } = await packageOf(result.release?.id as string)
    expect(manifest.terminal.theme).toBe('light')
    const one = layer(ids.slot1)
    const two = layer(ids.slot2)
    expect(one.terminal).toBeUndefined()
    expect(two.terminal).toMatchObject({
      theme: 'dark',
      idleAttractSeconds: 240,
      idleHomeSeconds: 90,
    })
    expect(pickTerminal(manifest, one).theme).toBe('light')
    expect((pickTerminal(manifest, two) as PackageTerminalConfig).brandColor).toBe('#2B5F92')
    const rollouts = await client.rollout.list({
      projectId: ids.project,
      releaseId: result.release?.id as string,
    })
    expect(rollouts.items.map((r) => r.targetLabel)).toEqual(['设备组「室内组」'])
  })

  it('发布历史与放弃草稿', async () => {
    const o = await client.customize.overview({ projectId: ids.project })
    const project = o.schemes.find((s) => s.scopeKind === 'project')
    expect(project).toBeDefined()
    const versions = await client.customize.versions({ id: project?.id as string })
    expect(versions.items.map((v) => [v.version, v.notes, v.releaseSeq])).toEqual([
      [1, '白天浅色', 1],
    ])

    await client.customize.save({
      projectId: ids.project,
      scopeKind: 'project',
      templateId: 'large-access',
      patch: { 'idle.homeSeconds': 45 },
    })
    const back = await client.customize.discard({ id: project?.id as string })
    expect(back).toMatchObject({ templateId: 'day-light', dirty: false })
    expect(back.draft).toEqual({ 'idle.homeSeconds': 90, 'theme.brandColor': '#2B5F92' })
  })

  it('越租户：接口读不到项目，库里 RLS 也看不到这些行', async () => {
    const error = await other.customize.overview({ projectId: ids.project }).catch((e) => e)
    expect(toUserFacingError(error).key).toBe('PROJECT_NOT_FOUND')
    const rows = await withTenant(db, OTHER, (tx) =>
      tx.select({ n: sql<number>`count(*)::int` }).from(terminalCustomizations),
    )
    expect(rows[0]?.n).toBe(0)
    const mine = await withTenant(db, TENANT, (tx) =>
      tx.select({ n: sql<number>`count(*)::int` }).from(terminalCustomizations),
    )
    expect(mine[0]?.n).toBe(2)
  })
})
