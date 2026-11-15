import { spawnSync } from 'node:child_process'
import type { AddressInfo } from 'node:net'
import { uuidv7 } from '@zhijing/core'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import ExcelJS from 'exceljs'
import type { FastifyInstance } from 'fastify'
import iconv from 'iconv-lite'
import pg from 'pg'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import { ContentImporter } from '../src/modules/content/importer.pg.js'
import { PgAssetRepository } from '../src/modules/content/repository.pg.js'
import type { TtsProvider } from '../src/modules/content/speech.js'
import { ContentService } from '../src/modules/content/texts.pg.js'
import { VoiceService } from '../src/modules/content/voice.pg.js'
import { MediaLibrary } from '../src/modules/media/library.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { SpaceEditor } from '../src/modules/space/editor.pg.js'
import { PoiEditor } from '../src/modules/space/poi-editor.pg.js'
import { PgSpaceRepository } from '../src/modules/space/repository.pg.js'
import { startFakeTtsEdge } from './fake-tts-edge.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000c1'
const OTHER = '019a5d00-0000-7000-8000-0000000000c2'

/** 确定性的假提供方（不是业务数据）：每次合成同样一段 1 秒 440 Hz 正弦波 WAV；只用来测队列、去重、后处理 */
class SineProvider implements TtsProvider {
  readonly id = 'edge-readaloud'
  calls = 0
  capabilities() {
    return { formats: ['pcm' as const], maxCharsPerRequest: 3000, ssml: 'full' as const }
  }
  async listVoices() {
    return []
  }
  async synthesize(req: { ssml: string }) {
    this.calls += 1
    const out = spawnSync(
      'ffmpeg',
      [
        '-hide_banner',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-ar',
        '48000',
        '-ac',
        '1',
        '-f',
        'wav',
        '-',
      ],
      { maxBuffer: 1 << 24 },
    )
    return {
      audio: new Uint8Array(out.stdout),
      billedChars: req.ssml.replace(/<[^>]+>/g, '').length,
    }
  }
}

/**
 * 多语言内容、介绍表导入、语音管线、媒体库（M2 I4）。
 * 表里的点位名与介绍是测试文本：按测试需要撰写的中性描述，不是任何真实地点的资料。
 */
