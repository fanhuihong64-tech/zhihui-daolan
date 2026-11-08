import { createHash } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { guideAnswerSchema, knowledgeEntrySchema, type PoiIconKey } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, toUserFacingError, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import JSZip from 'jszip'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { PgAssetRepository } from '../src/modules/content/repository.pg.js'
import type { EmbeddingProvider } from '../src/modules/knowledge/embedding.js'
import { KnowledgeService } from '../src/modules/knowledge/service.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { SpaceEditor } from '../src/modules/space/editor.pg.js'
import { PoiEditor } from '../src/modules/space/poi-editor.pg.js'
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'
import { RouteNetworkEditor } from '../src/modules/space/route-network.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000f1'
const OTHER = '019a5d00-0000-7000-8000-0000000000f2'
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

/** 最小的带文字层 PDF（Helvetica，一页一行英文测试文本） */
function tinyPdf(text: string): Uint8Array {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objs.forEach((o, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}

async function tinyDocx(paragraphs: { text: string; style?: string }[]): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
  )
  const body = paragraphs
    .map(
      (p) =>
        `<w:p>${p.style ? `<w:pPr><w:pStyle w:val="${p.style}"/></w:pPr>` : ''}<w:r><w:t>${p.text}</w:t></w:r></w:p>`,
    )
    .join('')
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  )
  return zip.generateAsync({ type: 'uint8array' })
}

/** 假的嵌入提供方：按字符计数生成 8 维向量（只测向量链路是否接通，不代表语义） */
const fakeEmbedding: EmbeddingProvider = {
  id: 'fake',
  model: 'fake-8d',
  dim: 8,
  async embed(texts) {
    return texts.map((t) => {
      const v = new Array<number>(8).fill(0)
      for (const ch of t) {
        const k = (ch.codePointAt(0) ?? 0) % 8
        v[k] = (v[k] ?? 0) + 1
      }
      const n = Math.hypot(...v) || 1
      return v.map((x) => x / n)
    })
  },
}

/**
 * 知识库（M2 I5）：FAQ、文档切块（txt / md / docx / pdf）、点位内容同步、混合检索、导览问答、RLS 与越租户。
 * 构造的测试园区（不是任何真实景区）：点位名用中性示例名，内容一律是标注过的测试文本。
 *   V(游客中心) ─ S(设备位) ─ A ─ T1(东侧厕所)
 *                             │
 *                             B ─ T2(西侧厕所) ─ M(示例纪念馆)
 */
