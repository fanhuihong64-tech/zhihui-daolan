import type { AddressInfo } from 'node:net'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import ExcelJS from 'exceljs'
import type { FastifyInstance } from 'fastify'
import JSZip from 'jszip'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { ContentImporter, rowConfidence } from '../src/modules/content/importer.pg.js'
import { PgAssetRepository } from '../src/modules/content/repository.pg.js'
import { ContentService } from '../src/modules/content/texts.pg.js'
import { MediaLibrary } from '../src/modules/media/library.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { SpaceEditor } from '../src/modules/space/editor.pg.js'
import { PoiEditor } from '../src/modules/space/poi-editor.pg.js'
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000d9'
const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
// 假 mp3 字节（只验挂接与计数，不做真实音频解码）
const MP3_BYTES = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x21, 0x76])

/**
 * 批量导入阶段一返工样本（R05/R06/R07/R08/R09/R14/R15/R16/R32 导入侧；第二轮 B01/B04/B11）：
 * 文件内重复、撤销完整性与先校验、红必改拦截、行内改名改类型、压缩包音频挂讲解、
 * 自动翻译说明、模板示例行、导入建类型审计；中文新行不落红、重复行跳过/合并/选行、
 * wav/m4a 格式不支持如实计数。
 */
describe.skipIf(!hasTestDatabase())('批量导入返工样本（PostgreSQL + SDK）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let client: ZhijingClient
  let dbRef: ReturnType<typeof createDatabase>
  let storageRef: MemoryObjectStorage
  let projectsRef: PgProjectRepository
  let mediaRef: MediaLibrary
  const ids = {} as Record<'project' | 'projectI18n' | 'space' | 'spaceI18n', string>

  async function makeProject(name: string, code: string, languages: string) {
    return (
      await admin.query<{ id: string }>(
        `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, $2, $3, 'active', 'park', $4) returning id`,
        [TENANT, name, code, languages],
      )
    ).rows[0]?.id as string
  }

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'import_rework' })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
      TENANT,
      'd9',
      'd9',
    ])
    ids.project = await makeProject('返工样本园区', 'RW', '{zh-Hans}')
    ids.projectI18n = await makeProject('返工双语园区', 'RW2', '{zh-Hans,en}')
    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    dbRef = db
    const assets = new PgAssetRepository(db)
    const projects = new PgProjectRepository(db)
    projectsRef = projects
    const spaces = new PgSpaceRepository(db, assets)
    const storage = new MemoryObjectStorage()
    storageRef = storage
    const editor = new SpaceEditor({ db, storage, assets, spaces, projects })
    const content = new ContentService({ db, projects })
    const media = new MediaLibrary({ db, storage, content })
    mediaRef = media
    const importer = new ContentImporter({ db, storage, content, media })
    app = await buildApp({
      logger: false,
      projects,
      spaces,
      spaceEditor: editor,
      poiEditor: new PoiEditor({ db, assets, spaces: editor }),
      content,
      importer,
      media,
      assets,
      storage,
      resolvePrincipal: () =>
        createPrincipal({ userId: null as never, tenantId: TENANT, stepUpAt: new Date() }),
    })
    await app.listen({ host: '127.0.0.1', port: 0 })
    client = createZhijingClient({
      baseUrl: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`,
    })
    ids.space = (
      await client.space.create({ projectId: ids.project, kind: 'area', name: { zh: '样本园区' } })
    ).id
    ids.spaceI18n = (
      await client.space.create({
        projectId: ids.projectI18n,
        kind: 'area',
        name: { zh: '双语园区' },
      })
    ).id
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  }, 60_000)

  async function xlsxFile(rows: string[][], name = 'intro.xlsx'): Promise<File> {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('介绍')
    for (const r of rows) ws.addRow(r)
    const buf = await wb.xlsx.writeBuffer()
    return new File([buf as ArrayBuffer], name, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
  }

  const body = (name: string) =>
    `测试文本：${name}的介绍写在这里，包含位置、历史与游览提示，文字足够长，用来和名称列区分开。`

  const count = async (sql: string, params: unknown[]) =>
    Number((await admin.query<{ n: string }>(sql, params)).rows[0]?.n ?? 0)

  it('R08 逻辑：未匹配新行未决是黄、选新建转黄上沿、歧义与未决冲突是红、已决冲突脱红', () => {
    const unit = {
      lang: 'zh-Hans',
      langConfidence: 1,
      names: ['某点位'],
      fields: { title: '某点位', summary: '', body: '正文', script: '' },
    }
    expect(
      rowConfidence(
        unit,
        { poiId: null, method: null, score: 0, ambiguous: false },
        {
          diff: 'unmatched',
          resolution: null,
        },
      ),
    ).toBeGreaterThanOrEqual(60)
    expect(
      rowConfidence(
        unit,
        { poiId: null, method: null, score: 0, ambiguous: false },
        {
          diff: 'unmatched',
          resolution: 'create',
        },
      ),
    ).toBeGreaterThanOrEqual(80)
    expect(
      rowConfidence(
        unit,
        { poiId: null, method: null, score: 0, ambiguous: true },
        {
          diff: 'conflict',
          resolution: null,
        },
      ),
    ).toBeLessThan(60)
    expect(
      rowConfidence(
        unit,
        { poiId: 'x', method: 'name', score: 1, ambiguous: false },
        {
          diff: 'conflict',
          resolution: 'keep',
        },
      ),
    ).toBeGreaterThanOrEqual(60)
  })

  it('R05 文件内重复：两行同名未匹配，第二行标重复冲突，处理前 apply 被红行拦下，只建一个', async () => {
    const file = await xlsxFile([
      ['名称', '介绍'],
      ['新建的花房', body('新建的花房')],
      ['新建的花房', body('新建的花房二号说明')],
    ])
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items).toHaveLength(2)
    expect(rows.items[0]?.diff).toBe('unmatched')
    expect(rows.items[1]?.diff).toBe('conflict')
    expect(rows.items[1]?.conflictReason).toBe('duplicate_in_file')
    expect(rows.items[1]?.band).toBe('red')
    // R08：还有未处理红行时后端 apply 直接拒绝
    await expect(
      client.contentImport.apply({ id: batch.id, spaceId: ids.space }),
    ).rejects.toMatchObject({ code: 'IMPORT_HAS_UNRESOLVED_RED' })
    await client.contentImport.resolve({
      id: batch.id,
      items: [
        { rowId: rows.items[0]?.id as string, resolution: 'create' },
        { rowId: rows.items[1]?.id as string, resolution: 'skip' },
      ],
    })
    const after = await client.contentImport.rows({ id: batch.id })
    expect(after.items[1]?.band).not.toBe('red')
    const result = await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    expect(result.newPois).toBe(1)
    expect(
      await count(
        `select count(*) as n from pois where project_id = $1 and name->>'zh' = '新建的花房' and deleted_at is null`,
        [ids.project],
      ),
    ).toBe(1)
  }, 60_000)

  it('B01 逻辑：名称齐全的未决中文新行语种中档（0.75）保黄不落红，低档（0.5）才进红', () => {
    const unit = {
      lang: 'zh-Hans',
      langConfidence: 0.75,
      names: ['某点位'],
      fields: { title: '某点位', summary: '', body: '正文', script: '' },
    }
    const mid = rowConfidence(
      unit,
      { poiId: null, method: null, score: 0, ambiguous: false },
      { diff: 'unmatched', resolution: null },
    )
    expect(mid).toBeGreaterThanOrEqual(60)
    expect(mid).toBeLessThan(85)
    const low = rowConfidence(
      { ...unit, langConfidence: 0.5 },
      { poiId: null, method: null, score: 0, ambiguous: false },
      { diff: 'unmatched', resolution: null },
    )
    expect(low).toBeLessThan(60)
  })

  it('B04 未匹配重复：重复组信息透出，第二行可合并到主行、只建一个点位且内容并入', async () => {
    const file = await xlsxFile([
      ['名称', '介绍'],
      ['归雁楼', body('归雁楼甲版')],
      ['归雁楼', body('归雁楼乙版')],
    ])
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items).toHaveLength(2)
    const first = rows.items[0] as (typeof rows.items)[number]
    const second = rows.items[1] as (typeof rows.items)[number]
    // 重复组信息：哪个名字重复、组内全部行号、主行是谁，两行都透出
    expect(first.duplicate).toEqual({
      kind: 'unmatched',
      name: '归雁楼',
      rowNos: [first.rowNo, second.rowNo],
      primaryRowNo: first.rowNo,
      isPrimary: true,
    })
    expect(second.duplicate).toEqual({
      kind: 'unmatched',
      name: '归雁楼',
      rowNos: [first.rowNo, second.rowNo],
      primaryRowNo: first.rowNo,
      isPrimary: false,
    })
    expect(second.band).toBe('red')
    await expect(
      client.contentImport.apply({ id: batch.id, spaceId: ids.space }),
    ).rejects.toMatchObject({ code: 'IMPORT_HAS_UNRESOLVED_RED' })
    await client.contentImport.resolve({
      id: batch.id,
      items: [
        { rowId: first.id, resolution: 'create' },
        { rowId: second.id, resolution: 'merge' },
      ],
    })
    const after = await client.contentImport.rows({ id: batch.id })
    expect(after.items[1]?.resolution).toBe('merge')
    expect(after.items[1]?.band).not.toBe('red')
    const result = await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    expect(result.newPois).toBe(1)
    expect(
      await count(
        `select count(*) as n from pois where project_id = $1 and name->>'zh' = '归雁楼' and deleted_at is null`,
        [ids.project],
      ),
    ).toBe(1)
    // 合并语义：两行内容都写进主行点位，同语种按行序以后一行（乙版）为准
    const text = (
      await admin.query<{ body: string }>(
        `select t.body from poi_texts t join pois p on p.id = t.poi_id
          where p.project_id = $1 and p.name->>'zh' = '归雁楼' and t.deleted_at is null`,
        [ids.project],
      )
    ).rows[0]
    expect(text?.body).toContain('归雁楼乙版')
  }, 60_000)

  it('B04 已匹配重复：三行同点位同语种全红未决，选定一行后其余自动跳过、按所选行入库', async () => {
    const poi = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '望湖亭' },
      pixel: { x: 50, y: 50 },
    })
    const file = await xlsxFile([
      ['名称', '介绍'],
      ['望湖亭', body('望湖亭甲版')],
      ['望湖亭', body('望湖亭乙版')],
      ['望湖亭', body('望湖亭丙版')],
    ])
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items).toHaveLength(3)
    for (const r of rows.items) {
      expect(r.diff).toBe('conflict')
      expect(r.conflictReason).toBe('duplicate_in_file')
      expect(r.resolution).toBeNull()
      expect(r.band).toBe('red')
      expect(r.duplicate?.kind).toBe('matched')
      expect(r.duplicate?.name).toBe('望湖亭')
      expect(r.duplicate?.rowNos).toEqual(rows.items.map((x) => x.rowNo))
    }
    // 未选定不许放行：不再静默用最后一行覆盖
    await expect(
      client.contentImport.apply({ id: batch.id, spaceId: ids.space }),
    ).rejects.toMatchObject({ code: 'IMPORT_HAS_UNRESOLVED_RED' })
    const chosen = rows.items[1] as (typeof rows.items)[number]
    await client.contentImport.resolve({
      id: batch.id,
      items: [{ rowId: chosen.id, resolution: 'apply' }],
    })
    const after = await client.contentImport.rows({ id: batch.id })
    const chosenAfter = after.items.find((r) => r.id === chosen.id)
    expect(chosenAfter?.resolution).toBe('apply')
    expect(chosenAfter?.diff).toBe('new')
    expect(chosenAfter?.band).not.toBe('red')
    for (const r of after.items.filter((r) => r.id !== chosen.id)) {
      expect(r.resolution).toBe('skip')
      expect(r.band).not.toBe('red')
    }
    const result = await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    expect(result.created).toBe(1)
    const texts = await admin.query<{ body: string }>(
      `select body from poi_texts where poi_id = $1 and deleted_at is null`,
      [poi.id],
    )
    expect(texts.rows).toHaveLength(1)
    expect(texts.rows[0]?.body).toContain('望湖亭乙版')
  }, 60_000)

  it('B04 回归：已删点位的残留文本不污染匹配索引，同名活点位精确命中、内容不写进已删点位', async () => {
    const ghost = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '孤儿亭' },
      pixel: { x: 60, y: 60 },
    })
    const seed = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '介绍'],
        ['孤儿亭', body('孤儿亭旧版')],
      ]),
    })
    await client.contentImport.apply({ id: seed.id, spaceId: ids.space })
    const ghostTexts = await admin.query<{ n: string }>(
      `select count(*)::text as n from poi_texts where poi_id = $1 and deleted_at is null`,
      [ghost.id],
    )
    expect(Number(ghostTexts.rows[0]?.n)).toBe(1)
    // C08 后产品删除同事务级联软删文本：删完点位，其文本已软删、不再是活孤儿
    const fresh = await client.poi.get({ id: ghost.id })
    await client.poi.delete({ id: ghost.id, expectedVersion: fresh.version })
    const live = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '孤儿亭' },
      pixel: { x: 70, y: 70 },
    })
    const batch = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '介绍'],
        ['孤儿亭', body('孤儿亭新版')],
      ]),
    })
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items).toHaveLength(1)
    const row = rows.items[0] as (typeof rows.items)[number]
    expect(row.conflictReason).not.toBe('ambiguous_match')
    expect(row.band).not.toBe('red')
    expect(row.match?.poiId).toBe(live.id)
    expect(row.candidates.map((c) => c.poiId)).not.toContain(ghost.id)
    await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    const liveTexts = await admin.query<{ body: string }>(
      `select body from poi_texts where poi_id = $1 and deleted_at is null`,
      [live.id],
    )
    expect(liveTexts.rows).toHaveLength(1)
    expect(liveTexts.rows[0]?.body).toContain('孤儿亭新版')
    const ghostAfter = await admin.query<{ body: string; deleted_at: Date | null }>(
      `select body, deleted_at from poi_texts where poi_id = $1`,
      [ghost.id],
    )
    expect(ghostAfter.rows).toHaveLength(1)
    expect(ghostAfter.rows[0]?.body).toContain('孤儿亭旧版')
    // 已随点位级联软删（C08），且内容没有被新导入改写
    expect(ghostAfter.rows[0]?.deleted_at).not.toBeNull()
  }, 60_000)

  it('C04 别名命中入库：只更新正文，不改点位名与既有标题', async () => {
    const poi = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '听雨楼' },
      pixel: { x: 80, y: 80 },
    })
    const seed = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '介绍'],
        ['听雨楼', body('听雨楼种子版')],
      ]),
    })
    await client.contentImport.apply({ id: seed.id, spaceId: ids.space })
    await admin.query(
      `insert into poi_aliases (tenant_id, project_id, poi_id, alias, alias_norm)
       values ($1, $2, $3, '雨楼', '雨楼')`,
      [TENANT, ids.project, poi.id],
    )
    const batch = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '介绍'],
        ['雨楼', body('雨楼新版正文')],
      ]),
    })
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items).toHaveLength(1)
    expect(rows.items[0]?.match?.poiId).toBe(poi.id)
    expect(rows.items[0]?.match?.method).toBe('alias')
    await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    const texts = await admin.query<{ title: string; body: string }>(
      `select title, body from poi_texts where poi_id = $1 and deleted_at is null`,
      [poi.id],
    )
    expect(texts.rows).toHaveLength(1)
    expect(texts.rows[0]?.title).toBe('听雨楼')
    expect(texts.rows[0]?.body).toContain('雨楼新版正文')
    const name = await admin.query<{ zh: string }>(
      `select name ->> 'zh' as zh from pois where id = $1`,
      [poi.id],
    )
    expect(name.rows[0]?.zh).toBe('听雨楼')
  }, 60_000)

  it('C04 模糊命中入库：只更新正文，不改点位名与既有标题', async () => {
    const poi = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '青云山庄游客服务中心' },
      pixel: { x: 90, y: 90 },
    })
    const seed = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '介绍'],
        ['青云山庄游客服务中心', body('青云山庄游客服务中心种子版')],
      ]),
    })
    await client.contentImport.apply({ id: seed.id, spaceId: ids.space })
    const batch = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '介绍'],
        ['青云山庄游客服务中心前', body('服务中心前新版正文')],
      ]),
    })
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items).toHaveLength(1)
    expect(rows.items[0]?.match?.poiId).toBe(poi.id)
    expect(rows.items[0]?.match?.method).toBe('fuzzy')
    await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    const texts = await admin.query<{ title: string; body: string }>(
      `select title, body from poi_texts where poi_id = $1 and deleted_at is null`,
      [poi.id],
    )
    expect(texts.rows).toHaveLength(1)
    expect(texts.rows[0]?.title).toBe('青云山庄游客服务中心')
    expect(texts.rows[0]?.body).toContain('服务中心前新版正文')
    const name = await admin.query<{ zh: string }>(
      `select name ->> 'zh' as zh from pois where id = $1`,
      [poi.id],
    )
    expect(name.rows[0]?.zh).toBe('青云山庄游客服务中心')
  }, 60_000)

  it('C04 回归链：别名行入库后，再传同名两行仍精确命中成重复组、不变歧义', async () => {
    const poi = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '临江阁' },
      pixel: { x: 100, y: 100 },
    })
    const seed = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '介绍'],
        ['临江阁', body('临江阁种子版')],
      ]),
    })
    await client.contentImport.apply({ id: seed.id, spaceId: ids.space })
    await admin.query(
      `insert into poi_aliases (tenant_id, project_id, poi_id, alias, alias_norm)
       values ($1, $2, $3, '江阁', '江阁')`,
      [TENANT, ids.project, poi.id],
    )
    const aliasBatch = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '介绍'],
        ['江阁', body('江阁别名行正文')],
      ]),
    })
    await client.contentImport.apply({ id: aliasBatch.id, spaceId: ids.space })
    const name = await admin.query<{ zh: string }>(
      `select name ->> 'zh' as zh from pois where id = $1`,
      [poi.id],
    )
    expect(name.rows[0]?.zh).toBe('临江阁')
    const batch = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '介绍'],
        ['临江阁', body('临江阁甲版')],
        ['临江阁', body('临江阁乙版')],
      ]),
    })
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items).toHaveLength(2)
    for (const r of rows.items) {
      expect(r.conflictReason).toBe('duplicate_in_file')
      expect(r.duplicate?.kind).toBe('matched')
      expect(r.match?.poiId).toBe(poi.id)
    }
  }, 60_000)

  it('C04 补洞：无文本点位被别名命中，新建文本标题用点位名（不留空标题）', async () => {
    const poi = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '揽月台' },
      pixel: { x: 110, y: 110 },
    })
    // 不种任何文本（模拟 POST /v1/pois 建完就没写过内容的点位），只给别名
    await admin.query(
      `insert into poi_aliases (tenant_id, project_id, poi_id, alias, alias_norm)
       values ($1, $2, $3, '月台', '月台')`,
      [TENANT, ids.project, poi.id],
    )
    const batch = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '介绍'],
        ['月台', body('月台别名行正文')],
      ]),
    })
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items).toHaveLength(1)
    expect(rows.items[0]?.match?.poiId).toBe(poi.id)
    expect(rows.items[0]?.match?.method).toBe('alias')
    await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    const texts = await admin.query<{ title: string; body: string }>(
      `select title, body from poi_texts where poi_id = $1 and deleted_at is null`,
      [poi.id],
    )
    expect(texts.rows).toHaveLength(1)
    // 没有既有标题可保留时，用点位名作标题，不落成空标题
    expect(texts.rows[0]?.title).toBe('揽月台')
    expect(texts.rows[0]?.body).toContain('月台别名行正文')
    const name = await admin.query<{ zh: string }>(
      `select name ->> 'zh' as zh from pois where id = $1`,
      [poi.id],
    )
    expect(name.rows[0]?.zh).toBe('揽月台')
  }, 60_000)

  it('C04 补洞：无文本点位被模糊命中，新建文本标题用点位名（不留空标题）', async () => {
    const poi = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '碧波潭游客服务中心' },
      pixel: { x: 120, y: 120 },
    })
    const batch = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '介绍'],
        ['碧波潭游客服务中心前', body('碧波潭模糊行正文')],
      ]),
    })
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items).toHaveLength(1)
    expect(rows.items[0]?.match?.poiId).toBe(poi.id)
    expect(rows.items[0]?.match?.method).toBe('fuzzy')
    await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    const texts = await admin.query<{ title: string; body: string }>(
      `select title, body from poi_texts where poi_id = $1 and deleted_at is null`,
      [poi.id],
    )
    expect(texts.rows).toHaveLength(1)
    expect(texts.rows[0]?.title).toBe('碧波潭游客服务中心')
    expect(texts.rows[0]?.body).toContain('碧波潭模糊行正文')
    const name = await admin.query<{ zh: string }>(
      `select name ->> 'zh' as zh from pois where id = $1`,
      [poi.id],
    )
    expect(name.rows[0]?.zh).toBe('碧波潭游客服务中心')
  }, 60_000)

  it('B11 压缩包 wav/m4a 音频：清单标格式不支持，入库未挂计数如实、不静默丢弃', async () => {
    const xlsx = await xlsxFile([
      ['名称', '介绍'],
      ['听涛榭', body('听涛榭')],
    ])
    const zip = new JSZip()
    zip.file('intro.xlsx', new Uint8Array(await xlsx.arrayBuffer()))
    zip.file('听涛榭-讲解.wav', new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00]))
    zip.file('听涛榭-讲解.m4a', new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]))
    const zipBuf = await zip.generateAsync({ type: 'uint8array' })
    const batch = await client.contentImport.upload({
      projectId: ids.project,
      file: new File([zipBuf as Uint8Array<ArrayBuffer>], '音频包wav.zip', {
        type: 'application/zip',
      }),
    })
    // 清单阶段就标格式不支持：名字配上了也不能当「已配上」
    expect(batch.mediaFiles).toHaveLength(2)
    expect(batch.mediaFiles.map((m) => m.fileName).sort()).toEqual([
      '听涛榭-讲解.m4a',
      '听涛榭-讲解.wav',
    ])
    expect(batch.mediaFiles.every((m) => m.matched && m.unsupported)).toBe(true)
    const rows = await client.contentImport.rows({ id: batch.id })
    // B01：zip 里的中文新行也是黄，不是红
    expect(rows.items[0]?.band).toBe('yellow')
    await client.contentImport.resolve({
      id: batch.id,
      items: [{ rowId: rows.items[0]?.id as string, resolution: 'create' }],
    })
    const result = await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    expect(result.newPois).toBe(1)
    expect(result.mediaAttached).toBe(0)
    expect(result.mediaUnsupported).toBe(2)
    expect(
      await count(
        `select count(*) as n from audio_assets a
          join poi_texts t on t.id = a.poi_text_id join pois p on p.id = t.poi_id
          where p.project_id = $1 and p.name->>'zh' = '听涛榭' and a.deleted_at is null`,
        [ids.project],
      ),
    ).toBe(0)
  }, 60_000)

  it('R06 撤销完整：预览落位的新点位也删、本批新建类型无引用才删、计数如实（R32 导入建类型审计）', async () => {
    const poisBefore = await count(
      `select count(*) as n from pois where project_id = $1 and deleted_at is null`,
      [ids.project],
    )
    const typesBefore = await count(
      `select count(*) as n from poi_types where project_id = $1 and deleted_at is null`,
      [ids.project],
    )
    const file = await xlsxFile([
      ['名称', '类型', '介绍'],
      ['撤销亭', '临时类型甲', body('撤销亭')],
    ])
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    const rows = await client.contentImport.rows({ id: batch.id })
    const row = rows.items[0] as (typeof rows.items)[number]
    // 预览步落位：撤销时不能因为 placed=true 就漏删
    await client.contentImport.place({
      id: batch.id,
      items: [{ rowId: row.id, pixel: { x: 320, y: 240 } }],
    })
    await client.contentImport.resolve({
      id: batch.id,
      items: [{ rowId: row.id, resolution: 'create' }],
    })
    const result = await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    expect(result.newPois).toBe(1)
    expect(result.typesCreated).toBe(1)
    // R32：导入顺手建的类型也要有审计，来源标 import
    expect(
      await count(
        `select count(*) as n from audit_events where action = 'poi_type.created' and after->>'source' = 'import'`,
        [],
      ),
    ).toBeGreaterThanOrEqual(1)
    const undone = await client.contentImport.undo({ id: batch.id })
    expect(undone.removedPois).toBe(1)
    expect(undone.removedTypes).toBe(1)
    expect(
      await count(`select count(*) as n from pois where project_id = $1 and deleted_at is null`, [
        ids.project,
      ]),
    ).toBe(poisBefore)
    expect(
      await count(
        `select count(*) as n from poi_types where project_id = $1 and deleted_at is null`,
        [ids.project],
      ),
    ).toBe(typesBefore)
  }, 60_000)

  it('R07 撤销被拒不摘媒体：A(zip) 后导入 B，撤销 A 得 409 且 A 挂的媒体不变', async () => {
    const xlsx = await xlsxFile([
      ['名称', '介绍'],
      ['临江阁', body('临江阁')],
    ])
    const zip = new JSZip()
    zip.file('intro.xlsx', new Uint8Array(await xlsx.arrayBuffer()))
    zip.file('临江阁-1.png', Buffer.from(PNG_1PX, 'base64'))
    const zipBuf = await zip.generateAsync({ type: 'uint8array' })
    const batchA = await client.contentImport.upload({
      projectId: ids.project,
      file: new File([zipBuf as Uint8Array<ArrayBuffer>], '点位包.zip', {
        type: 'application/zip',
      }),
    })
    const rowsA = await client.contentImport.rows({ id: batchA.id })
    await client.contentImport.resolve({
      id: batchA.id,
      items: [{ rowId: rowsA.items[0]?.id as string, resolution: 'create' }],
    })
    const resultA = await client.contentImport.apply({ id: batchA.id, spaceId: ids.space })
    expect(resultA.mediaAttached).toBe(1)
    const mediaOfA = () =>
      count(
        `select count(*) as n from poi_media m join pois p on p.id = m.poi_id
          where p.project_id = $1 and p.name->>'zh' = '临江阁'`,
        [ids.project],
      )
    expect(await mediaOfA()).toBe(1)
    // 再导入一批 B：A 不再是最近一批，撤销 A 应先被拒绝、且不许先摘媒体
    const batchB = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '介绍'],
        ['望江台', body('望江台')],
      ]),
    })
    const rowsB = await client.contentImport.rows({ id: batchB.id })
    await client.contentImport.resolve({
      id: batchB.id,
      items: [{ rowId: rowsB.items[0]?.id as string, resolution: 'create' }],
    })
    await client.contentImport.apply({ id: batchB.id, spaceId: ids.space })
    await expect(client.contentImport.undo({ id: batchA.id })).rejects.toMatchObject({
      code: 'IMPORT_UNDO_UNAVAILABLE',
    })
    expect(await mediaOfA()).toBe(1)
  }, 60_000)

  it('R14 压缩包音频：文件名剥掉「讲解」再配点位，音频挂成讲解音频，撤销时一并撤', async () => {
    const xlsx = await xlsxFile([
      ['名称', '介绍'],
      ['桂香园', body('桂香园')],
    ])
    const zip = new JSZip()
    zip.file('intro.xlsx', new Uint8Array(await xlsx.arrayBuffer()))
    zip.file('桂香园-讲解.mp3', MP3_BYTES)
    const zipBuf = await zip.generateAsync({ type: 'uint8array' })
    const batch = await client.contentImport.upload({
      projectId: ids.project,
      file: new File([zipBuf as Uint8Array<ArrayBuffer>], '音频包.zip', {
        type: 'application/zip',
      }),
    })
    expect(batch.mediaFiles).toEqual([
      { fileName: '桂香园-讲解.mp3', poiName: '桂香园', matched: true, unsupported: false },
    ])
    const rows = await client.contentImport.rows({ id: batch.id })
    await client.contentImport.resolve({
      id: batch.id,
      items: [{ rowId: rows.items[0]?.id as string, resolution: 'create' }],
    })
    const result = await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    expect(result.mediaAttached).toBe(1)
    const audioOf = () =>
      count(
        `select count(*) as n from audio_assets a
          join poi_texts t on t.id = a.poi_text_id join pois p on p.id = t.poi_id
          where p.project_id = $1 and p.name->>'zh' = '桂香园' and a.origin = 'human' and a.deleted_at is null`,
        [ids.project],
      )
    expect(await audioOf()).toBe(1)
    await client.contentImport.undo({ id: batch.id })
    expect(await audioOf()).toBe(0)
  }, 60_000)

  it('R15 自动翻译：没接翻译引擎时不报错、排队 0 条且结果写明原因', async () => {
    const file = await xlsxFile([
      ['名称', '介绍'],
      ['听涛轩', body('听涛轩')],
    ])
    const batch = await client.contentImport.upload({ projectId: ids.projectI18n, file })
    const rows = await client.contentImport.rows({ id: batch.id })
    await client.contentImport.resolve({
      id: batch.id,
      items: [{ rowId: rows.items[0]?.id as string, resolution: 'create' }],
    })
    const result = await client.contentImport.apply({ id: batch.id, spaceId: ids.spaceI18n })
    expect(result.newPois).toBe(1)
    expect(result.translationsQueued).toBe(0)
    expect(result.translationNote).toContain('未接入')
  }, 60_000)

  it('R15 自动翻译：接了本地引擎时自动生成译稿并落库', async () => {
    const content = new ContentService({
      db: dbRef,
      projects: projectsRef,
      mt: {
        id: 'local-fake',
        translate: async (texts: string[]) => texts.map((t) => `EN: ${t}`),
      },
    })
    const importer = new ContentImporter({
      db: dbRef,
      storage: storageRef,
      content,
      media: mediaRef,
    })
    const actor = { tenantId: TENANT, userId: null, scope: undefined }
    const file = await xlsxFile([
      ['名称', '介绍'],
      ['译稿亭', body('译稿亭')],
    ])
    const batch = await importer.upload(actor, {
      projectId: ids.projectI18n,
      file,
      encoding: 'auto',
    })
    const rows = await importer.rows(actor, { id: batch.id })
    await importer.resolve(actor, {
      id: batch.id,
      items: [{ rowId: rows[0]?.id as string, resolution: 'create' }],
    })
    const result = await importer.apply(actor, { id: batch.id, spaceId: ids.spaceI18n })
    expect(result.translationsQueued).toBe(1)
    expect(
      await count(
        `select count(*) as n from poi_texts t join pois p on p.id = t.poi_id
          where p.project_id = $1 and p.name->>'zh' = '译稿亭' and t.lang = 'en' and t.deleted_at is null`,
        [ids.projectI18n],
      ),
    ).toBe(1)
  }, 60_000)

  it('R16 标准模板：原样上传可导入 0 行，示例不建点位不建「服务」类型', async () => {
    const t = await client.contentImport.template({ projectId: ids.project })
    expect(t.fileName).toBe('点位导入模板.xlsx')
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(Buffer.from(t.base64, 'base64') as never)
    expect(wb.worksheets.map((w) => w.name)).toContain('说明')
    const file = new File([Buffer.from(t.base64, 'base64')], '点位导入模板.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items).toHaveLength(0)
    expect(batch.stats.rows).toBe(0)
    expect(
      await count(
        `select count(*) as n from pois where project_id = $1 and name->>'zh' like '示例%'`,
        [ids.project],
      ),
    ).toBe(0)
  }, 60_000)

  it('R09 行内改名/改类型：resolve 持久化新名与类型，apply 按新值建点位', async () => {
    const file = await xlsxFile([
      ['名称', '类型', '介绍'],
      ['错别字亭', '展厅', body('错别字亭')],
    ])
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items).toHaveLength(1)
    const row = rows.items[0] as (typeof rows.items)[number]
    await client.contentImport.resolve({
      id: batch.id,
      items: [{ rowId: row.id, title: '  正名亭  ', typeName: '纪念馆' }],
    })
    const after = await client.contentImport.rows({ id: batch.id })
    expect(after.items[0]?.after.title).toBe('正名亭')
    expect(after.items[0]?.typeName).toBe('纪念馆')
    await client.contentImport.resolve({
      id: batch.id,
      items: [{ rowId: row.id, resolution: 'create' }],
    })
    const result = await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    expect(result.newPois).toBe(1)
    expect(
      await count(
        `select count(*) as n from pois p join poi_types t on t.id = p.type_id
          where p.project_id = $1 and p.name->>'zh' = '正名亭' and t.name->>'zh' = '纪念馆'`,
        [ids.project],
      ),
    ).toBe(1)
  }, 60_000)

  it('R16：点位已有简介、导入行只更新正文 → 「自动摘了简介」不计数，简介原样保留', async () => {
    const poi = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '听涛轩' },
      pixel: { x: 130, y: 130 },
    })
    // 种子批次：显式给简介 + 正文（简介不是摘的）
    const seed = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '简介', '介绍'],
        ['听涛轩', '轩临水岸，听涛声入耳。', body('听涛轩旧正文')],
      ]),
    })
    const seedResult = await client.contentImport.apply({ id: seed.id, spaceId: ids.space })
    expect(seedResult.summariesDerived).toBe(0)
    // 第二批：只更新正文、不给简介 —— 旧口径会把这行算成「自动摘了简介」
    const batch = await client.contentImport.upload({
      projectId: ids.project,
      file: await xlsxFile([
        ['名称', '介绍'],
        ['听涛轩', body('听涛轩新正文')],
      ]),
    })
    const result = await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    expect(result.updated).toBe(1)
    expect(result.summariesDerived).toBe(0)
    const texts = await admin.query<{ summary: string; body: string }>(
      `select summary, body from poi_texts where poi_id = $1 and deleted_at is null`,
      [poi.id],
    )
    expect(texts.rows).toHaveLength(1)
    expect(texts.rows[0]?.summary).toBe('轩临水岸，听涛声入耳。')
    expect(texts.rows[0]?.body).toContain('听涛轩新正文')
  }, 60_000)
})
