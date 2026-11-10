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
import { ContentImporter } from '../src/modules/content/importer.pg.js'
import { PgAssetRepository } from '../src/modules/content/repository.pg.js'
import { ContentService } from '../src/modules/content/texts.pg.js'
import { MediaLibrary } from '../src/modules/media/library.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { SpaceEditor } from '../src/modules/space/editor.pg.js'
import { PoiEditor } from '../src/modules/space/poi-editor.pg.js'
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000d1'
const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

/**
 * 批量导入验收样本集（第六件任务 D7）：缺表头、表头乱写、重名多义、Word 段落式、
 * 带图片的压缩包、类型列、预览落位、标准模板。合并单元格样本在 content.pg.test.ts 已覆盖。
 * 表里的名称与介绍都是测试文本（中性描述），不是真实地点资料。
 */
describe.skipIf(!hasTestDatabase())('批量导入验收样本集（PostgreSQL + SDK）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let client: ZhijingClient
  const ids = {} as Record<'project' | 'space' | 'view', string>

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'import_samples' })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
      TENANT,
      'd1',
      'd1',
    ])
    ids.project = (
      await admin.query<{ id: string }>(
        `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '导入样本园区', 'IS', 'active', 'park', '{zh-Hans}') returning id`,
        [TENANT],
      )
    ).rows[0]?.id as string
    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const assets = new PgAssetRepository(db)
    const projects = new PgProjectRepository(db)
    const spaces = new PgSpaceRepository(db, assets)
    const storage = new MemoryObjectStorage()
    const editor = new SpaceEditor({ db, storage, assets, spaces, projects })
    const content = new ContentService({ db, projects })
    const media = new MediaLibrary({ db, storage, content })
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
    const space = await client.space.create({
      projectId: ids.project,
      kind: 'area',
      name: { zh: '样本园区' },
    })
    ids.space = space.id
    ids.view = (
      await client.poi.create({
        spaceId: space.id,
        name: { zh: '观景台' },
        pixel: { x: 300, y: 100 },
      })
    ).id
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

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

  it('样本一：缺表头——按内容认出名称列与介绍列，导入后自动摘简介', async () => {
    const names = [
      '南门广场',
      '湖心亭',
      '纪念碑',
      '临水长廊',
      '山腰凉亭',
      '竹林小径',
      '临溪茶室',
      '东山门',
      '西山门',
      '半山腰茶亭',
      '山脚驿站',
      '云端索道站',
    ]
    const file = await xlsxFile(names.map((n) => [n, body(n)]))
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    expect(batch.sourceKind).toBe('sheet')
    const fields = batch.columns.map((c) => c.field)
    expect(fields).toContain('title')
    expect(fields).toContain('body')
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items).toHaveLength(12)
    // 都是新点位（未匹配）：B01——中文行语种置信 0.75（中档）不落红，整批是黄（建议看）；
    // 不给绿（绿只给能直接过的行），必须人点「新建」才入库
    expect(rows.items.every((r) => r.diff === 'unmatched' && r.band === 'yellow')).toBe(true)
    await client.contentImport.resolve({
      id: batch.id,
      items: rows.items.map((r) => ({ rowId: r.id, resolution: 'create' as const })),
    })
    const result = await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    expect(result.newPois).toBe(12)
    expect(result.summariesDerived).toBe(12)
    const one = (
      await admin.query<{ summary: string }>(
        `select t.summary from poi_texts t join pois p on p.id = t.poi_id
          where p.project_id = $1 and p.name->>'zh' = '湖心亭' and t.deleted_at is null`,
        [ids.project],
      )
    ).rows[0]
    expect(one?.summary).toContain('湖心亭的介绍')
  }, 60_000)

  it('样本二：表头乱写——同义词认列，类型列入库并顺手建类型', async () => {
    const file = await xlsxFile([
      ['景点名', '详细说明', '类别'],
      ['山门牌坊', body('山门牌坊'), '景点'],
      ['问询处', body('问询处'), '服务'],
    ])
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    expect(batch.columns.map((c) => c.field)).toEqual(['title', 'body', 'type'])
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items[0]?.typeName).toBe('景点')
    await client.contentImport.resolve({
      id: batch.id,
      items: rows.items.map((r) => ({ rowId: r.id, resolution: 'create' as const })),
    })
    const result = await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    expect(result.newPois).toBe(2)
    // 项目没有预置类型：两个类型名都顺手建好
    expect(result.typesCreated).toBe(2)
    const types = await client.poi.types({ projectId: ids.project })
    expect(types.items.map((t) => t.name.zh).sort()).toEqual(['景点', '服务'])
    const poi = (
      await admin.query<{ type_name: string }>(
        `select ty.name->>'zh' as type_name from pois p join poi_types ty on ty.id = p.type_id
          where p.project_id = $1 and p.name->>'zh' = '问询处'`,
        [ids.project],
      )
    ).rows[0]
    expect(poi?.type_name).toBe('服务')
  }, 60_000)

  it('样本三：重名多义——同名两点位不自动配，人工选定后才更新选中的那个', async () => {
    const a = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '同心亭' },
      pixel: { x: 10, y: 10 },
    })
    const b = await client.poi.create({
      spaceId: ids.space,
      name: { zh: '同心亭' },
      pixel: { x: 20, y: 20 },
    })
    const file = await xlsxFile([
      ['名称', '介绍'],
      ['同心亭', body('同心亭')],
    ])
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items).toHaveLength(1)
    expect(rows.items[0]?.diff).toBe('conflict')
    expect(rows.items[0]?.conflictReason).toBe('ambiguous_match')
    expect(rows.items[0]?.candidates).toHaveLength(2)
    expect(rows.items[0]?.band).toBe('red')
    await client.contentImport.resolve({
      id: batch.id,
      items: [{ rowId: rows.items[0]?.id as string, poiId: b.id, resolution: 'apply' as const }],
    })
    const result = await client.contentImport.apply({ id: batch.id })
    expect(result.created + result.updated).toBe(1)
    const countFor = async (poiId: string) =>
      (
        await admin.query<{ n: string }>(
          'select count(*) as n from poi_texts where poi_id = $1 and deleted_at is null',
          [poiId],
        )
      ).rows[0]?.n
    expect(await countFor(b.id)).toBe('1')
    expect(await countFor(a.id)).toBe('0')
  }, 60_000)

  it('样本四：Word 段落式——标题+段落切分点位', async () => {
    const zip = new JSZip()
    zip.file(
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    )
    zip.file(
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    )
    const para = (text: string, heading = false) =>
      `<w:p>${heading ? '<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' : ''}<w:r><w:t>${text}</w:t></w:r></w:p>`
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${para('临湖茶室', true)}${para(body('临湖茶室'))}${para('山顶钟楼', true)}${para(body('山顶钟楼'))}</w:body></w:document>`,
    )
    const buf = await zip.generateAsync({ type: 'uint8array' })
    const file = new File([buf as Uint8Array<ArrayBuffer>], '导览稿.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    expect(batch.sourceKind).toBe('document')
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items.map((r) => r.after.title).sort()).toEqual(['临湖茶室', '山顶钟楼'])
    // B01：Word 里的中文新行同样是黄，不是红
    expect(rows.items.every((r) => r.band === 'yellow')).toBe(true)
    await client.contentImport.resolve({
      id: batch.id,
      items: rows.items.map((r) => ({ rowId: r.id, resolution: 'create' as const })),
    })
    const result = await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    expect(result.newPois).toBe(2)
  }, 60_000)

  it('样本五：带图片的压缩包——图片按文件名配到点位并挂上', async () => {
    const xlsx = await xlsxFile([
      ['名称', '介绍'],
      ['观景台', body('观景台')],
    ])
    const zip = new JSZip()
    zip.file('点位介绍.xlsx', new Uint8Array(await xlsx.arrayBuffer()))
    zip.file('观景台-1.png', Buffer.from(PNG_1PX, 'base64'))
    zip.file('不存在的点位-1.png', Buffer.from(PNG_1PX, 'base64'))
    const buf = await zip.generateAsync({ type: 'uint8array' })
    const file = new File([buf as Uint8Array<ArrayBuffer>], '点位包.zip', {
      type: 'application/zip',
    })
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    expect(batch.sourceKind).toBe('zip')
    expect(batch.mediaFiles).toEqual([
      {
        fileName: '不存在的点位-1.png',
        poiName: '不存在的点位',
        matched: false,
        unsupported: false,
      },
      { fileName: '观景台-1.png', poiName: '观景台', matched: true, unsupported: false },
    ])
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(rows.items[0]?.mediaFiles).toEqual(['观景台-1.png'])
    const result = await client.contentImport.apply({ id: batch.id })
    expect(result.mediaAttached).toBe(1)
    const attached = await admin.query<{ role: string }>(
      'select role from poi_media where poi_id = $1',
      [ids.view],
    )
    expect(attached.rows).toEqual([{ role: 'cover' }])
  }, 60_000)

  it('样本六：预览落位——place 后入库的点位直接落位', async () => {
    const file = await xlsxFile([
      ['名称', '介绍'],
      ['落位亭', body('落位亭')],
    ])
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    const rows = await client.contentImport.rows({ id: batch.id })
    const row = rows.items[0]
    expect(row?.pixel).toBeNull()
    await client.contentImport.place({
      id: batch.id,
      items: [{ rowId: row?.id as string, pixel: { x: 640, y: 480 } }],
    })
    const after = await client.contentImport.rows({ id: batch.id })
    expect(after.items[0]?.pixel).toEqual({ x: 640, y: 480 })
    await client.contentImport.resolve({
      id: batch.id,
      items: [{ rowId: row?.id as string, resolution: 'create' as const }],
    })
    await client.contentImport.apply({ id: batch.id, spaceId: ids.space })
    const placed = (
      await admin.query<{ placed: boolean; x: number; y: number }>(
        `select placed, x, y from pois where project_id = $1 and name->>'zh' = '落位亭'`,
        [ids.project],
      )
    ).rows[0]
    expect(placed).toEqual({ placed: true, x: 640, y: 480 })
  }, 60_000)

  it('标准模板：表头齐全且不含坐标列', async () => {
    const t = await client.contentImport.template({ projectId: ids.project })
    expect(t.fileName).toContain('模板')
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(Buffer.from(t.base64, 'base64') as never)
    const ws = wb.worksheets[0]
    const headers: string[] = []
    ws?.getRow(1).eachCell((c) => headers.push(String(c.value)))
    expect(headers).toEqual([
      '编号',
      '名称',
      '英文名称',
      '别名',
      '类型',
      '简介',
      '介绍',
      '英文介绍',
      '讲解稿',
    ])
    expect(headers.some((h) => /坐标|经纬/.test(h))).toBe(false)
  }, 60_000)
})