describe.skipIf(!hasTestDatabase())('多语言内容与导入、语音、媒体（PostgreSQL + SDK）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let otherApp: FastifyInstance
  let client: ZhijingClient
  let other: ZhijingClient
  let voice: VoiceService
  let deps: Pick<ConstructorParameters<typeof VoiceService>[0], 'db' | 'storage' | 'content'>
  const sine = new SineProvider()
  const ids = {} as Record<'project' | 'space' | 'gate' | 'hall' | 'view', string>

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    for (const [id, slug] of [
      [TENANT, 'c1'],
      [OTHER, 'c2'],
    ])
      await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
        id,
        slug,
        slug,
      ])
    ids.project = (
      await admin.query<{ id: string }>(
        `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '内容测试园区', 'CT', 'active', 'park', '{zh-Hans}') returning id`,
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
    const importer = new ContentImporter({ db, storage, content })
    const media = new MediaLibrary({ db, storage, content })
    voice = new VoiceService({
      db,
      storage,
      content,
      factory: () => sine,
    })
    deps = { db, storage, content }
    const make = async (tenantId: string) => {
      const instance = await buildApp({
        logger: false,
        projects,
        spaces,
        spaceEditor: editor,
        poiEditor: new PoiEditor({ db, assets, spaces: editor }),
        content,
        importer,
        voice,
        media,
        assets,
        storage,
        resolvePrincipal: () =>
          createPrincipal({ userId: null as never, tenantId, stepUpAt: new Date() }),
      })
      await instance.listen({ host: '127.0.0.1', port: 0 })
      return {
        instance,
        client: createZhijingClient({
          baseUrl: `http://127.0.0.1:${(instance.server.address() as AddressInfo).port}`,
        }),
      }
    }
    ;({ instance: app, client } = await make(TENANT))
    ;({ instance: otherApp, client: other } = await make(OTHER))
    const space = await client.space.create({
      projectId: ids.project,
      kind: 'area',
      name: { zh: '测试园区' },
    })
    ids.space = space.id
    ids.gate = (
      await client.poi.create({
        spaceId: space.id,
        name: { zh: '北门' },
        pixel: { x: 100, y: 100 },
        code: 'A-01',
      } as never)
    ).id
    ids.hall = (
      await client.poi.create({
        spaceId: space.id,
        name: { zh: '游客中心' },
        pixel: { x: 200, y: 100 },
        code: 'A-02',
      } as never)
    ).id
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
    await otherApp?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('语种：整表保存、默认语种、回退链成环被拒、projects.languages 派生', async () => {
    const saved = await client.language.update({
      projectId: ids.project,
      items: [
        { lang: 'zh-Hans', enabled: true, isDefault: true },
        { lang: 'en', enabled: true, isDefault: false },
        { lang: 'ja', enabled: true, isDefault: false, fallbackLang: 'en' },
        { lang: 'ko', enabled: true, isDefault: false, fallbackLang: 'en' },
      ],
    })
    expect(saved.items.map((l) => [l.lang, l.displayName, l.voiceLocale])).toEqual([
      ['zh-Hans', '简体中文', 'zh-CN'],
      ['en', 'English', 'en-US'],
      ['ja', '日本語', 'ja-JP'],
      ['ko', '한국어', 'ko-KR'],
    ])
    await expect(
      client.language.update({
        projectId: ids.project,
        items: [
          { lang: 'zh-Hans', enabled: true, isDefault: true },
          { lang: 'en', enabled: true, isDefault: false, fallbackLang: 'ja' },
          { lang: 'ja', enabled: true, isDefault: false, fallbackLang: 'en' },
        ],
      }),
    ).rejects.toMatchObject({ code: 'LANGUAGE_INVALID' })
    const project = await client.project.get({ id: ids.project })
    expect(project.languages).toEqual(['zh-Hans', 'en', 'ja', 'ko'])
  })

  it('单格编辑：哈希稳定（空白与换行不算变化）、修订历史、名称缓存', async () => {
    const t1 = await client.poiText.upsert({
      poiId: ids.gate,
      lang: 'en',
      title: 'North Gate',
      summary: 'Test text: an entrance.',
    })
    const t2 = await client.poiText.upsert({
      poiId: ids.gate,
      lang: 'en',
      title: ' North Gate ',
      summary: 'Test text: an entrance.\r\n',
      expectedVersion: t1.version,
    })
    expect(t2.revision).toBe(t1.revision)
    expect(t2.contentHash).toBe(t1.contentHash)
    const t3 = await client.poiText.upsert({
      poiId: ids.gate,
      lang: 'en',
      body: 'Test text: walk in from here.',
      expectedVersion: t2.version,
    })
    expect(t3.revision).toBe(t1.revision + 1)
    await expect(
      client.poiText.upsert({ poiId: ids.gate, lang: 'en', title: 'X', expectedVersion: 0 }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
    const revs = await client.poiText.revisions({ id: t3.id })
    expect(revs.items[0]?.summary).toBe('Test text: an entrance.')
    const poi = (await client.poi.list({ projectId: ids.project } as never)) as {
      items: { id: string; name: { en?: string } }[]
    }
    expect(poi.items.find((p) => p.id === ids.gate)?.name.en).toBe('North Gate')
  })

  async function xlsx(build: (wb: ExcelJS.Workbook) => void): Promise<File> {
    const wb = new ExcelJS.Workbook()
    build(wb)
    const buf = await wb.xlsx.writeBuffer()
    return new File([buf as ArrayBuffer], 'intro.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
  }

  const wide = (gateEnBody = 'Test text: the north entrance of the park.') =>
    xlsx((wb) => {
      const ws = wb.addWorksheet('介绍')
      ws.addRow(['测试园区点位介绍（测试文本）'])
      ws.addRow(['编号', '名称', '简介', '英文名称', '介绍(EN)', '日文简介', '简介-韩'])
      ws.addRow([
        'A-01',
        '北门',
        '测试文本：园区北侧的出入口。',
        'North Gate',
        gateEnBody,
        'テスト用の文章です。公園の北側にある出入口です。',
        '테스트용 문장입니다. 공원 북쪽 출입구입니다.',
      ])
      ws.addRow([
        'A-02',
        '游客中心',
        '测试文本：提供问询服务的地方。',
        'Visitor Centre',
        'Test text: a place to ask for information.',
        'テスト用の文章です。案内を受けられる場所です。',
        '테스트용 문장입니다. 안내를 받을 수 있는 곳입니다.',
      ])
      ws.addRow([
        '',
        '湖边亭',
        '测试文本：湖边的一座亭子。',
        'Lakeside Pavilion',
        'Test text: a pavilion by the lake.',
        'テスト用の文章です。湖のそばのあずまやです。',
        '테스트용 문장입니다. 호숫가의 정자입니다.',
      ])
      ws.mergeCells('A1:G1')
    })

  let firstBatch = ''
  it('宽表导入：表头上方有标题行、合并单元格；列映射与语种识别、匹配（编号 / 名称）、差异、未匹配一键新建', async () => {
    const batch = await client.contentImport.upload({ projectId: ids.project, file: await wide() })
    firstBatch = batch.id
    expect(batch.layout).toBe('wide')
    const col = (h: string) => batch.columns.find((c) => c.header === h)
    expect(col('编号')?.field).toBe('code')
    expect([col('名称')?.field, col('名称')?.lang]).toEqual(['title', 'zh-Hans'])
    expect([col('介绍(EN)')?.field, col('介绍(EN)')?.lang]).toEqual(['body', 'en'])
    expect([col('日文简介')?.field, col('日文简介')?.lang]).toEqual(['summary', 'ja'])
    expect([col('简介-韩')?.field, col('简介-韩')?.lang]).toEqual(['summary', 'ko'])
    expect(batch.stats.unmatched).toBe(4)
    const rows = await client.contentImport.rows({ id: batch.id })
    const gateZh = rows.items.find((r) => r.key === 'A-01' && r.lang === 'zh-Hans')
    expect(gateZh?.match?.method).toBe('code')
    expect(gateZh?.diff).toBe('new')
    const gateEn = rows.items.find((r) => r.key === 'A-01' && r.lang === 'en')
    expect(gateEn?.diff).toBe('update')
    const unmatched = rows.items.filter((r) => r.diff === 'unmatched')
    await client.contentImport.resolve({
      id: batch.id,
      items: unmatched.map((r) => ({ rowId: r.id, resolution: 'create' as const })),
    })
    const result = await client.contentImport.apply({ id: batch.id })
    // 北门英文已有（上一条用例手填）→ 更新；其余 3 行 × 4 语种新增
    expect(result).toMatchObject({ newPois: 1, created: 11, updated: 1 })
    const matrix = await client.poiText.matrix({ projectId: ids.project })
    const pending = matrix.rows.find((r) => r.name === '湖边亭')
    expect(pending?.placed).toBe(false)
    expect(pending?.cells.ja?.text?.summary).toContain('あずまや')
    // 介绍表是客户自己写的文字：导入即已审，可直接发布
    expect(matrix.rows.find((r) => r.poiId === ids.hall)?.cells.ko?.text?.status).toBe('approved')
  })

  it('同一张表再导一次：套用记住的映射，全部无变化；改一格只有一条更新（已审内容照常更新）', async () => {
    const again = await client.contentImport.upload({ projectId: ids.project, file: await wide() })
    expect(again.templateApplied).toBe(true)
    expect(again.stats).toMatchObject({ new: 0, update: 0, conflict: 0, unchanged: 12 })
    const zh = (await client.poiText.matrix({ projectId: ids.project })).rows.find(
      (r) => r.poiId === ids.gate,
    )?.cells['zh-Hans']?.text
    await client.poiText.setStatus({
      projectId: ids.project,
      ids: [zh?.id as string],
      status: 'approved',
    })
    const changed = await client.contentImport.upload({
      projectId: ids.project,
      file: await wide('Test text: the main north entrance.'),
    })
    expect(changed.stats).toMatchObject({ update: 1, conflict: 0 })
    const rows = await client.contentImport.rows({ id: changed.id, diff: 'update' })
    expect(rows.items[0]?.before?.body).toBe('Test text: the north entrance of the park.')
    expect(rows.items[0]?.after.body).toBe('Test text: the main north entrance.')
    const r = await client.contentImport.apply({ id: changed.id })
    expect(r.updated).toBe(1)
    // 撤销最近一次：还原；更早的那次不能撤
    await expect(client.contentImport.undo({ id: firstBatch })).rejects.toMatchObject({
      code: 'IMPORT_UNDO_UNAVAILABLE',
    })
    const undone = await client.contentImport.undo({ id: changed.id })
    expect(undone).toMatchObject({ restored: 1, removed: 0, kept: [] })
    const en = (await client.poiText.matrix({ projectId: ids.project })).rows.find(
      (r) => r.poiId === ids.gate,
    )?.cells.en?.text
    expect(en?.body).toBe('Test text: the north entrance of the park.')
  })

  it('长表 + GBK 编码 csv：语种列、点位按名称与别名匹配；锁定内容冲突默认保留', async () => {
    const gateZh = (await client.poiText.matrix({ projectId: ids.project })).rows.find(
      (r) => r.poiId === ids.gate,
    )?.cells['zh-Hans']?.text
    await client.poiText.setStatus({
      projectId: ids.project,
      ids: [gateZh?.id as string],
      status: 'locked',
    })
    const csv = [
      '编号,语种,标题,简介',
      'A-01,中文,北门,测试文本：换了一种说法的出入口介绍。',
      ',英文,Viewing Platform,Test text: a raised spot to look around.',
      ',日文,观景台,テスト用の文章です。周りを見渡せる場所です。',
    ].join('\r\n')
    const file = new File([new Uint8Array(iconv.encode(csv, 'gb18030'))], 'long.csv', {
      type: 'text/csv',
    })
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    expect(batch.encoding).toBe('gb18030')
    expect(batch.layout).toBe('long')
    const rows = await client.contentImport.rows({ id: batch.id })
    const gate = rows.items.find((r) => r.key === 'A-01')
    expect([gate?.diff, gate?.conflictReason, gate?.resolution]).toEqual([
      'conflict',
      'locked',
      'keep',
    ])
    // 日文行的名称与已有点位同名（按名称匹配）
    const view = rows.items.find((r) => r.lang === 'ja')
    expect(view?.match?.poiId).toBe(ids.view)
    // 英文行只有英文名，按模糊匹配进候选或未匹配，由人选择
    const enRow = rows.items.find((r) => r.lang === 'en')
    expect(['unmatched', 'conflict']).toContain(enRow?.diff)
    await client.contentImport.resolve({
      id: batch.id,
      items: [{ rowId: enRow?.id as string, poiId: ids.view }],
    })
    const after = await client.contentImport.rows({ id: batch.id, needsDecision: true })
    expect(after.items.map((r) => r.lang)).toEqual(['zh-Hans'])
    await client.contentImport.apply({ id: batch.id })
    const matrix = await client.poiText.matrix({ projectId: ids.project })
    const viewRow = matrix.rows.find((r) => r.poiId === ids.view)
    expect(viewRow?.cells.en?.text?.title).toBe('Viewing Platform')
    expect(matrix.rows.find((r) => r.poiId === ids.gate)?.cells['zh-Hans']?.text?.summary).toBe(
      '测试文本：园区北侧的出入口。',
    )
    await client.poiText.setStatus({
      projectId: ids.project,
      ids: [gateZh?.id as string],
      status: 'approved',
    })
  })

  it('分表（每语种一张工作表）按编号对齐', async () => {
    const file = await xlsx((wb) => {
      for (const [name, title, body] of [
        ['中文', '游客中心', '测试文本：可以在这里问路。'],
        ['English', 'Visitor Centre', 'Test text: you can ask for directions here.'],
        ['한국어', '방문자 센터', '테스트용 문장입니다. 여기서 길을 물어볼 수 있습니다.'],
      ] as const) {
        const ws = wb.addWorksheet(name)
        ws.addRow(['编号', '名称', '正文'])
        ws.addRow(['A-02', title, body])
      }
    })
    const batch = await client.contentImport.upload({ projectId: ids.project, file })
    expect(batch.layout).toBe('sheets')
    expect(batch.sheets.map((s) => s.lang)).toEqual(['zh-Hans', 'en', 'ko'])
    const rows = await client.contentImport.rows({ id: batch.id })
    expect(new Set(rows.items.map((r) => r.match?.poiId))).toEqual(new Set([ids.hall]))
  })

  it('越租户：读不到别人的内容表与导入批次', async () => {
    await expect(other.poiText.matrix({ projectId: ids.project })).rejects.toMatchObject({
      code: 'PROJECT_NOT_FOUND',
    })
    await expect(other.contentImport.get({ id: firstBatch })).rejects.toMatchObject({
      code: 'IMPORT_NOT_FOUND',
    })
    const rls = await pool.connect()
    try {
      await rls.query('begin')
      await rls.query(`select set_config('app.tenant_id', $1, true)`, [OTHER])
      const { rows } = await rls.query('select count(*)::int as n from poi_texts')
      expect(rows[0].n).toBe(0)
      await rls.query('rollback')
    } finally {
      rls.release()
    }
  })

  it('语音：未配置时不报错，返回 unconfigured 并给出估算', async () => {
    const status = await client.voice.status({})
    expect(status.ready).toBe(false)
    expect(status.active).toBeNull()
    expect(status.providers.find((p) => p.kind === 'edge-readaloud')).toMatchObject({
      configured: false,
      enabled: false,
      official: false,
      free: true,
    })
    const r = await client.voice.generate({
      projectId: ids.project,
      mode: 'missing',
      langs: ['en'],
    })
    expect(r.outcome).toBe('unconfigured')
    expect(r.estimate.items).toBeGreaterThan(0)
  })

  it('语音：批量生成（去重、后处理 −16 LUFS、opus + mp3），只重生成变化的；读音词典只让含该词的稿子过期', async () => {
    // 假提供方走 Edge 的启用路径（边车地址只是占位，factory 直接给假提供方）
    const gen = new VoiceService({ ...deps, edgeUrl: 'http://edge.test', factory: () => sine })
    const actor = { tenantId: TENANT, userId: null, scope: undefined }
    const first = await gen.generate(actor, {
      projectId: ids.project,
      mode: 'missing',
      langs: ['en'],
    })
    expect(first.outcome).toBe('queued')
    const total = first.job?.total ?? 0
    await gen.drain(TENANT, first.job?.id as string)
    const job = await gen.job(actor, first.job?.id as string)
    expect(job.status).toBe('done')
    expect(job.done + job.skipped).toBe(total)
    const callsAfterFirst = sine.calls
    const matrix = await client.poiText.matrix({ projectId: ids.project })
    const cell = matrix.rows.find((r) => r.poiId === ids.gate)?.cells.en
    expect(cell?.audio.status).toBe('ready')
    const audios = await gen.audios(actor, cell?.text?.id as string)
    expect(audios.map((a) => a.format).sort()).toEqual(['mp3', 'opus'])
    expect(Math.abs((audios[0]?.loudnessLufs ?? 0) + 16)).toBeLessThanOrEqual(1)
    // 再点一次：没有要生成的
    expect(
      (await gen.generate(actor, { projectId: ids.project, mode: 'all', langs: ['en'] })).outcome,
    ).toBe('nothing')
    // 改一条讲解稿 → 只有这一条过期、只合成这一条
    await client.poiText.upsert({
      poiId: ids.gate,
      lang: 'en',
      script: 'Test text: this is the north gate.',
    })
    const stale = await client.poiText.matrix({ projectId: ids.project })
    expect(stale.rows.find((r) => r.poiId === ids.gate)?.cells.en?.audio.status).toBe('stale')
    const second = await gen.generate(actor, {
      projectId: ids.project,
      mode: 'stale',
      langs: ['en'],
    })
    expect(second.job?.total).toBe(1)
    await gen.drain(TENANT, second.job?.id as string)
    expect(sine.calls).toBe(callsAfterFirst + 1)
    // 读音词典：只影响包含该词的稿子
    const lex = await client.lexicon.save({
      projectId: ids.project,
      lang: 'en',
      grapheme: 'north gate',
      kind: 'alias',
      value: 'north gait',
    })
    expect(lex.staled).toBe(1)
  }, 120_000)

  it('语音批量：单个 / 多选 / 空间全部、幂等键同一任务、取消未开始项、只重试失败项', async () => {
    const gen = new VoiceService({ ...deps, edgeUrl: 'http://edge.test', factory: () => sine })
    const actor = { tenantId: TENANT, userId: null, scope: undefined }
    const scope = {
      projectId: ids.project,
      mode: 'selected' as const,
      poiIds: [ids.gate, ids.hall],
      langs: ['en'],
      spaceId: ids.space,
      force: true,
    }
    const estimate = await gen.estimate(actor, scope)
    expect(estimate.toSynthesize + estimate.skipped).toBe(estimate.items)
    expect(estimate.skipped).toBeGreaterThanOrEqual(0)

    // 幂等键：同一个键重复提交返回同一个批次，不重复建条目
    const key = `test-batch-${Date.now()}`
    const first = await gen.generate(actor, { ...scope, idempotencyKey: key })
    expect(first.outcome).toBe('queued')
    const again = await gen.generate(actor, { ...scope, idempotencyKey: key })
    expect(again.job?.id).toBe(first.job?.id)
    const itemCount = await admin.query<{ n: number }>(
      'select count(*)::int as n from tts_job_items where job_id = $1',
      [first.job?.id],
    )
    expect(itemCount.rows[0]?.n).toBe(first.job?.total)

    // 取消：还没开始的条目作废计跳过；重复取消不出错
    const cancelled = await gen.cancel(actor, first.job?.id as string)
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.cancelledAt).not.toBeNull()
    expect(cancelled.cancellable).toBe(false)
    expect(cancelled.skipped).toBe(first.job?.total)
    expect((await gen.cancel(actor, first.job?.id as string)).status).toBe('cancelled')

    // 空间全部：生成并跑完
    const all = await gen.generate(actor, {
      projectId: ids.project,
      mode: 'all',
      langs: ['en'],
      spaceId: ids.space,
      force: true,
    })
    expect(all.outcome).toBe('queued')
    // 整个项目（不带 spaceId）：total 等于项目里这个语种、有讲解稿的条目数
    const expectedAll = await admin.query<{ n: number }>(
      `select count(*)::int as n from poi_texts
        where project_id = $1 and lang = 'en' and deleted_at is null
          and (length(btrim(script)) > 0 or length(btrim(body)) > 0)`,
      [ids.project],
    )
    const projectAll = await gen.generate(actor, {
      projectId: ids.project,
      mode: 'all',
      langs: ['en'],
      force: true,
    })
    expect(projectAll.outcome).toBe('queued')
    expect(projectAll.job?.total).toBe(expectedAll.rows[0]?.n)
    expect(projectAll.job?.poiIds).toBeNull()
    await gen.cancel(actor, projectAll.job?.id as string)
    await gen.drain(TENANT, all.job?.id as string)
    const done = await gen.job(actor, all.job?.id as string)
    expect(done.status).toBe('done')
    expect(done.retryable).toBe(false)

    // 只重试失败项：手工把一条标成失败（模拟提供方挂了），重试后重新跑完
    const item = await admin.query<{ id: string }>(
      'select id from tts_job_items where job_id = $1 limit 1',
      [all.job?.id],
    )
    await admin.query(
      `update tts_job_items set status = 'failed', error_key = 'TTS_PROVIDER_DOWN' where id = $1`,
      [item.rows[0]?.id],
    )
    await admin.query(
      `update tts_jobs set failed = 1, status = 'done', finished_at = now() where id = $1`,
      [all.job?.id],
    )
    const retried = await gen.retryFailed(actor, all.job?.id as string)
    expect(retried.status).toBe('running')
    expect(retried.failed).toBe(0)
    expect(retried.lastRetriedAt).not.toBeNull()
    await gen.drain(TENANT, all.job?.id as string)
    const finished = await gen.job(actor, all.job?.id as string)
    expect(finished.status).toBe('done')
    expect(finished.failed).toBe(0)

    // 语音服务没开启：明确报 TTS_NOT_CONFIGURED，不是 500
    const off = new VoiceService(deps)
    await expect(off.retryFailed(actor, all.job?.id as string)).rejects.toMatchObject({
      code: 'TTS_NOT_CONFIGURED',
    })
  }, 120_000)

  it('语音：部署了 Edge 朗读边车就用 Edge（免费、不计额度、出 opus + mp3）', async () => {
    const fake = await startFakeTtsEdge()
    try {
      const edgeVoice = new VoiceService({
        ...deps,
        edgeUrl: fake.url,
      })
      const actor = { tenantId: TENANT, userId: null, scope: undefined }
      const status = await edgeVoice.status(actor)
      expect(status.ready).toBe(true)
      expect(status.active).toBe('edge-readaloud')
      expect(status.providers.find((p) => p.kind === 'edge-readaloud')).toMatchObject({
        configured: true,
        enabled: true,
        official: false,
        free: true,
        endpoint: null,
      })
      const scope = { projectId: ids.project, mode: 'all' as const, langs: ['en'] }
      // 上一条用例已生成过：强制重合成，走一遍真实边车
      const estimate = await edgeVoice.estimate(actor, { ...scope, force: true })
      expect(estimate).toMatchObject({
        provider: 'edge-readaloud',
      })
      expect(estimate.toSynthesize).toBeGreaterThan(0)
      const r = await edgeVoice.generate(actor, { ...scope, force: true })
      expect(r.outcome).toBe('queued')
      await edgeVoice.drain(TENANT, r.job?.id as string)
      const job = await edgeVoice.job(actor, r.job?.id as string)
      expect(job).toMatchObject({ status: 'done', failed: 0 })
      expect(fake.requests.length).toBe(job.done)
      expect(fake.requests[0]).toMatchObject({ format: 'mp3', rate: '+0%' })
      expect(fake.requests[0]?.voice).toMatch(/^en-[A-Z]{2}-\w+Neural$/)
      const { rows: current } = await admin.query(
        `select provider, format from audio_assets where lang = 'en' and is_current and deleted_at is null and status = 'ready' order by format`,
      )
      expect(new Set(current.map((c) => c.provider))).toEqual(new Set(['edge-readaloud']))
      expect(new Set(current.map((c) => c.format))).toEqual(new Set(['mp3', 'opus']))
      const { rows: usage } = await admin.query(
        `select chars from tts_usage where provider = 'edge-readaloud'`,
      )
      expect(usage[0]?.chars).toBeGreaterThan(0)
      // 选一遍 Edge（已是当前提供方）：状态照常，审计留痕
      expect((await edgeVoice.select(actor, 'edge-readaloud')).active).toBe('edge-readaloud')
      const { rows: audit } = await admin.query(
        `select count(*)::int as n from audit_events where action = 'voice.provider_selected'`,
      )
      expect(audit[0].n).toBe(1)
      // 部署没配边车：选 Edge 报未配置，状态是无可用提供方
      await expect(voice.select(actor, 'edge-readaloud')).rejects.toMatchObject({
        code: 'TTS_NOT_CONFIGURED',
      })
      expect((await voice.status(actor)).active).toBeNull()
    } finally {
      await fake.close()
    }
  }, 120_000)

  it('点位面板「介绍与讲解」：单点内容、人写即已审、单条换声音沿用、重新生成、各语种进度、Edge 可用性', async () => {
    const fake = await startFakeTtsEdge()
    try {
      const edgeVoice = new VoiceService({
        ...deps,
        edgeUrl: fake.url,
      })
      const actor = { tenantId: TENANT, userId: null, scope: undefined }
      await edgeVoice.select(actor, 'edge-readaloud')
      // 一个点位的内容：与内容表同一套格子
      const one = await client.poiText.ofPoi({ poiId: ids.view })
      expect(one.row.poiId).toBe(ids.view)
      expect(one.languages.map((l) => l.lang)).toEqual(['zh-Hans', 'en', 'ja', 'ko'])
      // 人写的文字保存即已审；机器译稿改了仍待审
      const ko = await client.poiText.upsert({
        poiId: ids.hall,
        lang: 'ko',
        summary: '테스트용 문장입니다. 길을 물어볼 수 있습니다.',
      })
      expect(ko.status).toBe('approved')
      await admin.query(`update poi_texts set status = 'machine' where id = $1`, [ko.id])
      const edited = await client.poiText.upsert({
        poiId: ids.hall,
        lang: 'ko',
        summary: '테스트용 문장입니다. 여기서 길을 물어보세요.',
      })
      expect(edited.status).toBe('machine')
      for (const [lang, script] of [
        ['zh-Hans', '测试文本：这里地势高，可以看看四周。'],
        ['en', 'Test text: a raised spot to look around.'],
        ['ja', 'テスト用の文章です。周りを見渡せる場所です。'],
      ] as const)
        await client.poiText.upsert({ poiId: ids.view, lang, script })
      // 为本点位生成全部语种
      const all = await edgeVoice.generate(actor, {
        projectId: ids.project,
        mode: 'selected',
        poiIds: [ids.view],
      })
      expect(all.outcome).toBe('queued')
      await edgeVoice.drain(TENANT, all.job?.id as string)
      const job = await edgeVoice.job(actor, all.job?.id as string)
      expect(job.poiIds).toEqual([ids.view])
      expect(job.byLang.map((b) => b.lang)).toEqual(
        ['zh-Hans', 'en', 'ja', 'ko'].filter((l) => job.byLang.some((b) => b.lang === l)),
      )
      expect(job.byLang.reduce((s, b) => s + b.done + b.skipped, 0)).toBe(job.total)
      const jobs = await client.voice.jobs({ projectId: ids.project, poiId: ids.view })
      expect(jobs.items[0]?.id).toBe(job.id)
      // 日语单独换一个声音：记住，之后批量生成沿用，不算过期
      const before = fake.requests.length
      const ja = await edgeVoice.generate(actor, {
        projectId: ids.project,
        mode: 'selected',
        poiIds: [ids.view],
        langs: ['ja'],
        voice: 'ja-JP-KeitaNeural',
      })
      await edgeVoice.drain(TENANT, ja.job?.id as string)
      expect(fake.requests.at(-1)?.voice).toBe('ja-JP-KeitaNeural')
      const afterVoice = await client.poiText.ofPoi({ poiId: ids.view })
      expect(afterVoice.row.cells.ja?.audio).toMatchObject({
        status: 'ready',
        voice: 'ja-JP-KeitaNeural',
        voiceOverride: true,
      })
      expect(
        (await edgeVoice.generate(actor, { projectId: ids.project, mode: 'all', langs: ['ja'] }))
          .outcome,
      ).toBe('nothing')
      // 重新生成（force）：已是最新也重新合成，声音照旧
      const redo = await edgeVoice.generate(actor, {
        projectId: ids.project,
        mode: 'selected',
        poiIds: [ids.view],
        langs: ['ja'],
        force: true,
      })
      expect(redo.outcome).toBe('queued')
      await edgeVoice.drain(TENANT, redo.job?.id as string)
      expect(fake.requests.length).toBe(before + 2)
      expect(fake.requests.at(-1)?.voice).toBe('ja-JP-KeitaNeural')
      // 选回语种默认声音：恢复跟随默认
      const back = await edgeVoice.generate(actor, {
        projectId: ids.project,
        mode: 'selected',
        poiIds: [ids.view],
        langs: ['ja'],
        voice: 'ja-JP-NanamiNeural',
      })
      await edgeVoice.drain(TENANT, back.job?.id as string)
      expect((await client.poiText.ofPoi({ poiId: ids.view })).row.cells.ja?.audio).toMatchObject({
        voice: 'ja-JP-NanamiNeural',
        voiceOverride: false,
      })
      // Edge 可用性：边车通 → 可用；没部署 → not_deployed；连不上 → unreachable
      expect(await edgeVoice.health(actor)).toMatchObject({ available: true, reason: null })
      expect(await voice.health(actor)).toMatchObject({
        available: false,
        reason: 'not_deployed',
      })
      const dead = new VoiceService({
        ...deps,
        edgeUrl: 'http://127.0.0.1:9',
      })
      expect(await dead.health(actor)).toMatchObject({ available: false, reason: 'unreachable' })
    } finally {
      await fake.close()
    }
  }, 120_000)

  it('媒体库：图片多尺寸缩略、按哈希去重、关联点位、被引用时拒删、替换文件 ID 不变；视频读编码与封面帧', async () => {
    const png = await sharp({
      create: { width: 1200, height: 800, channels: 3, background: { r: 30, g: 60, b: 90 } },
    })
      .png()
      .toBuffer()
    const file = new File([new Uint8Array(png)], 'cover.png', { type: 'image/png' })
    const m = await client.media.upload({ projectId: ids.project, file, tags: ['封面'] })
    expect(m.kind).toBe('image')
    // B4-1：一次解码出三档 WebP（320 / 960 / 1920，不超过原图宽），不再生成 AVIF
    expect(m.variants.map((v) => `${v.format}${v.width}`).sort()).toEqual([
      'webp1200',
      'webp320',
      'webp960',
    ])
    const dup = await client.media.upload({
      projectId: ids.project,
      file: new File([new Uint8Array(png)], 'again.png', { type: 'image/png' }),
    })
    expect(dup.id).toBe(m.id)
    await client.media.attach({ poiId: ids.gate, mediaId: m.id, role: 'cover' })
    await expect(client.media.remove({ id: m.id })).rejects.toMatchObject({ code: 'MEDIA_IN_USE' })
    const png2 = await sharp({
      create: { width: 640, height: 480, channels: 3, background: { r: 90, g: 60, b: 30 } },
    })
      .png()
      .toBuffer()
    const replaced = await client.media.replace({
      id: m.id,
      file: new File([new Uint8Array(png2)], 'cover2.png', { type: 'image/png' }),
    })
    expect(replaced.id).toBe(m.id)
    expect(replaced.sha256).not.toBe(m.sha256)
    const detail = await client.media.get({ id: m.id })
    expect(detail.refs).toEqual([{ poiId: ids.gate, poiName: '北门', role: 'cover' }])
    const video = spawnSync(
      'ffmpeg',
      [
        '-hide_banner',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=320x240:rate=10:duration=2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        'frag_keyframe+empty_moov',
        '-f',
        'mp4',
        '-',
      ],
      { maxBuffer: 1 << 24 },
    )
    const v = await client.media.upload({
      projectId: ids.project,
      file: new File([new Uint8Array(video.stdout)], 'clip.mp4', { type: 'video/mp4' }),
    })
    expect([v.kind, v.videoCodec, v.needsHevc, v.width]).toEqual(['video', 'h264', false, 320])
    expect(v.posterAssetId).not.toBeNull()
    const list = await client.media.list({ projectId: ids.project, tag: '封面' })
    expect(list.items.map((i) => i.id)).toEqual([m.id])
    await expect(other.media.get({ id: m.id })).rejects.toMatchObject({ code: 'MEDIA_NOT_FOUND' })
  }, 60_000)

  it('点位图片与视频：按顺序排、设封面不丢旧封面、说明按语种、停留秒数、播放设置；非 H.264 视频后台转码带进度', async () => {
    const solid = (r: number, g: number, b: number, name: string) =>
      sharp({ create: { width: 800, height: 600, channels: 3, background: { r, g, b } } })
        .png()
        .toBuffer()
        .then((buf) => new File([new Uint8Array(buf)], name, { type: 'image/png' }))
    const a = await client.media.upload({
      projectId: ids.project,
      file: await solid(200, 200, 200, '测试素材一.png'),
    })
    const b = await client.media.upload({
      projectId: ids.project,
      file: await solid(120, 120, 120, '测试素材二.png'),
    })
    // MPEG-4 Part 2（不是 H.264）：上传后要转码
    const mpeg4 = spawnSync(
      'ffmpeg',
      [
        '-hide_banner',
        '-f',
        'lavfi',
        '-i',
        // 长边 2000 超过 1920：转码要缩到 1920×960，库里要记转码后的宽高
        'color=c=gray:size=2000x1000:rate=10:duration=2',
        '-c:v',
        'mpeg4',
        '-f',
        'avi',
        '-',
      ],
      { maxBuffer: 1 << 24 },
    )
    const v = await client.media.upload({
      projectId: ids.project,
      file: new File([new Uint8Array(mpeg4.stdout)], '测试素材.avi', { type: 'video/x-msvideo' }),
    })
    expect(v.kind).toBe('video')
    expect(['pending', 'running', 'ready']).toContain(v.transcode.status)

    await client.media.attach({ poiId: ids.view, mediaId: a.id, role: 'gallery' })
    await client.media.attach({ poiId: ids.view, mediaId: b.id, role: 'gallery' })
    let state = await client.media.attach({ poiId: ids.view, mediaId: v.id, role: 'video' })
    expect(state.items.map((i) => i.id)).toEqual([a.id, b.id, v.id])
    expect(state.playback).toEqual({
      advance: 'auto',
      imageMs: 6000,
      narration: 'pause_narration',
      version: 0,
    })

    // 设封面：b 当封面，a 再当封面时 b 退回图集，仍在列表里
    await client.media.attach({ poiId: ids.view, mediaId: b.id, role: 'cover' })
    state = await client.media.attach({ poiId: ids.view, mediaId: a.id, role: 'cover' })
    expect(state.items.map((i) => [i.id, i.role])).toEqual([
      [a.id, 'cover'],
      [b.id, 'gallery'],
      [v.id, 'video'],
    ])

    state = await client.media.reorderPoi({ poiId: ids.view, mediaIds: [v.id, b.id, a.id] })
    expect(state.items.map((i) => i.id)).toEqual([v.id, b.id, a.id])
    expect(state.items.map((i) => i.sort)).toEqual([1, 2, 3])
    await expect(
      client.media.reorderPoi({ poiId: ids.view, mediaIds: [v.id, b.id] }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })

    state = await client.media.updatePoiItem({
      poiId: ids.view,
      mediaId: b.id,
      dwellMs: 9000,
      caption: { 'zh-Hans': '测试文本：第二张', en: '' },
    })
    expect(state.items.find((i) => i.id === b.id)).toMatchObject({
      dwellMs: 9000,
      caption: { 'zh-Hans': '测试文本：第二张' },
    })
    state = await client.media.updatePoiItem({
      poiId: ids.view,
      mediaId: v.id,
      videoEnd: 'loop',
      muted: true,
    })
    expect(state.items[0]).toMatchObject({ videoEnd: 'loop', muted: true })
    await expect(
      client.media.updatePoiItem({ poiId: ids.view, mediaId: v.id, dwellMs: 5000 }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
    await expect(
      client.media.updatePoiItem({ poiId: ids.view, mediaId: a.id, muted: true }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })

    state = await client.media.setPlayback({
      poiId: ids.view,
      advance: 'manual',
      imageMs: 8000,
      narration: 'mute_video',
    })
    expect(state.playback).toEqual({
      advance: 'manual',
      imageMs: 8000,
      narration: 'mute_video',
      version: 0,
    })
    state = await client.media.setPlayback({ poiId: ids.view, advance: 'auto' })
    expect(state.playback).toMatchObject({ advance: 'auto', imageMs: 8000, version: 1 })

    // 转码在本进程后台跑：等它转好
    let video = state.items.find((i) => i.id === v.id)
    for (let i = 0; i < 60 && video?.transcode.status !== 'ready'; i++) {
      await new Promise((r) => setTimeout(r, 500))
      video = (await client.media.ofPoi({ poiId: ids.view })).items.find((x) => x.id === v.id)
    }
    expect(video?.transcode).toEqual({ status: 'ready', progress: 100, error: null })
    expect(v).toMatchObject({ width: 2000, height: 1000 })
    expect(video).toMatchObject({ width: 1920, height: 960 })
    expect(await client.media.get({ id: v.id })).toMatchObject({ width: 1920, height: 960 })

    state = await client.media.detach({ poiId: ids.view, mediaId: b.id })
    expect(state.items.map((i) => i.id)).toEqual([v.id, a.id])
    await expect(other.media.ofPoi({ poiId: ids.view })).rejects.toMatchObject({
      code: 'POI_NOT_FOUND',
    })
  }, 90_000)

  it('质检与缺语种；机器翻译未配置时说明原因', async () => {
    const q = await client.poiText.quality({ projectId: ids.project })
    expect(q.missing.find((m) => m.lang === 'ko')?.poiIds).toContain(ids.view)
    expect(q.issues.some((i) => i.rule === 'missing_script')).toBe(true)
    expect((await client.poiText.mtStatus({})).configured).toBe(false)
    await expect(
      client.poiText.machineTranslate({ projectId: ids.project, targetLang: 'ko' }),
    ).rejects.toMatchObject({ code: 'MT_NOT_CONFIGURED' })
  })

  it('无关的 uuid 不会命中任何资源', async () => {
    await expect(client.contentImport.get({ id: uuidv7() })).rejects.toMatchObject({
      code: 'IMPORT_NOT_FOUND',
    })
  })

  it('语音：已有成品不重复合成，estimate 与任务 skipped 都正确', async () => {
    const gen = new VoiceService({ ...deps, edgeUrl: 'http://edge.test', factory: () => sine })
    const actor = { tenantId: TENANT, userId: null, scope: undefined }
    const script = 'Test text: the same line for both stops.'
    await client.poiText.upsert({ poiId: ids.gate, lang: 'en', script })
    await client.poiText.upsert({ poiId: ids.hall, lang: 'en', script })

    // 先生成其中一个（同文本同音色，两条共用一个去重键）
    const one = await gen.generate(actor, {
      projectId: ids.project,
      mode: 'selected',
      poiIds: [ids.gate],
      langs: ['en'],
    })
    await gen.drain(TENANT, one.job?.id as string)
    const callsAfterOne = sine.calls

    // 再提交两条：已有一条成品 → 全部计入跳过、不重新合成；新任务只有 1 条待办
    const both = {
      projectId: ids.project,
      mode: 'selected' as const,
      poiIds: [ids.gate, ids.hall],
      langs: ['en'],
    }
    const estimate = await gen.estimate(actor, both)
    expect(estimate.skipped).toBeGreaterThan(0)
    expect(estimate.toSynthesize).toBe(0)
    const job = await gen.generate(actor, both)
    expect(job.outcome).toBe('queued')
    await gen.drain(TENANT, job.job?.id as string)
    const done = await gen.job(actor, job.job?.id as string)
    expect(done.skipped).toBe(estimate.items)
    expect(sine.calls).toBe(callsAfterOne)

    // 同范围再提交：全部已是最新 → 没有要生成的
    expect((await gen.generate(actor, both)).outcome).toBe('nothing')
  }, 120_000)

  it('语音：未开服务时 generate 返回 unconfigured、job=null、不建任务', async () => {
    const off = new VoiceService(deps)
    const actor = { tenantId: TENANT, userId: null, scope: undefined }
    const before = await admin.query<{ n: number }>('select count(*)::int as n from tts_jobs')
    const r = await off.generate(actor, { projectId: ids.project, mode: 'all', langs: ['en'] })
    expect(r.outcome).toBe('unconfigured')
    expect(r.job).toBeNull()
    const after = await admin.query<{ n: number }>('select count(*)::int as n from tts_jobs')
    expect(after.rows[0]?.n).toBe(before.rows[0]?.n)
  })

  it('语音：提供方行不存在时并发首次生成与选择，全部拿到同一提供方、0 个未配置', async () => {
    const tenantId = uuidv7()
    await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
      tenantId,
      '并发语音租户',
      `c-concurrent-${tenantId.slice(0, 8)}`,
    ])
    // 全新的租户：speech_provider_configs 里一条都没有，第一次使用 Edge 要靠并发建行
    const concurrent = new VoiceService({ ...deps, testTone: true, factory: () => sine })
    const actor = { tenantId, userId: null, scope: undefined }
    const texts = ['并发一', '并发二', '并发三', '并发四']
    const [selected, synthesized] = await Promise.all([
      Promise.all(Array.from({ length: 4 }, () => concurrent.select(actor, 'edge-readaloud'))),
      Promise.all(
        texts.map((text) =>
          concurrent.synthesize(tenantId, {
            ssml: `<speak>${text}</speak>`,
            loudness: -16,
            lang: 'zh-Hans',
          }),
        ),
      ),
    ])
    // 选择与生成都按 Edge 算；没有任何一条因为「读到空配置行」被当成未配置
    expect(selected.map((s) => s.active)).toEqual(Array(4).fill('edge-readaloud'))
    expect(synthesized.map((s) => s?.kind)).toEqual(Array(4).fill('edge-readaloud'))
    const { rows } = await admin.query<{ n: number; all_enabled: boolean }>(
      `select count(*)::int as n, bool_and(enabled) as all_enabled
         from speech_provider_configs
        where tenant_id = $1 and kind = 'edge-readaloud' and deleted_at is null`,
      [tenantId],
    )
    expect(rows[0]).toEqual({ n: 1, all_enabled: true })

    // 真没配置（没有边车、也不是测试音调）时仍然明确报未配置，不吞掉
    const trulyOffTenant = uuidv7()
    await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3)', [
      trulyOffTenant,
      '未开语音租户',
      `c-off-${trulyOffTenant.slice(0, 8)}`,
    ])
    const off = new VoiceService(deps)
    const offActor = { tenantId: trulyOffTenant, userId: null, scope: undefined }
    expect(
      await off.synthesize(trulyOffTenant, {
        ssml: '<speak>没开语音</speak>',
        loudness: -16,
        lang: 'zh-Hans',
      }),
    ).toBeNull()
    await expect(off.select(offActor, 'edge-readaloud')).rejects.toMatchObject({
      code: 'TTS_NOT_CONFIGURED',
    })
  }, 120_000)
})
