import type { AddressInfo } from 'node:net'
import { projectSchema } from '@zhijing/contract'
import { createDatabase, createPool, PgIdempotencyStore } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, toUserFacingError, type ZhijingClient } from '@zhijing/sdk'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { PgProjectCopyService } from '../src/modules/project/copy.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000f1'
const USER = '019a5d00-0000-7000-8000-0000000000f9'
const OTHER_USER = '019a5d00-0000-7000-8000-0000000000f8'
const SHA = 'a'.repeat(64)
const TEXT_HASH = 'b'.repeat(64)

describe.skipIf(!hasTestDatabase())('项目复制（PostgreSQL + SDK）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let baseUrl: string
  let client: ZhijingClient
  let principal = createPrincipal({ userId: USER, tenantId: TENANT })
  let db: ReturnType<typeof createDatabase>
  const ids = {} as Record<
    | 'project'
    | 'asset'
    | 'parentSpace'
    | 'childSpace'
    | 'basemapVersion'
    | 'type'
    | 'media'
    | 'poi'
    | 'text'
    | 'alias'
    | 'playback'
    | 'poiMedia'
    | 'route'
    | 'network'
    | 'slot'
    | 'device'
    | 'nodePoi'
    | 'nodeSlot'
    | 'edge'
    | 'release'
    | 'audit'
    | 'copied',
    string
  >

  const one = async (text: string, values: unknown[] = []) =>
    (await admin.query<{ id: string }>(text, values)).rows[0]?.id as string
  const count = async (text: string, values: unknown[] = []) =>
    Number((await admin.query<{ n: string }>(text, values)).rows[0]?.n ?? '0')

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
      TENANT,
      '复制测试单位',
      'copy-e2e',
    ])
    for (const [id, email] of [
      [USER, 'copy@example.test'],
      [OTHER_USER, 'other@example.test'],
    ])
      await admin.query(`insert into users (id, display_name, email) values ($1, '复制员', $2)`, [
        id,
        email,
      ])

    ids.project = await one(
      `insert into projects (tenant_id, name, code, status, kind, address, languages, center, created_by, short_name)
       values ($1, '韶山红色记忆城', 'SRC', 'active', 'scenic', '湖南省韶山市', '{zh,en}',
         'SRID=4326;POINT(112.52 27.9)', $2, '韶山') returning id`,
      [TENANT, USER],
    )
    ids.asset = await one(
      `insert into assets (tenant_id, sha256, storage_key, content_type, byte_size, original_name)
       values ($1, $2, 't/f1/a.png', 'image/png', 3, 'map.png') returning id`,
      [TENANT, SHA],
    )
    ids.parentSpace = await one(
      `insert into spaces (tenant_id, project_id, kind, name, sort, basemap_asset_id, basemap_width, basemap_height)
       values ($1, $2, 'area', '{"zh":"主园区"}', 10, $3, 400, 200) returning id`,
      [TENANT, ids.project, ids.asset],
    )
    ids.childSpace = await one(
      `insert into spaces (tenant_id, project_id, parent_id, kind, name, sort)
       values ($1, $2, $3, 'building', '{"zh":"纪念馆"}', 20) returning id`,
      [TENANT, ids.project, ids.parentSpace],
    )
    ids.basemapVersion = await one(
      `insert into basemap_versions
         (tenant_id, project_id, space_id, seq, source_asset_id, width, height, max_level, zoom_offset, status, progress)
       values ($1, $2, $3, 1, $4, 400, 200, 4, 0, 'ready', 1) returning id`,
      [TENANT, ids.project, ids.parentSpace, ids.asset],
    )
    await admin.query(`update spaces set basemap_version_id = $1 where id = $2`, [
      ids.basemapVersion,
      ids.parentSpace,
    ])
    await admin.query(
      `insert into project_languages (tenant_id, project_id, lang, enabled, is_default, sort, display_name)
       values ($1, $2, 'zh', true, true, 10, '中文'), ($1, $2, 'en', true, false, 20, 'English')`,
      [TENANT, ids.project],
    )
    ids.type = await one(
      `insert into poi_types (tenant_id, project_id, name, sort, icon_key)
       values ($1, $2, '{"zh":"景点"}', 10, 'ic_poi_scenic') returning id`,
      [TENANT, ids.project],
    )
    ids.media = await one(
      `insert into media_assets (tenant_id, project_id, kind, asset_id, sha256, title, created_by)
       values ($1, $2, 'image', $3, $4, '故居正门', $5) returning id`,
      [TENANT, ids.project, ids.asset, SHA, USER],
    )
    ids.poi = await one(
      `insert into pois (tenant_id, project_id, space_id, type_id, name, x, y, code, blocks)
       values ($1, $2, $3, $4, '{"zh":"毛泽东同志故居"}', 120, 80, 'A01',
         $5::jsonb) returning id`,
      [
        TENANT,
        ids.project,
        ids.childSpace,
        ids.type,
        JSON.stringify([{ kind: 'gallery', mediaIds: [ids.media] }]),
      ],
    )
    ids.text = await one(
      `insert into poi_texts
         (tenant_id, project_id, poi_id, lang, title, body, status, source, content_hash, script_hash, revision)
       values ($1, $2, $3, 'zh', '故居', '讲解正文', 'approved', 'manual', $4, $4, 3) returning id`,
      [TENANT, ids.project, ids.poi, TEXT_HASH],
    )
    await admin.query(
      `insert into audio_assets
         (tenant_id, project_id, poi_text_id, lang, origin, provider, voice, voice_locale,
          lexicon_hash, ssml_hash, synth_hash, format, asset_id, status, is_current)
       values ($1, $2, $3, 'zh', 'tts', 'edge', 'zh-CN-XiaoxiaoNeural', 'zh-CN',
         $4, $4, $4, 'mp3', $5, 'ready', true)`,
      [TENANT, ids.project, ids.text, TEXT_HASH, ids.asset],
    )
    ids.alias = await one(
      `insert into poi_aliases (tenant_id, project_id, poi_id, lang, alias, alias_norm)
       values ($1, $2, $3, 'zh', '故居', 'guju') returning id`,
      [TENANT, ids.project, ids.poi],
    )
    ids.playback = await one(
      `insert into poi_playback (tenant_id, project_id, poi_id, advance, image_ms)
       values ($1, $2, $3, 'manual', 8000) returning id`,
      [TENANT, ids.project, ids.poi],
    )
    ids.poiMedia = await one(
      `insert into poi_media (tenant_id, project_id, poi_id, media_id, role, sort, dwell_ms)
       values ($1, $2, $3, $4, 'cover', 10, 5000) returning id`,
      [TENANT, ids.project, ids.poi, ids.media],
    )
    ids.route = await one(
      `insert into routes (tenant_id, project_id, space_id, kind, name, points, length_px)
       values ($1, $2, $3, 'tour', '{"zh":"参观线"}', '[[10,10],[300,40]]', 290) returning id`,
      [TENANT, ids.project, ids.parentSpace],
    )
    ids.network = await one(
      `insert into route_networks (tenant_id, project_id, space_id, node_count, edge_count, saved_by)
       values ($1, $2, $3, 2, 1, $4) returning id`,
      [TENANT, ids.project, ids.parentSpace, USER],
    )
    ids.slot = await one(
      `insert into device_slots (tenant_id, project_id, space_id, name, x, y)
       values ($1, $2, $3, '东门导览屏', 20, 30) returning id`,
      [TENANT, ids.project, ids.parentSpace],
    )
    ids.device = await one(
      `insert into devices (tenant_id, project_id, space_id, name, slot_id)
       values ($1, $2, $3, '导览屏-01', $4) returning id`,
      [TENANT, ids.project, ids.parentSpace, ids.slot],
    )
    ids.nodePoi = await one(
      `insert into route_nodes (id, tenant_id, network_id, x, y, poi_id)
       values (uuidv7(), $1, $2, 120, 80, $3) returning id`,
      [TENANT, ids.network, ids.poi],
    )
    ids.nodeSlot = await one(
      `insert into route_nodes (id, tenant_id, network_id, x, y, slot_id)
       values (uuidv7(), $1, $2, 20, 30, $3) returning id`,
      [TENANT, ids.network, ids.slot],
    )
    ids.edge = await one(
      `insert into route_edges (id, tenant_id, network_id, from_node, to_node, length_px)
       values (uuidv7(), $1, $2, $3, $4, 60) returning id`,
      [TENANT, ids.network, ids.nodeSlot, ids.nodePoi],
    )
    ids.release = await one(
      `insert into releases (tenant_id, project_id, seq, status, notes)
       values ($1, $2, 1, 'failed', '源项目发布记录') returning id`,
      [TENANT, ids.project],
    )
    ids.audit = await one(
      `insert into audit_events (tenant_id, actor_user_id, action, target_type, target_id, target_label)
       values ($1, $2, 'project.updated', 'project', $3, '源项目') returning id`,
      [TENANT, USER, ids.project],
    )

    pool = createPool({ url: database.appUrl })
    db = createDatabase(pool)
    app = await buildApp({
      logger: false,
      projects: new PgProjectRepository(db),
      projectCopy: new PgProjectCopyService(db),
      idempotency: new PgIdempotencyStore(db),
      resolvePrincipal: () => principal,
    })
    await app.listen({ host: '127.0.0.1', port: 0 })
    baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
    client = createZhijingClient({ baseUrl })
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('复制成功：新项目从草稿开始，短码自动起号，结构与内容数量一致', async () => {
    const created = await client.project.copy(
      { id: ids.project, name: '韶山红色记忆城二期' },
      { context: { idempotencyKey: `copy-${Date.now()}-a` } },
    )
    ids.copied = created.id
    expect(projectSchema.parse(created)).toMatchObject({
      name: '韶山红色记忆城二期',
      code: 'SRC-2',
      status: 'draft',
      languages: ['zh', 'en'],
      shortName: null,
      tenantId: TENANT,
    })

    for (const table of [
      'spaces',
      'pois',
      'poi_types',
      'project_languages',
      'routes',
      'route_networks',
      'poi_texts',
      'audio_assets',
      'poi_aliases',
      'poi_playback',
      'poi_media',
      'media_assets',
      'basemap_versions',
    ]) {
      const source = await count(`select count(*)::text as n from ${table} where project_id = $1`, [
        ids.project,
      ])
      const copied = await count(`select count(*)::text as n from ${table} where project_id = $1`, [
        ids.copied,
      ])
      expect(copied, table).toBe(source)
      expect(source, table).toBeGreaterThan(0)
    }
  })

  it('外键全部重映射：空间父子、点位分类、媒体引用、路网节点与边、讲解文本、底图版本', async () => {
    const newParent = await one(
      `select id from spaces where project_id = $1 and parent_id is null`,
      [ids.copied],
    )
    const newChild = (
      await admin.query<{ id: string; parent_id: string }>(
        `select id, parent_id from spaces where project_id = $1 and parent_id is not null`,
        [ids.copied],
      )
    ).rows[0]
    expect(newChild?.parent_id).toBe(newParent)

    const newType = await one(`select id from poi_types where project_id = $1`, [ids.copied])
    const newPoi = (
      await admin.query<{
        id: string
        space_id: string
        type_id: string
        blocks: { mediaIds?: string[] }[]
      }>(
        `select id, space_id, type_id, blocks from pois where project_id = $1 and deleted_at is null`,
        [ids.copied],
      )
    ).rows[0]
    expect(newPoi?.type_id).toBe(newType)
    const newSpaceIds = (
      await admin.query<{ id: string }>(`select id from spaces where project_id = $1`, [ids.copied])
    ).rows.map((row) => row.id)
    expect(newSpaceIds).toContain(newPoi?.space_id)

    const newMedia = await one(`select id from media_assets where project_id = $1`, [ids.copied])
    expect(newPoi?.blocks?.[0]?.mediaIds).toEqual([newMedia])
    const linked = (
      await admin.query<{ poi_id: string; media_id: string }>(
        `select poi_id, media_id from poi_media where project_id = $1`,
        [ids.copied],
      )
    ).rows[0]
    expect(linked).toEqual({ poi_id: newPoi?.id, media_id: newMedia })

    const newText = (
      await admin.query<{ id: string; poi_id: string }>(
        `select id, poi_id from poi_texts where project_id = $1`,
        [ids.copied],
      )
    ).rows[0]
    expect(newText?.poi_id).toBe(newPoi?.id)
    const newAudio = (
      await admin.query<{ poi_text_id: string; asset_id: string }>(
        `select poi_text_id, asset_id from audio_assets where project_id = $1`,
        [ids.copied],
      )
    ).rows[0]
    expect(newAudio?.poi_text_id).toBe(newText?.id)
    expect(newAudio?.asset_id).toBe(ids.asset)

    const newNetwork = await one(`select id from route_networks where project_id = $1`, [
      ids.copied,
    ])
    const nodes = (
      await admin.query<{ id: string; poi_id: string | null; slot_id: string | null }>(
        `select id, poi_id, slot_id from route_nodes where network_id = $1`,
        [newNetwork],
      )
    ).rows
    expect(nodes).toHaveLength(2)
    expect(nodes.every((node) => node.slot_id === null)).toBe(true)
    expect(nodes.map((node) => node.poi_id)).toContain(newPoi?.id)
    const edge = (
      await admin.query<{ from_node: string; to_node: string }>(
        `select from_node, to_node from route_edges where network_id = $1`,
        [newNetwork],
      )
    ).rows[0]
    const nodeIds = nodes.map((node) => node.id)
    expect(nodeIds).toContain(edge?.from_node)
    expect(nodeIds).toContain(edge?.to_node)

    const version = (
      await admin.query<{ id: string; space_id: string; seq: number }>(
        `select id, space_id, seq from basemap_versions where project_id = $1`,
        [ids.copied],
      )
    ).rows[0]
    expect(version?.seq).toBe(1)
    const pointed = await one(
      `select basemap_version_id as id from spaces where project_id = $1 and basemap_version_id is not null`,
      [ids.copied],
    )
    expect(pointed).toBe(version?.id)
  })

  it('设备、成员、发布记录与源审计不复制；只留一条 project.copied 审计', async () => {
    expect(
      await count(`select count(*)::text as n from devices where project_id = $1`, [ids.copied]),
    ).toBe(0)
    expect(
      await count(`select count(*)::text as n from device_slots where project_id = $1`, [
        ids.copied,
      ]),
    ).toBe(0)
    expect(
      await count(`select count(*)::text as n from releases where project_id = $1`, [ids.copied]),
    ).toBe(0)
    expect(
      await count(`select count(*)::text as n from audit_events where target_id = $1`, [
        ids.copied,
      ]),
    ).toBe(1)
    const actions = (
      await admin.query<{ action: string }>(
        `select action from audit_events where target_id = $1`,
        [ids.copied],
      )
    ).rows.map((row) => row.action)
    expect(actions).toEqual(['project.copied'])
    expect(
      await count(`select count(*)::text as n from audit_events where target_id = $1`, [
        ids.project,
      ]),
    ).toBe(1)
  })

  it('同一个幂等键重复提交：只建一个项目，返回同一个结果', async () => {
    const key = `copy-${Date.now()}-b`
    const first = await client.project.copy(
      { id: ids.project, name: '幂等复制项目' },
      { context: { idempotencyKey: key } },
    )
    const second = await client.project.copy(
      { id: ids.project, name: '幂等复制项目' },
      { context: { idempotencyKey: key } },
    )
    expect(second.id).toBe(first.id)
    expect(
      await count(`select count(*)::text as n from projects where name = $1`, ['幂等复制项目']),
    ).toBe(1)
  })

  it('只有项目级权限的账号调复制 → PERMISSION_DENIED；数据范围外的源项目 → PROJECT_NOT_FOUND', async () => {
    principal = createPrincipal({
      userId: USER,
      tenantId: TENANT,
      permissions: new Set(['project.project.read', 'project.project.update', 'space.poi.read']),
    })
    const denied = await client.project
      .copy({ id: ids.project, name: '越权复制' })
      .catch((error: unknown) => error)
    expect(toUserFacingError(denied).key).toBe('PERMISSION_DENIED')

    principal = createPrincipal({
      userId: OTHER_USER,
      tenantId: TENANT,
      dataScope: { kind: 'projects', projectIds: [], regions: [] },
    })
    const hidden = await client.project
      .copy({ id: ids.project, name: '范围外复制' })
      .catch((error: unknown) => error)
    expect(toUserFacingError(hidden).key).toBe('PROJECT_NOT_FOUND')

    principal = createPrincipal({ userId: USER, tenantId: TENANT })
  })

  it('事务中途失败：整体回滚，不留下新项目与半份内容', async () => {
    await admin.query(`
      create or replace function zj_copy_fail() returns trigger language plpgsql as $$
      begin raise exception '人为中断复制'; end
      $$`)
    await admin.query(
      `create trigger zj_copy_fail before insert on poi_texts for each row execute function zj_copy_fail()`,
    )
    try {
      const failed = await client.project
        .copy({ id: ids.project, name: '应当回滚的项目' })
        .catch((error: unknown) => error)
      expect(toUserFacingError(failed).key).not.toBe('OK')
    } finally {
      await admin.query(`drop trigger if exists zj_copy_fail on poi_texts`)
      await admin.query(`drop function if exists zj_copy_fail()`)
    }
    expect(
      await count(`select count(*)::text as n from projects where name = $1`, ['应当回滚的项目']),
    ).toBe(0)
  })
})
