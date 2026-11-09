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
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { BrandService } from '../src/modules/customize/brand.pg.js'
import { CustomizeService } from '../src/modules/customize/service.pg.js'
import { mediaUsages } from '../src/modules/customize/usages.pg.js'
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
    'project' | 'space' | 'slot1' | 'slot2' | 'slot3' | 'dev1' | 'dev2' | 'group' | 'logo',
    string
  >
  let releases: ReleaseService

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
    // 待安装的设备位：还没有设备
    ids.slot3 = await one(
      `insert into device_slots (tenant_id, project_id, space_id, name, orientation, status)
       values ($1, $2, $3, '测试位 03', 'landscape', 'pending') returning id`,
      [TENANT, ids.project, ids.space],
    )
    // 素材库里一张图：左半赭石、右半石青（测试取色）
    const png = await sharp({
      create: {
        width: 400,
        height: 200,
        channels: 4,
        background: { r: 138, g: 90, b: 46, alpha: 1 },
      },
    })
      .composite([
        {
          input: await sharp({
            create: {
              width: 200,
              height: 200,
              channels: 4,
              background: { r: 47, g: 91, b: 136, alpha: 1 },
            },
          })
            .png()
            .toBuffer(),
          left: 200,
          top: 0,
        },
      ])
      .png()
      .toBuffer()
    const pngSha = sha256Hex(png)
    const pngKey = `t/${TENANT}/sha256/${pngSha.slice(0, 2)}/${pngSha}.png`
    await storage.put(pngKey, png, { contentType: 'image/png' })
    const pngAsset = await one(
      `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size) values ($1, $2, $3, 'image/png', $4) returning id`,
      [TENANT, pngSha, pngKey, png.length],
    )
    ids.logo = await one(
      `insert into media_assets (tenant_id, project_id, kind, asset_id, sha256, title, width, height)
       values ($1, $2, 'image', $3, $4, '测试文本：标志', 400, 200) returning id`,
      [TENANT, ids.project, pngAsset, pngSha],
    )

    pool = createPool({ url: database.appUrl })
    db = createDatabase(pool)
    const fleet = new DeviceFleetService({ db, signer: DeviceTokenSigner.ephemeral('t1') })
    const downloads = new DownloadSigner('test-secret', 'http://placeholder')
    releases = new ReleaseService({
      db,
      storage,
      fleet,
      downloads,
      signingKey: privateKeyFromSeed(SEED),
      enqueueBuild: (job) => releases.build(job.tenantId, job.releaseId),
    })
    const customize = new CustomizeService({ db, releases })
    const brand = new BrandService({ db, storage })
    const make = async (tenantId: string) => {
      const instance = await buildApp({
        logger: false,
        deviceFleet: fleet,
        releases,
        customize,
        brand,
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

  it('总览列出全部设备位：待安装的也在，带设备类型与状态', async () => {
    const o = await client.customize.overview({ projectId: ids.project })
    expect(o.slots.map((x) => [x.name, x.state, x.deviceName])).toEqual([
      ['测试位 01', 'offline', '测试终端 01'],
      ['测试位 02', 'offline', '测试终端 02'],
      ['测试位 03', 'pending', null],
    ])
    expect(o.slots[1]?.groupIds).toEqual([ids.group])
    expect(o.deviceTypes).toHaveLength(1)
    expect(o.deviceTypes[0]?.slotCount).toBe(3)
  })

  it('未激活的设备位也能定制：只进它的设备层，激活后对账就拿到（自动加入全部设备下发）', async () => {
    const s3 = await client.customize.save({
      projectId: ids.project,
      scopeKind: 'slot',
      scopeId: ids.slot3,
      patch: { 'layout.landscape': 'list' },
    })
    expect(s3).toMatchObject({ scopeKind: 'slot', scopeId: ids.slot3, scopeLabel: '测试位 03' })
    const result = await client.customize.publish({ id: s3.id })
    expect(result.delivery).toEqual([
      { slotId: ids.slot3, slotName: '测试位 03', state: 'on_activate' },
    ])
    const { layer } = await packageOf(result.release?.id as string)
    expect(layer(ids.slot3).terminal?.layoutLandscape).toBe('list')
    expect(layer(ids.slot1).terminal).toBeUndefined()
    const rollouts = await client.rollout.list({
      projectId: ids.project,
      releaseId: result.release?.id as string,
    })
    expect(rollouts.items.map((r) => r.targetKind)).toEqual(['all'])
    // 激活：设备位上装了一台新设备，第一次对账就加入这次下发
    const dev3 = (
      await admin.query<{ id: string }>(
        `insert into devices (tenant_id, project_id, name, slot_id) values ($1, $2, '测试终端 03', $3) returning id`,
        [TENANT, ids.project, ids.slot3],
      )
    ).rows[0]?.id as string
    const desired = await releases.desiredFor(TENANT, dev3, null, 'boot')
    expect(desired.releaseId).toBe(result.release?.id)
    await admin.query('delete from devices where id = $1', [dev3])
  })

  it('设备类型层：同类型的设备位都继承，单台再覆盖', async () => {
    const o = await client.customize.overview({ projectId: ids.project })
    const typeId = o.deviceTypes[0]?.id as string
    const t = await client.customize.save({
      projectId: ids.project,
      scopeKind: 'device_type',
      scopeId: typeId,
      patch: { 'theme.fontScale': 'large' },
    })
    const result = await client.customize.publish({ id: t.id })
    expect(result.release?.notes).toMatch(/^终端外观（设备类型「.+」）v1$/)
    expect(result.delivery.map((d) => d.state)).toEqual([
      'on_reconnect',
      'on_reconnect',
      'on_activate',
    ])
    const { layer } = await packageOf(result.release?.id as string)
    expect(layer(ids.slot1).terminal?.fontScale).toBe('large')
    expect(layer(ids.slot3).terminal).toMatchObject({ fontScale: 'large', layoutLandscape: 'list' })
  })

  it('批量应用到多台设备位：只生成一个版本，待机播放带上素材文件', async () => {
    const playlist = {
      items: [
        {
          id: 'img1',
          kind: 'image',
          mediaId: ids.logo,
          poiId: null,
          seconds: 6,
          transition: 'fade',
        },
      ],
      periods: [],
    }
    const before = (await client.release.list({ projectId: ids.project })).items.length
    const r = await client.customize.applyToSlots({
      projectId: ids.project,
      slotIds: [ids.slot1, ids.slot3],
      patch: { 'standby.enabled': true, 'standby.idleSeconds': 30, 'standby.playlist': playlist },
      notes: '测试文本：待机',
    })
    expect(r.problem).toBeNull()
    expect(r.schemes.map((x) => x.scopeLabel)).toEqual(['测试位 01', '测试位 03'])
    expect(r.schemes.every((x) => x.publishedVersion >= 1 && !x.dirty)).toBe(true)
    expect(r.delivery.map((d) => d.state)).toEqual(['on_reconnect', 'on_activate'])
    expect((await client.release.list({ projectId: ids.project })).items.length).toBe(before + 1)
    const { layer } = await packageOf(r.release?.id as string)
    const standby = layer(ids.slot1).terminal?.standby
    expect(standby?.idleSeconds).toBe(30)
    expect(standby?.items[0]).toMatchObject({ kind: 'image', durationMs: 6000 })
    expect(standby?.items[0]?.file).toMatch(/^blobs\/[0-9a-f]{64}\.png$/)
    // 设备位 03 自己的单台覆盖保留
    expect(layer(ids.slot3).terminal?.layoutLandscape).toBe('list')
    expect(layer(ids.slot2).terminal?.standby).toBeUndefined()

    const empty = await client.customize
      .applyToSlots({
        projectId: ids.project,
        slotIds: [ids.slot2],
        patch: { 'standby.enabled': true },
      })
      .catch((e) => e)
    expect(toUserFacingError(empty).key).toBe('CUSTOMIZE_INVALID')
    expect((empty.data as { issues: { message: string }[] }).issues[0]?.message).toContain(
      '测试位 02',
    )
  })

  it('项目品牌：Logo 自动生成顶栏与屏保尺寸、取色；品牌色对比度不够拒收；随清单 brand 下发；素材显示引用处', async () => {
    const b = await client.brand.setLogo({
      projectId: ids.project,
      variant: 'horizontalLight',
      mediaId: ids.logo,
    })
    expect(b.logos.horizontalLight).toMatchObject({ width: 400, height: 200 })
    expect(b.logos.horizontalLight?.topbar).toMatchObject({ height: 96, width: 192 })
    expect(b.logos.horizontalLight?.screensaver).toMatchObject({ width: 400, height: 200 })
    expect(b.logoColors).toEqual(expect.arrayContaining(['#8A5A2E', '#2F5B88']))
    const low = await client.brand
      .save({ projectId: ids.project, brandColor: '#E8A33D', welcome: [] })
      .catch((e) => e)
    expect(toUserFacingError(low).key).toBe('CUSTOMIZE_INVALID')
    const saved = await client.brand.save({
      projectId: ids.project,
      brandColor: '#2f5b88',
      welcome: [{ lang: 'zh-Hans', text: '测试文本：欢迎' }],
      expectedVersion: b.version,
    })
    expect(saved.brandColor).toBe('#2F5B88')
    const release = await client.release.create({ projectId: ids.project, notes: '' })
    const { manifest } = await packageOf(release.id)
    expect(manifest.brand?.logos.horizontalLight?.topbarFile).toMatch(/^blobs\//)
    expect(manifest.brand?.logos.squareDark).toBeNull()
    expect(manifest.brand?.welcome).toEqual([{ lang: 'zh-Hans', text: '测试文本：欢迎' }])
    const usages = await withTenant(db, TENANT, (tx) => mediaUsages(tx, ids.logo))
    expect(usages).toEqual([
      { kind: 'brand', label: '横版 Logo · 浅底' },
      { kind: 'standby', label: '待机播放 · 测试位 01' },
      { kind: 'standby', label: '待机播放 · 测试位 03' },
    ])
  })

  it('平台自建模板：进总览列表（有效覆盖 = 基底 ⊕ 自建）、项目层可选可发布；不存在或已停用的拒收', async () => {
    const ownId = (
      await admin.query<{ id: string }>(
        `insert into platform_templates (name, description, base_template_id, patch, status)
         values ('迎客松', '测试文本：自建模板', 'day-light', $1, 'active') returning id`,
        [JSON.stringify({ 'layout.portrait': 'list', 'theme.fontScale': 'large' })],
      )
    ).rows[0]?.id as string
    const overview = await client.customize.overview({ projectId: ids.project })
    const own = overview.templates.find((t) => t.id === ownId)
    expect(own?.name).toBe('迎客松')
    // 基底 day-light（浅色、双向地图）被自建覆盖改掉竖屏布局与字号
    expect(own?.patch).toEqual({
      'theme.mode': 'light',
      'layout.portrait': 'list',
      'layout.landscape': 'map',
      'theme.fontScale': 'large',
    })

    const projectScheme = overview.schemes.find((s) => s.scopeKind === 'project')
    const saved = await client.customize.save({
      projectId: ids.project,
      scopeKind: 'project',
      templateId: ownId,
      patch: {},
      expectedVersion: projectScheme?.version ?? 0,
    })
    expect(saved.templateId).toBe(ownId)
    const published = await client.customize.publish({ id: saved.id, notes: '自建模板' })
    expect(published.problem).toBeNull()
    expect(published.scheme).toMatchObject({ publishedTemplateId: ownId, dirty: false })
    const { manifest } = await packageOf(published.release?.id as string)
    expect(manifest.terminal).toMatchObject({
      theme: 'light',
      layoutPortrait: 'list',
      fontScale: 'large',
    })

    // 不存在的模板 ID：契约放行 UUID 形状，服务端按不存在拒收
    const freshVersion = async () =>
      (await client.customize.overview({ projectId: ids.project })).schemes.find(
        (s) => s.scopeKind === 'project',
      )?.version ?? 0
    const ghost = await client.customize
      .save({
        projectId: ids.project,
        scopeKind: 'project',
        templateId: '019a5d00-0000-7000-8000-0000000000ff',
        patch: {},
        expectedVersion: await freshVersion(),
      })
      .catch((e) => e)
    expect(toUserFacingError(ghost).key).toBe('CUSTOMIZE_INVALID')

    // 停用后不能再新选（已发布的引用不受影响，仍按原模板解析）
    await admin.query(`update platform_templates set status = 'disabled' where id = $1`, [ownId])
    const otherId = (
      await admin.query<{ id: string }>(
        `insert into platform_templates (name, description, base_template_id, patch, status)
         values ('停用样例', '测试文本：从未选用的停用模板', 'map-dark', '{}', 'disabled') returning id`,
      )
    ).rows[0]?.id as string
    const disabled = await client.customize
      .save({
        projectId: ids.project,
        scopeKind: 'project',
        templateId: otherId,
        patch: {},
        expectedVersion: await freshVersion(),
      })
      .catch((e) => e)
    expect(toUserFacingError(disabled).key).toBe('CUSTOMIZE_INVALID')
    const after = await client.customize.overview({ projectId: ids.project })
    expect(after.templates.some((t) => t.id === ownId)).toBe(false)
    expect(after.schemes.find((s) => s.scopeKind === 'project')?.publishedTemplateId).toBe(ownId)

    // 沿用已停用的模板只改覆盖项：照常能存、能再发布（不逼着先换模板）
    const kept = await client.customize.save({
      projectId: ids.project,
      scopeKind: 'project',
      templateId: ownId,
      patch: { 'theme.fontScale': 'standard' },
      expectedVersion: await freshVersion(),
    })
    expect(kept.templateId).toBe(ownId)
    const again = await client.customize.publish({ id: kept.id, notes: '沿用停用模板' })
    expect(again.problem).toBeNull()
    expect(again.scheme).toMatchObject({ publishedTemplateId: ownId, dirty: false })
  })
})
