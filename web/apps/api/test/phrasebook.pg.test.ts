import { spawnSync } from 'node:child_process'
import type { AddressInfo } from 'node:net'
import { packagePhrasebookSchema } from '@zhijing/contract'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { collectPhrasebook } from '@zhijing/pack'
import { createZhijingClient, type ZhijingClient } from '@zhijing/sdk'
import { MemoryObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal } from '../src/context.js'
import type { TtsProvider } from '../src/modules/content/speech.js'
import { ContentService } from '../src/modules/content/texts.pg.js'
import { VoiceService } from '../src/modules/content/voice.pg.js'
import { PHRASE_PRESETS, PRESET_PHRASE_COUNT } from '../src/modules/phrasebook/presets.js'
import { PhrasebookService } from '../src/modules/phrasebook/service.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000e1'
const OTHER = '019a5d00-0000-7000-8000-0000000000e2'

/** 确定性的假提供方（不是业务数据）：每次合成同样一段 0.5 秒正弦波 WAV，只用来测管线、去重、后处理 */
class SineProvider implements TtsProvider {
  readonly id = 'edge-readaloud'
  calls = 0
  fail: 'retry' | 'auth' | null = null
  capabilities() {
    return { formats: ['pcm' as const], maxCharsPerRequest: 3000, ssml: 'full' as const }
  }
  async listVoices() {
    return []
  }
  async synthesize(req: { ssml: string }) {
    this.calls += 1
    if (this.fail === 'auth') {
      const { TtsError } = await import('../src/modules/content/speech.js')
      throw new TtsError('TTS_AUTH_FAILED', 'HTTP 401')
    }
    const out = spawnSync(
      'ffmpeg',
      [
        ...['-hide_banner', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5'],
        ...['-ar', '48000', '-ac', '1', '-f', 'wav', '-'],
      ],
      { maxBuffer: 1 << 24 },
    )
    return { audio: new Uint8Array(out.stdout), billedChars: req.ssml.length }
  }
}

/**
 * 常用短语库（实时语音翻译第一期）：预置导入、增删改、键冲突、语种校验、跨租户隔离、
 * 音频走讲解音频同一条管线（未配置不报错、去重复用、文字改了清音频、音色改了标过期）、内容包收集。
 * 短语是平台预置的中性问答与测试文本，不是任何景区的业务数据。
 */
describe.skipIf(!hasTestDatabase())('常用短语库（PostgreSQL + SDK）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let otherApp: FastifyInstance
  let client: ZhijingClient
  let other: ZhijingClient
  let phrasebook: PhrasebookService
  let storage: MemoryObjectStorage
  const sine = new SineProvider()
  let projectId = ''

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    for (const [id, slug] of [
      [TENANT, 'e1'],
      [OTHER, 'e2'],
    ])
      await admin.query(
        `insert into tenants (id, name, slug, features) values ($1, $2, $3, '{voice}')`,
        [id, slug, slug],
      )
    projectId = (
      await admin.query<{ id: string }>(
        `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '短语测试项目', 'PB', 'active', 'park', '{zh-Hans}') returning id`,
        [TENANT],
      )
    ).rows[0]?.id as string
    // 本租户先把 Edge 朗读停用（enabled = false）：前面的用例按「没配提供方」验，音频用例里再经接口启用
    await admin.query(
      `insert into speech_provider_configs (tenant_id, kind, enabled) values ($1, 'edge-readaloud', false)`,
      [TENANT],
    )
    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const projects = new PgProjectRepository(db)
    storage = new MemoryObjectStorage()
    const content = new ContentService({ db, projects })
    const voice = new VoiceService({
      db,
      storage,
      content,
      edgeUrl: 'http://edge.test',
      factory: () => sine,
    })
    phrasebook = new PhrasebookService({ db, content, voice })
    const make = async (tenantId: string) => {
      const instance = await buildApp({
        logger: false,
        projects,
        content,
        voice,
        phrasebook,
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
    await client.language.update({
      projectId,
      items: [
        { lang: 'zh-Hans', enabled: true, isDefault: true },
        { lang: 'en', enabled: true, isDefault: false },
        { lang: 'ja', enabled: true, isDefault: false, fallbackLang: 'en' },
        { lang: 'ko', enabled: true, isDefault: false, fallbackLang: 'ja' },
        { lang: 'fr', enabled: false, isDefault: false },
      ],
    })
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await otherApp?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('空项目：没有短语，提示可导入全部预置；没配提供方时 provider 为空', async () => {
    const book = await client.phrasebook.get({ projectId })
    expect(book.languages).toEqual(['zh-Hans', 'en', 'ja', 'ko'])
    expect(book.phrases).toEqual([])
    expect(book.presetsAvailable).toBe(PRESET_PHRASE_COUNT)
    expect(book.provider).toBeNull()
  })

  it('导入预置：中英日韩、分类与短语按预置顺序；再导一次全部跳过；审计留痕', async () => {
    const r = await client.phrasebook.importPresets({ projectId })
    expect(r).toEqual({
      categoriesCreated: PHRASE_PRESETS.length,
      phrasesCreated: PRESET_PHRASE_COUNT,
      textsCreated: PRESET_PHRASE_COUNT * 4,
      skipped: 0,
      langsCovered: ['zh-Hans', 'en', 'ja', 'ko'],
    })
    const again = await client.phrasebook.importPresets({ projectId })
    expect(again).toMatchObject({ phrasesCreated: 0, skipped: PRESET_PHRASE_COUNT })
    const book = await client.phrasebook.get({ projectId })
    expect(book.categories.map((c) => c.key)).toEqual(PHRASE_PRESETS.map((c) => c.key))
    expect(book.presetsAvailable).toBe(0)
    const intents = book.phrases.map((p) => p.intent)
    for (const key of ['toilet', 'exit', 'ticket_office', 'first_aid', 'lost_child'])
      expect(intents).toContain(key)
    for (const key of ['opening_hours', 'accessible_path', 'charging', 'storage'])
      expect(intents).toContain(key)
    const toilet = book.phrases.find((p) => p.intent === 'toilet')
    expect(toilet?.texts.map((t) => t.lang)).toEqual(['zh-Hans', 'en', 'ja', 'ko'])
    expect(toilet?.texts.every((t) => t.audio.state === 'none')).toBe(true)
    expect(book.audio).toMatchObject({
      texts: PRESET_PHRASE_COUNT * 4,
      none: PRESET_PHRASE_COUNT * 4,
      missingTexts: 0,
    })
    const { rows } = await admin.query(
      `select count(*)::int as n from audit_events where action = 'phrasebook.presets_imported'`,
    )
    expect(rows[0].n).toBe(2)
  })

  it('分类与短语：键冲突、非项目语种被拒、非空分类不能删、版本冲突', async () => {
    const book = await client.phrasebook.get({ projectId })
    const facilities = book.categories.find((c) => c.key === 'facilities')
    if (!facilities) throw new Error('缺分类')
    await expect(
      client.phrasebook.saveCategory({
        projectId,
        key: 'facilities',
        names: { 'zh-Hans': '重复' },
      }),
    ).rejects.toMatchObject({ code: 'PHRASE_KEY_TAKEN' })
    await expect(
      client.phrasebook.saveCategory({ projectId, key: 'misc', names: { de: 'Sonstiges' } }),
    ).rejects.toMatchObject({ code: 'LANGUAGE_INVALID' })
    await expect(client.phrasebook.removeCategory({ id: facilities.id })).rejects.toMatchObject({
      code: 'PHRASE_CATEGORY_NOT_EMPTY',
    })
    const misc = await client.phrasebook.saveCategory({
      projectId,
      key: 'misc',
      names: { 'zh-Hans': '其他', en: 'Other' },
    })
    expect(misc.sort).toBeGreaterThan(facilities.sort)
    const renamed = await client.phrasebook.saveCategory({
      projectId,
      id: misc.id,
      expectedVersion: misc.version,
      key: 'misc',
      names: { 'zh-Hans': '其他事项' },
    })
    expect(renamed.names).toEqual({ 'zh-Hans': '其他事项' })
    await expect(
      client.phrasebook.saveCategory({
        projectId,
        id: misc.id,
        expectedVersion: misc.version,
        key: 'misc',
        names: {},
      }),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
    await expect(
      client.phrasebook.savePhrase({
        projectId,
        categoryId: misc.id,
        intent: 'toilet',
        texts: [{ lang: 'zh-Hans', text: '重复意图' }],
      }),
    ).rejects.toMatchObject({ code: 'PHRASE_KEY_TAKEN' })
    // 停用的语种（fr）属于项目，可以写；项目里没有的语种（de）被拒
    const p = await client.phrasebook.savePhrase({
      projectId,
      categoryId: misc.id,
      intent: 'test_phrase',
      texts: [
        { lang: 'zh-Hans', text: '测试文本：一。' },
        { lang: 'fr', text: 'Phrase de test.' },
      ],
    })
    expect(p.texts.map((t) => t.lang)).toEqual(['zh-Hans', 'fr'])
    await expect(
      client.phrasebook.savePhrase({
        projectId,
        id: p.id,
        expectedVersion: p.version,
        categoryId: misc.id,
        intent: 'test_phrase',
        texts: [{ lang: 'de', text: 'Testsatz.' }],
      }),
    ).rejects.toMatchObject({ code: 'LANGUAGE_INVALID' })
    // 空字符串删掉该语种
    const cleared = await client.phrasebook.savePhrase({
      projectId,
      id: p.id,
      expectedVersion: p.version,
      categoryId: misc.id,
      intent: 'test_phrase',
      texts: [{ lang: 'fr', text: '' }],
    })
    expect(cleared.texts.map((t) => t.lang)).toEqual(['zh-Hans'])
    const after = await client.phrasebook.get({ projectId })
    expect(after.audio.missingTexts).toBe(3)
    await client.phrasebook.removePhrase({ id: p.id })
    await client.phrasebook.removeCategory({ id: misc.id })
    expect((await client.phrasebook.get({ projectId })).categories.map((c) => c.key)).not.toContain(
      'misc',
    )
  })

  it('跨租户：别的租户看不到也改不了这个项目的短语', async () => {
    const book = await client.phrasebook.get({ projectId })
    await expect(other.phrasebook.get({ projectId })).rejects.toMatchObject({
      code: 'PROJECT_NOT_FOUND',
    })
    await expect(
      other.phrasebook.removePhrase({ id: book.phrases[0]?.id as string }),
    ).rejects.toMatchObject({ code: 'PHRASE_NOT_FOUND' })
    await expect(
      other.phrasebook.removeCategory({ id: book.categories[0]?.id as string }),
    ).rejects.toMatchObject({ code: 'PHRASE_CATEGORY_NOT_FOUND' })
  })

  it('音频：没配提供方返回 unconfigured，不报错', async () => {
    const r = await client.phrasebook.generateAudio({ projectId, langs: ['en'] })
    expect(r).toEqual({ outcome: 'unconfigured', queued: 0, reused: 0, provider: null })
  })

  it('音频：讲解音频同一条管线生成（opus + mp3、−16 LUFS），同样的话只合成一次，文字改了清音频，音色改了标过期', async () => {
    await client.voice.select({ kind: 'edge-readaloud' })
    const book = await client.phrasebook.get({ projectId })
    expect(book.provider).toBe('edge-readaloud')
    const pick = ['toilet', 'exit', 'please_wait'].map(
      (i) => book.phrases.find((p) => p.intent === i)?.id as string,
    )
    // 另建一条与「请稍等」英文相同的短语：同一批里同去重键只合成一次
    const general = book.categories.find((c) => c.key === 'general')?.id as string
    const twin = await client.phrasebook.savePhrase({
      projectId,
      categoryId: general,
      intent: 'please_wait_twin',
      texts: [{ lang: 'en', text: 'One moment, please.' }],
    })
    const r = await client.phrasebook.generateAudio({
      projectId,
      phraseIds: [...pick, twin.id],
      langs: ['en'],
    })
    expect(r).toMatchObject({ outcome: 'queued', queued: 4, reused: 0, provider: 'edge-readaloud' })
    const { rows: events } = await admin.query(
      `select payload from outbox where type = 'ai.phrasebook.audio_queued' order by id desc limit 1`,
    )
    expect(events[0].payload.textIds).toHaveLength(3)
    const before = sine.calls
    await phrasebook.drain(TENANT, projectId)
    expect(sine.calls - before).toBe(3)
    let now = await client.phrasebook.get({ projectId })
    const en = (intent: string) =>
      now.phrases.find((p) => p.intent === intent)?.texts.find((t) => t.lang === 'en')
    for (const i of ['toilet', 'exit', 'please_wait', 'please_wait_twin']) {
      expect(en(i)?.audio.state, i).toBe('ready')
      expect(en(i)?.audio.mp3AssetId).toBeTruthy()
    }
    expect(en('please_wait_twin')?.audio.opusAssetId).toBe(en('please_wait')?.audio.opusAssetId)
    const { rows: loud } = await admin.query(
      `select loudness_lufs from phrase_texts where audio_status = 'ready' limit 1`,
    )
    expect(Math.abs(Number(loud[0].loudness_lufs) + 16)).toBeLessThanOrEqual(1)
    // 再点：没有要生成的；已有同去重键的直接复用（不再合成）
    expect(
      (await client.phrasebook.generateAudio({ projectId, phraseIds: pick, langs: ['en'] }))
        .outcome,
    ).toBe('nothing')
    // 改文字：旧音频清掉（终端不会读出与字幕不符的话）
    const toilet = now.phrases.find((p) => p.intent === 'toilet')
    if (!toilet) throw new Error('缺短语')
    await client.phrasebook.savePhrase({
      projectId,
      id: toilet.id,
      expectedVersion: toilet.version,
      categoryId: toilet.categoryId,
      intent: 'toilet',
      texts: [{ lang: 'en', text: 'Excuse me, where is the restroom?' }],
    })
    now = await client.phrasebook.get({ projectId })
    expect(en('toilet')?.audio).toMatchObject({ state: 'none', opusAssetId: null })
    expect(en('exit')?.audio.state).toBe('ready')
    // 改英文音色：已有音频读的字没错，只标过期
    const langs = await client.language.list({ projectId })
    await client.language.update({
      projectId,
      items: langs.items.map((l) =>
        l.lang === 'en' ? { ...l, voice: 'en-US-GuyNeural' } : { ...l },
      ),
    })
    now = await client.phrasebook.get({ projectId })
    expect(en('exit')?.audio.state).toBe('stale')
    expect(now.audio.stale).toBeGreaterThanOrEqual(3)
  })

  it('音频：不可重试的错误记失败原因，可以再点重试', async () => {
    sine.fail = 'auth'
    const book = await client.phrasebook.get({ projectId })
    const id = book.phrases.find((p) => p.intent === 'exit')?.id as string
    const r = await client.phrasebook.generateAudio({ projectId, phraseIds: [id], langs: ['ja'] })
    expect(r.outcome).toBe('queued')
    await phrasebook.drain(TENANT, projectId)
    let ja = (await client.phrasebook.get({ projectId })).phrases
      .find((p) => p.id === id)
      ?.texts.find((t) => t.lang === 'ja')
    expect(ja?.audio).toMatchObject({ state: 'failed', errorKey: 'TTS_AUTH_FAILED' })
    sine.fail = null
    await client.phrasebook.generateAudio({ projectId, phraseIds: [id], langs: ['ja'] })
    await phrasebook.drain(TENANT, projectId)
    ja = (await client.phrasebook.get({ projectId })).phrases
      .find((p) => p.id === id)
      ?.texts.find((t) => t.lang === 'ja')
    expect(ja?.audio.state).toBe('ready')
  })

  it('内容包：collectPhrasebook 按真实表结构收集，停用短语与停用语种不进包，音频哈希寻址', async () => {
    const book = await client.phrasebook.get({ projectId })
    const lostItem = book.phrases.find((p) => p.intent === 'lost_item')
    if (!lostItem) throw new Error('缺短语')
    await client.phrasebook.savePhrase({
      projectId,
      id: lostItem.id,
      expectedVersion: lostItem.version,
      categoryId: lostItem.categoryId,
      intent: 'lost_item',
      enabled: false,
      texts: [],
    })
    const conn = await pool.connect()
    try {
      await conn.query('begin')
      await conn.query(`select set_config('app.tenant_id', $1, true)`, [TENANT])
      const blobs: string[] = []
      const collected = await collectPhrasebook(
        conn,
        projectId,
        ['zh-Hans', 'en', 'ja', 'ko'],
        async (key, format) => {
          const obj = await storage.get(key)
          if (!obj) throw new Error(`缺文件 ${key}`)
          blobs.push(`${format}:${key}`)
          return { path: `blobs/x.${format}`, sha: 'a'.repeat(64), size: obj.body.length }
        },
      )
      await conn.query('commit')
      const parsed = packagePhrasebookSchema.parse(collected)
      expect(parsed.phrases.map((p) => p.intent)).not.toContain('lost_item')
      expect(parsed.phrases.map((p) => p.intent)).toContain('please_wait_twin')
      const exit = parsed.phrases.find((p) => p.intent === 'exit')
      expect(exit?.texts.map((t) => t.lang)).toEqual(['zh-Hans', 'en', 'ja', 'ko'])
      expect(exit?.audio.map((a) => `${a.lang}.${a.format}`)).toEqual([
        'en.opus',
        'en.mp3',
        'ja.opus',
        'ja.mp3',
      ])
      expect(parsed.categories[0]?.names.map((n) => n.lang)).toEqual(['zh-Hans', 'en', 'ja', 'ko'])
      expect(blobs.length).toBeGreaterThan(0)
    } finally {
      conn.release()
    }
  })
})