describe.skipIf(!hasTestDatabase())('知识库与导览问答（PostgreSQL + SDK）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let otherApp: FastifyInstance
  let vecApp: FastifyInstance
  let client: ZhijingClient
  let other: ZhijingClient
  let vec: ZhijingClient
  const ids = {} as Record<'project' | 'space' | 'slot' | 'v' | 't1' | 't2' | 'm' | 'faq', string>

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    for (const [id, slug] of [
      [TENANT, 'f1'],
      [OTHER, 'f2'],
    ])
      await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
        id,
        slug,
        slug,
      ])
    ids.project = (
      await admin.query<{ id: string }>(
        `insert into projects (tenant_id, name, code, status, kind) values ($1, '样例园区', 'KB', 'active', 'park') returning id`,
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
    const routeNetwork = new RouteNetworkEditor({ db, spaces: editor })
    const make = async (tenantId: string, embedding: EmbeddingProvider | null = null) => {
      const instance = await buildApp({
        logger: false,
        projects,
        spaces,
        spaceEditor: editor,
        poiEditor: new PoiEditor({ db, assets, spaces: editor }),
        routeNetwork,
        knowledge: new KnowledgeService({ db, storage, projects, routes: routeNetwork, embedding }),
        assets,
        storage,
        resolvePrincipal: () => createPrincipal({ userId: null as never, tenantId }),
      })
      await instance.listen({ host: '127.0.0.1', port: 0 })
      const url = `http://127.0.0.1:${(instance.server.address() as AddressInfo).port}`
      return { instance, client: createZhijingClient({ baseUrl: url }) }
    }
    ;({ instance: app, client } = await make(TENANT))
    ;({ instance: otherApp, client: other } = await make(OTHER))
    ;({ instance: vecApp, client: vec } = await make(TENANT, fakeEmbedding))

    const space = await client.space.create({
      projectId: ids.project,
      kind: 'area',
      name: { zh: '测试园区' },
    })
    const geo = await client.space.setGeoref({
      id: space.id,
      expectedVersion: space.version,
      controlPoints: [
        { pixel: { x: 0, y: 0 }, geo: { lng: 112.5, lat: 27.9 } },
        {
          pixel: { x: 1000, y: 0 },
          geo: { lng: 112.5 + 1000 / (111_320 * Math.cos((27.9 * Math.PI) / 180)), lat: 27.9 },
        },
      ],
    })
    ids.space = geo.id
    const poi = async (
      zh: string,
      en: string,
      iconKey: PoiIconKey,
      x: number,
      y: number,
      aliases?: string[],
    ) =>
      (
        await client.poi.create({
          spaceId: space.id,
          name: { zh, en },
          pixel: { x, y },
          iconKey,
          ...(aliases ? { aliases } : {}),
        })
      ).id
    ids.v = await poi('游客中心', 'Visitor Center', 'ic_poi_visitor_center', 0, 100)
    ids.t1 = await poi('东侧厕所', 'East Restroom', 'ic_poi_toilet', 300, 100)
    ids.t2 = await poi('西侧厕所', 'West Restroom', 'ic_poi_toilet', 300, 400)
    ids.m = await poi('示例纪念馆', 'Sample Memorial Hall', 'ic_poi_memorial', 500, 400, ['纪念馆'])
    ids.slot = (
      await admin.query<{ id: string }>(
        `insert into device_slots (tenant_id, project_id, space_id, name, x, y, status) values ($1, $2, $3, '测试设备位', 100, 100, 'active') returning id`,
        [TENANT, ids.project, space.id],
      )
    ).rows[0]?.id as string
    const n = Object.fromEntries(
      ['S', 'A', 'B', 'V', 'T1', 'T2', 'M'].map((k) => [k, uuidv7()]),
    ) as Record<string, string>
    const node = (
      id: string,
      x: number,
      y: number,
      extra: { poiId?: string; slotId?: string } = {},
    ) => ({
      id,
      x,
      y,
      poiId: extra.poiId ?? null,
      slotId: extra.slotId ?? null,
    })
    const walk = { kind: 'walkway' as const, accessible: true, oneway: false, openHours: null }
    const edge = (a: string, b: string) => ({ id: uuidv7(), from: a, to: b, ...walk })
    await client.routeNetwork.save({
      spaceId: space.id,
      expectedVersion: 0,
      nodes: [
        node(n.S as string, 100, 100, { slotId: ids.slot }),
        node(n.A as string, 200, 100),
        node(n.B as string, 200, 400),
        node(n.V as string, 0, 100, { poiId: ids.v }),
        node(n.T1 as string, 300, 100, { poiId: ids.t1 }),
        node(n.T2 as string, 300, 400, { poiId: ids.t2 }),
        node(n.M as string, 500, 400, { poiId: ids.m }),
      ],
      edges: [
        edge(n.V as string, n.S as string),
        edge(n.S as string, n.A as string),
        edge(n.A as string, n.T1 as string),
        edge(n.A as string, n.B as string),
        edge(n.B as string, n.T2 as string),
        edge(n.T2 as string, n.M as string),
      ],
    })
    // 点位多语言内容（测试文本）
    const text = async (poiId: string, lang: string, title: string, body: string) =>
      admin.query(
        `insert into poi_texts (tenant_id, project_id, poi_id, lang, title, body, content_hash, script_hash)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [TENANT, ids.project, poiId, lang, title, body, sha(`${title}${body}`), sha(body)],
      )
    await text(
      ids.m,
      'zh-Hans',
      '示例纪念馆',
      '测试文本：这是示例纪念馆的介绍，只用于检查知识库同步与问答。',
    )
    await text(ids.m, 'ja', 'サンプル記念館', 'テスト用の文章：サンプル記念館の紹介です。')
    await text(ids.v, 'zh-Hans', '游客中心', '测试文本：游客中心提供问询服务的示例说明。')
  }, 90_000)

  afterAll(async () => {
    await app?.close()
    await otherApp?.close()
    await vecApp?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('同步点位内容：按哈希比对，第二次没有变化；改了内容变成待同步', async () => {
    expect(await client.knowledge.syncStatus({ projectId: ids.project })).toMatchObject({
      pois: 2,
      synced: 0,
      missing: 2,
    })
    expect(await client.knowledge.sync({ projectId: ids.project })).toEqual({
      created: 2,
      updated: 0,
      removed: 0,
      unchanged: 0,
    })
    expect(await client.knowledge.sync({ projectId: ids.project })).toMatchObject({
      created: 0,
      unchanged: 2,
    })
    const list = await client.knowledge.list({ projectId: ids.project, kind: 'poi' })
    expect(list.items).toHaveLength(2)
    const memorial = list.items.find((e) => e.sourcePoiId === ids.m)
    knowledgeEntrySchema.parse(memorial)
    expect(memorial).toMatchObject({
      title: '示例纪念馆',
      syncState: 'synced',
      chunkCount: 2,
      embeddedCount: 0,
    })
    const detail = await client.knowledge.get({ id: memorial?.id as string })
    expect(detail.chunks.map((c) => c.lang).sort()).toEqual(['ja', 'zh-Hans'])

    await admin.query(
      `update poi_texts set body = body || '（改过）', content_hash = $1 where poi_id = $2 and lang = 'ja'`,
      [sha('changed'), ids.m],
    )
    expect(await client.knowledge.syncStatus({ projectId: ids.project })).toMatchObject({
      stale: 1,
      synced: 1,
    })
    expect((await client.knowledge.get({ id: memorial?.id as string })).syncState).toBe('stale')
    expect(await client.knowledge.sync({ projectId: ids.project })).toMatchObject({ updated: 1 })
    const after = await client.knowledge.get({ id: memorial?.id as string })
    expect(after).toMatchObject({ syncState: 'synced', revision: 2 })
    const revs = await admin.query(`select revision from knowledge_revisions where entry_id = $1`, [
      memorial?.id,
    ])
    expect(revs.rows).toEqual([{ revision: 1 }])
  })

  it('点位条目不能手改内容、不能删，只能改标签与停用', async () => {
    const entry = (await client.knowledge.list({ projectId: ids.project, kind: 'poi' })).items[0]
    const edit = await client.knowledge
      .update({ id: entry?.id as string, expectedVersion: entry?.version as number, body: '改写' })
      .catch((x) => x)
    expect(toUserFacingError(edit).key).toBe('KNOWLEDGE_ENTRY_MANAGED')
    const del = await client.knowledge.delete({ id: entry?.id as string }).catch((x) => x)
    expect(toUserFacingError(del).key).toBe('KNOWLEDGE_ENTRY_MANAGED')
    const tagged = await client.knowledge.update({
      id: entry?.id as string,
      expectedVersion: entry?.version as number,
      tags: ['测试'],
    })
    expect(tagged.tags).toEqual(['测试'])
  })

  it('FAQ：新建、检索命中带高亮、修改加修订号、版本冲突、停用后不参与检索', async () => {
    const faq = await client.knowledge.createFaq({
      projectId: ids.project,
      title: '示例 FAQ：宠物（测试文本）',
      question: '可以带宠物吗\n能带狗进园吗',
      body: '测试文本：园区能不能带宠物，请以现场规定为准。',
      tags: ['示例'],
    })
    ids.faq = faq.id
    expect(faq).toMatchObject({ kind: 'faq', chunkCount: 1, revision: 1, version: 0 })
    const hit = await client.knowledge.search({ projectId: ids.project, q: '能带宠物吗' })
    expect(hit.embedding.configured).toBe(false)
    expect(hit.hits[0]).toMatchObject({ entryId: faq.id, kind: 'faq', vector: null })
    expect(hit.hits[0]?.bm25).toBeGreaterThan(0)
    expect(hit.hits[0]?.terms).toContain('宠物')
    expect(hit.hits[0]?.segments.some((s) => s.hit && s.text.includes('宠物'))).toBe(true)
    // 问法写在问题里也算（正文没有「狗」）
    expect(
      (await client.knowledge.search({ projectId: ids.project, q: '带狗' })).hits[0]?.entryId,
    ).toBe(faq.id)

    const updated = await client.knowledge.update({
      id: faq.id,
      expectedVersion: 0,
      body: '测试文本：携带宠物的规定以现场公告为准（改过）。',
    })
    expect(updated).toMatchObject({ revision: 2, version: 1 })
    const stale = await client.knowledge
      .update({ id: faq.id, expectedVersion: 0, tags: [] })
      .catch((x) => x)
    expect(toUserFacingError(stale).key).toBe('VERSION_CONFLICT')

    await client.knowledge.update({ id: faq.id, expectedVersion: 1, status: 'archived' })
    expect((await client.knowledge.search({ projectId: ids.project, q: '宠物' })).hits).toEqual([])
    await client.knowledge.update({ id: faq.id, expectedVersion: 2, status: 'active' })
    expect(
      (await client.knowledge.search({ projectId: ids.project, q: '宠物' })).hits,
    ).toHaveLength(1)
  })

  it('文档：md 按标题切块预览；txt / docx / pdf 都能抽出文字；不支持的格式说清原因', async () => {
    const md =
      '# 参观须知（测试文本）\n\n测试文本：本文件只用于检查切块。\n\n## 开放安排\n\n测试文本：开放安排以现场公告为准。\n'
    const preview = await client.knowledge.previewDocument({
      projectId: ids.project,
      file: new File([md], '参观须知.md', { type: 'text/markdown' }),
    })
    expect(preview).toMatchObject({ format: 'md', warnings: [] })
    expect(preview.chunks.map((c) => c.heading)).toEqual([
      '参观须知（测试文本）',
      '参观须知（测试文本） › 开放安排',
    ])
    // 预览不入库
    expect(
      (await client.knowledge.list({ projectId: ids.project, kind: 'document' })).items,
    ).toHaveLength(0)

    const doc = await client.knowledge.uploadDocument({
      projectId: ids.project,
      file: new File([md], '参观须知.md', { type: 'text/markdown' }),
      tags: ['示例'],
    })
    expect(doc).toMatchObject({
      kind: 'document',
      docFormat: 'md',
      chunkCount: 2,
      title: '参观须知',
    })
    expect(
      (await client.knowledge.search({ projectId: ids.project, q: '开放安排' })).hits[0]?.heading,
    ).toBe('参观须知（测试文本） › 开放安排')

    const gbk = new Uint8Array([0xb2, 0xe2, 0xca, 0xd4, 0xce, 0xc4, 0xb1, 0xbe]) // 「测试文本」GBK
    const txt = await client.knowledge.previewDocument({
      projectId: ids.project,
      file: new File([gbk], 'gbk.txt', { type: 'text/plain' }),
    })
    expect(txt.chunks[0]?.content).toBe('测试文本')

    const docx = await client.knowledge.previewDocument({
      projectId: ids.project,
      file: new File(
        [
          new Uint8Array(
            await tinyDocx([
              { text: '交通说明（测试文本）', style: 'Heading1' },
              { text: '测试文本：本段只用于检查 docx 抽取。' },
            ]),
          ),
        ],
        '交通.docx',
      ),
    })
    expect(docx).toMatchObject({ format: 'docx' })
    expect(docx.chunks[0]).toMatchObject({
      heading: '交通说明（测试文本）',
      content: '测试文本：本段只用于检查 docx 抽取。',
    })

    const pdf = await client.knowledge.previewDocument({
      projectId: ids.project,
      file: new File(
        [new Uint8Array(tinyPdf('Test text: lost items can be reported at the visitor center.'))],
        'guide.pdf',
      ),
    })
    expect(pdf.format).toBe('pdf')
    expect(pdf.chunks.map((c) => c.content).join(' ')).toContain('lost items')

    const bad = await client.knowledge
      .previewDocument({ projectId: ids.project, file: new File(['x'], 'old.doc') })
      .catch((x) => x)
    expect(toUserFacingError(bad).key).toBe('KNOWLEDGE_DOCUMENT_INVALID')
  })

  it('问答：找最近的厕所走路网、去纪念馆给路线、知识类带来源、兜底给游客中心', async () => {
    const toilet = await client.knowledge.ask({
      projectId: ids.project,
      question: '最近的厕所在哪',
      slotId: ids.slot,
    })
    guideAnswerSchema.parse(toilet)
    expect(toilet.slot).toMatchObject({ id: ids.slot, onNetwork: true })
    expect(toilet.understanding.intent).toBe('facility')
    expect(toilet.pois.map((p) => p.poiId)).toEqual([ids.t1, ids.t2])
    expect(toilet.route?.poiId).toBe(ids.t1)
    expect(toilet.route?.points[0]).toEqual([100, 100])
    expect(toilet.text).toMatch(/^离您最近的厕所是「东侧厕所」，约 200 米/)

    const go = await client.knowledge.ask({
      projectId: ids.project,
      question: '带我去纪念馆',
      slotId: ids.slot,
    })
    expect(go.understanding).toMatchObject({
      intent: 'goto',
      place: { poiId: ids.m, via: 'alias' },
    })
    expect(go.route?.points.at(-1)).toEqual([500, 400])

    const ja = await client.knowledge.ask({
      projectId: ids.project,
      question: 'サンプル記念館について教えて',
      slotId: ids.slot,
    })
    expect(ja.understanding).toMatchObject({ lang: 'ja', intent: 'intro' })
    expect(ja.sources[0]?.poiId).toBe(ids.m)

    const pet = await client.knowledge.ask({ projectId: ids.project, question: '可以带宠物吗' })
    expect(pet.understanding.intent).toBe('knowledge')
    expect(pet.sources[0]?.entryId).toBe(ids.faq)
    expect(pet.text.startsWith('根据资料：')).toBe(true)
    expect(pet.slot).toBeNull()

    const unknown = await client.knowledge.ask({
      projectId: ids.project,
      question: '今天天气怎么样',
      slotId: ids.slot,
    })
    expect(unknown.understanding.intent).toBe('unknown')
    expect(unknown.pois[0]).toMatchObject({ poiId: ids.v, role: 'help' })

    const missing = await client.knowledge
      .ask({ projectId: ids.project, question: '厕所', slotId: uuidv7() })
      .catch((x) => x)
    expect(toUserFacingError(missing).key).toBe('DEVICE_SLOT_NOT_FOUND')
  })

  it('配了嵌入提供方：入库时写向量，检索两路融合（向量分不为空）', async () => {
    const faq = await vec.knowledge.createFaq({
      projectId: ids.project,
      title: '示例 FAQ：失物（测试文本）',
      question: '东西丢了怎么办',
      body: '测试文本：失物招领请到游客中心登记。',
    })
    expect(faq.embeddedCount).toBe(1)
    const row = await admin.query(
      `select embedding_model, embedding_dim from knowledge_chunks where entry_id = $1`,
      [faq.id],
    )
    expect(row.rows[0]).toEqual({ embedding_model: 'fake-8d', embedding_dim: 8 })
    const r = await vec.knowledge.search({ projectId: ids.project, q: '失物招领' })
    expect(r.embedding).toMatchObject({ configured: true, model: 'fake-8d' })
    const top = r.hits.find((h) => h.entryId === faq.id)
    expect(top?.bm25).toBeGreaterThan(0)
    expect(top?.vector).not.toBeNull()
    // 没配置提供方的实例看不到向量分，但关键词照样命中
    const plain = await client.knowledge.search({ projectId: ids.project, q: '失物招领' })
    expect(plain.hits.find((h) => h.entryId === faq.id)?.vector).toBeNull()
  })

  it('RLS 与越租户：别的租户看不到项目与条目，删了的 FAQ 不再出现', async () => {
    const list = await other.knowledge.list({ projectId: ids.project }).catch((x) => x)
    expect(toUserFacingError(list).key).toBe('PROJECT_NOT_FOUND')
    const get = await other.knowledge.get({ id: ids.faq }).catch((x) => x)
    expect(toUserFacingError(get).key).toBe('KNOWLEDGE_ENTRY_NOT_FOUND')
    const ask = await other.knowledge
      .ask({ projectId: ids.project, question: '厕所' })
      .catch((x) => x)
    expect(toUserFacingError(ask).key).toBe('PROJECT_NOT_FOUND')
    // 应用账号直接查：不设租户时一行也看不到
    const raw = await pool.query('select count(*)::int as n from knowledge_entries')
    expect(raw.rows[0].n).toBe(0)

    await client.knowledge.delete({ id: ids.faq })
    expect((await client.knowledge.search({ projectId: ids.project, q: '宠物' })).hits).toEqual([])
    const audit = await admin.query(
      `select action from audit_events where action like 'knowledge.%' order by occurred_at`,
    )
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining([
        'knowledge.synced',
        'knowledge.entry_created',
        'knowledge.entry_deleted',
        'knowledge.document_uploaded',
      ]),
    )
  })
})
