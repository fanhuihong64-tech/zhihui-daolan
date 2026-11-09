import { spawnSync } from 'node:child_process'
import type { AddressInfo } from 'node:net'
import { createDatabase, createPool } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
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
import { PhrasebookService } from '../src/modules/phrasebook/service.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'
import { SpeechTranslateService } from '../src/modules/translate/service.pg.js'
import {
  FakeRecognizer,
  FakeTranslator,
  fakeDescriptor,
  pcmBase64,
} from './fake-speech-translate.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000f1'
const OTHER = '019a5d00-0000-7000-8000-0000000000f2'
const PLAIN = 'secret-for-test-only-ABCD'

/** 确定性的假 TTS（0.3 秒正弦波 WAV），只用来走通朗读管线 */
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
        ...['-hide_banner', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.3'],
        ...['-ar', '48000', '-ac', '1', '-f', 'wav', '-'],
      ],
      { maxBuffer: 1 << 24 },
    )
    return { audio: new Uint8Array(out.stdout), billedChars: req.ssml.length }
  }
}

/**
 * 语音翻译（第 2 步 提供方抽象）：没有提供方时自动走常用短语库、不报错；配置提供方（密钥只存密文、不回明文、审计不记值）；
 * 组合档 识别 → 翻译 → 朗读（复用讲解音频 TTS 管线，译音内联、不落存储）；提供方出错 / 不支持时当次降到短语库；跨租户隔离。
 * 识别与翻译用仅测试的本地假提供方；短语是平台预置的中性问答，不是任何景区的业务数据。
 */
describe.skipIf(!hasTestDatabase())('语音翻译（PostgreSQL + SDK）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let app: FastifyInstance
  let otherApp: FastifyInstance
  let bareApp: FastifyInstance
  let client: ZhijingClient
  let other: ZhijingClient
  let bare: ZhijingClient
  let phrasebook: PhrasebookService
  let storage: MemoryObjectStorage
  const sine = new SineProvider()
  const recognizer = new FakeRecognizer(['zh-Hans', 'en', 'ja'])
  const translator = new FakeTranslator(['zh-Hans', 'en', 'ja'], {
    'zh-Hans>en:测试文本：甲': 'Test text: A',
  })
  const fake = fakeDescriptor({ recognizer, translator })
  let projectId = ''

  beforeAll(async () => {
    database = await createTestDatabase()
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    for (const [id, slug] of [
      [TENANT, 'f1'],
      [OTHER, 'f2'],
    ])
      await admin.query(
        `insert into tenants (id, name, slug, features) values ($1, $2, $3, '{voice}')`,
        [id, slug, slug],
      )
    projectId = (
      await admin.query<{ id: string }>(
        `insert into projects (tenant_id, name, code, status, kind, languages) values ($1, '翻译测试项目', 'ST', 'active', 'park', '{zh-Hans}') returning id`,
        [TENANT],
      )
    ).rows[0]?.id as string
    // 本租户先把 Edge 朗读停用（enabled = false）：前面的用例按「没有合成提供方」验，短语音频用例里再经接口启用
    await admin.query(
      `insert into speech_provider_configs (tenant_id, kind, enabled) values ($1, 'edge-readaloud', false)`,
      [TENANT],
    )
    pool = createPool({ url: database.appUrl })
    const db = createDatabase(pool)
    const projects = new PgProjectRepository(db)
    storage = new MemoryObjectStorage()
    const content = new ContentService({ db, projects })
    const secret = 'test-secret-0123456789abcdef0123456789'
    const voice = new VoiceService({
      db,
      storage,
      content,
      edgeUrl: 'http://edge.test',
      factory: () => sine,
    })
    phrasebook = new PhrasebookService({ db, content, voice })
    const withFake = new SpeechTranslateService({
      db,
      content,
      voice,
      phrasebook,
      secret,
      providers: [fake],
      // 每段限时用生产默认（8 s）。朗读段走真实 TTS 管线（两遍 loudnorm + 编码，各起一次 ffmpeg），
      // 全量并发跑测试时 CPU 被占满会超过 2 s，曾因此偶发 synthesize_failed；超时行为在单测里用假提供方测
    })
    // 生产默认：登记表为空
    const production = new SpeechTranslateService({ db, content, voice, phrasebook, secret })
    const make = async (tenantId: string, speechTranslate: SpeechTranslateService) => {
      const instance = await buildApp({
        logger: false,
        projects,
        content,
        voice,
        phrasebook,
        speechTranslate,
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
    ;({ instance: app, client } = await make(TENANT, withFake))
    ;({ instance: otherApp, client: other } = await make(OTHER, withFake))
    ;({ instance: bareApp, client: bare } = await make(TENANT, production))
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
    await client.phrasebook.importPresets({ projectId })
  }, 120_000)

  afterAll(async () => {
    await app?.close()
    await otherApp?.close()
    await bareApp?.close()
    await pool?.end()
    await admin?.end()
    await database?.drop()
  })

  it('生产默认没有可选提供方：ready = false、tier = phrasebook、没有配置', async () => {
    const s = await bare.speechTranslate.status({})
    expect(s).toEqual({
      ready: false,
      tier: 'phrasebook',
      active: null,
      synthesizer: { provider: null },
      providers: [],
      config: null,
    })
  })

  it('没有提供方：指定意图直接给短语的各语种文字；日文缺时按回退链，音频还没生成为空', async () => {
    const r = await bare.speechTranslate.turn({
      projectId,
      from: 'zh-Hans',
      to: 'en',
      intent: 'toilet',
    })
    expect(r).toMatchObject({
      tier: 'phrasebook',
      outcome: 'matched',
      reason: null,
      source: { text: '请问洗手间在哪里？', lang: 'zh-Hans' },
      translation: { text: 'Where is the restroom?', lang: 'en', fallback: false },
      audio: null,
      phrase: { intent: 'toilet', score: 1 },
    })
    await expect(
      bare.speechTranslate.turn({ projectId, from: 'zh-Hans', to: 'en', intent: 'no_such_intent' }),
    ).rejects.toMatchObject({ code: 'PHRASE_NOT_FOUND' })
  })

  it('没有提供方：原话正好是短语 → exact_phrase；相近说法 → 命中并标 unconfigured；无关 → no_match 不报错', async () => {
    const exact = await bare.speechTranslate.turn({
      projectId,
      from: 'zh-Hans',
      to: 'ja',
      text: '请问洗手间在哪里',
    })
    expect(exact).toMatchObject({
      outcome: 'matched',
      reason: 'exact_phrase',
      translation: { text: 'トイレはどこですか？', lang: 'ja' },
      phrase: { intent: 'toilet', score: 1 },
    })
    const near = await bare.speechTranslate.turn({
      projectId,
      from: 'zh-Hans',
      to: 'ko',
      text: '洗手间在哪',
    })
    expect(near).toMatchObject({ tier: 'phrasebook', outcome: 'matched', reason: 'unconfigured' })
    expect(near.phrase?.intent).toBe('toilet')
    expect(near.phrase?.score).toBeLessThan(1)
    expect(near.translation?.lang).toBe('ko')
    const none = await bare.speechTranslate.turn({
      projectId,
      from: 'zh-Hans',
      to: 'en',
      text: '测试文本：乙',
    })
    expect(none).toMatchObject({
      tier: 'phrasebook',
      outcome: 'no_match',
      reason: 'unconfigured',
      translation: null,
      source: { text: '测试文本：乙', lang: 'zh-Hans' },
    })
    expect(none.suggestions.every((s) => s.score >= 0.2)).toBe(true)
    const partial = await bare.speechTranslate.turn({
      projectId,
      from: 'en',
      to: 'zh-Hans',
      text: 'where is exit please',
    })
    expect(['matched', 'no_match']).toContain(partial.outcome)
    if (partial.outcome === 'no_match') expect(partial.suggestions[0]?.intent).toBe('exit')
    else expect(partial.phrase?.intent).toBe('exit')
  })

  it('没有提供方：音频轮返回 needs_selection（请点选短语）；停用语种被拒；音频格式不对被拒', async () => {
    const r = await bare.speechTranslate.turn({
      projectId,
      from: 'zh-Hans',
      to: 'en',
      audio: pcmBase64('洗手间'),
    })
    expect(r).toMatchObject({
      tier: 'phrasebook',
      outcome: 'needs_selection',
      reason: 'unconfigured',
      source: null,
    })
    await expect(
      bare.speechTranslate.turn({ projectId, from: 'zh-Hans', to: 'fr', intent: 'toilet' }),
    ).rejects.toMatchObject({ code: 'LANGUAGE_INVALID' })
    await expect(
      bare.speechTranslate.turn({ projectId, from: 'zh-Hans', to: 'en', audio: 'AA==' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  })

  it('短语音频生成后，短语库命中带预生成音频（资源 ID，不内联）', async () => {
    await client.voice.select({ kind: 'edge-readaloud' })
    const book = await client.phrasebook.get({ projectId })
    const toilet = book.phrases.find((p) => p.intent === 'toilet')?.id as string
    await client.phrasebook.generateAudio({ projectId, phraseIds: [toilet], langs: ['en'] })
    await phrasebook.drain(TENANT, projectId)
    const r = await bare.speechTranslate.turn({
      projectId,
      from: 'zh-Hans',
      to: 'en',
      intent: 'toilet',
    })
    expect(r.audio).toMatchObject({ mime: 'audio/mpeg', base64: null })
    expect(r.audio?.mp3AssetId).toBeTruthy()
    expect(r.audio?.opusAssetId).toBeTruthy()
    const quiet = await bare.speechTranslate.turn({
      projectId,
      from: 'zh-Hans',
      to: 'en',
      intent: 'toilet',
      speak: false,
    })
    expect(quiet.audio).toBeNull()
  })

  it('配置：未知提供方、必填缺失被拒；保存后只回末 4 位，库里只有密文，审计不记值', async () => {
    await expect(
      client.speechTranslate.configure({ provider: 'no-such', options: {} }),
    ).rejects.toMatchObject({ code: 'TRANSLATE_PROVIDER_UNKNOWN' })
    await expect(
      client.speechTranslate.configure({ provider: 'test-fake', options: { endpoint: 'ftp://x' } }),
    ).rejects.toMatchObject({
      code: 'TRANSLATE_PROVIDER_INCOMPLETE',
      data: { fields: ['endpoint', 'apiKey'] },
    })
    const s = await client.speechTranslate.configure({
      provider: 'test-fake',
      options: { endpoint: ' http://127.0.0.1:9000 ', ignored: 'x' },
      key: PLAIN,
    })
    expect(s).toMatchObject({
      ready: true,
      tier: 'cloud',
      active: { provider: 'test-fake', label: '测试用假提供方' },
      synthesizer: { provider: 'edge-readaloud' },
      config: {
        provider: 'test-fake',
        enabled: true,
        options: { endpoint: 'http://127.0.0.1:9000' },
        keyLast4: 'ABCD',
        available: true,
      },
    })
    expect(s.active?.capabilities.synthesize).toMatchObject({ source: 'pipeline' })
    expect(s.providers.map((p) => p.id)).toEqual(['test-fake'])
    expect(JSON.stringify(s)).not.toContain(PLAIN)
    const { rows } = await admin.query(
      `select s.ciphertext, s.last4, s.kind from speech_provider_configs c join tenant_secrets s on s.id = c.secret_id where c.kind = 'speech-translate'`,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].ciphertext.startsWith('v1.')).toBe(true)
    expect(rows[0].ciphertext).not.toContain(PLAIN)
    expect(rows[0]).toMatchObject({ last4: 'ABCD', kind: 'speech-translate-key' })
    const { rows: audits } = await admin.query(
      `select after from audit_events where action = 'translate.provider_configured'`,
    )
    expect(audits).toHaveLength(1)
    expect(JSON.stringify(audits[0].after)).not.toContain(PLAIN)
    expect(audits[0].after).toMatchObject({ provider: 'test-fake', keyChanged: true })
    // 不传密钥时保留原密钥
    const kept = await client.speechTranslate.configure({
      provider: 'test-fake',
      options: { endpoint: 'http://127.0.0.1:9001' },
    })
    expect(kept.config?.keyLast4).toBe('ABCD')
  })

  it('组合档：文字轮 翻译 → 朗读（TTS 管线，译音内联、不落存储），提供方拿到解密后的密钥', async () => {
    const assetsBefore = (await admin.query(`select count(*)::int as n from assets`)).rows[0].n
    const sineBefore = sine.calls
    const r = await client.speechTranslate.turn({
      projectId,
      from: 'zh-Hans',
      to: 'en',
      text: '测试文本：甲',
    })
    expect(r).toMatchObject({
      tier: 'cloud',
      outcome: 'translated',
      reason: null,
      source: { text: '测试文本：甲', lang: 'zh-Hans' },
      translation: { text: 'Test text: A', lang: 'en', fallback: false },
      audio: { mime: 'audio/mpeg', mp3AssetId: null, opusAssetId: null },
      warnings: [],
    })
    expect(
      Buffer.from(r.audio?.base64 ?? '', 'base64')
        .subarray(0, 3)
        .toString('latin1'),
    ).toMatch(/^(ID3|\xff)/)
    expect(r.timings.translateMs).not.toBeNull()
    expect(r.timings.synthesizeMs).not.toBeNull()
    expect(sine.calls - sineBefore).toBe(1)
    expect((await admin.query(`select count(*)::int as n from assets`)).rows[0].n).toBe(
      assetsBefore,
    )
    expect(fake.seenKeys.at(-1)).toBe(PLAIN)
  })

  it('组合档：音频轮 识别 → 翻译；原话正好是短语时仍用短语库（人工译文、零额度）', async () => {
    const r = await client.speechTranslate.turn({
      projectId,
      from: 'zh-Hans',
      to: 'ja',
      audio: pcmBase64('测试文本：丙'),
      speak: false,
    })
    expect(r).toMatchObject({
      tier: 'cloud',
      outcome: 'translated',
      source: { text: '测试文本：丙', lang: 'zh-Hans', confidence: 0.9 },
      translation: { text: '[ja] 测试文本：丙', lang: 'ja' },
      audio: null,
    })
    expect(r.timings.recognizeMs).not.toBeNull()
    const calls = translator.calls
    const exact = await client.speechTranslate.turn({
      projectId,
      from: 'zh-Hans',
      to: 'en',
      text: '请问出口在哪里？',
    })
    expect(exact).toMatchObject({
      tier: 'phrasebook',
      reason: 'exact_phrase',
      phrase: { intent: 'exit' },
    })
    expect(translator.calls).toBe(calls)
  })

  it('提供方出错当次降到短语库（记错误键）；不支持的语种对走短语库（unsupported）', async () => {
    translator.fail = 'ST_QUOTA_EXCEEDED'
    try {
      const r = await client.speechTranslate.turn({
        projectId,
        from: 'zh-Hans',
        to: 'en',
        text: '洗手间在哪',
      })
      expect(r).toMatchObject({
        tier: 'phrasebook',
        outcome: 'matched',
        reason: 'provider_failed',
        errorKey: 'ST_QUOTA_EXCEEDED',
        phrase: { intent: 'toilet' },
      })
      const audio = await client.speechTranslate.turn({
        projectId,
        from: 'zh-Hans',
        to: 'en',
        audio: pcmBase64('洗手间'),
      })
      expect(audio).toMatchObject({ outcome: 'needs_selection', reason: 'provider_failed' })
    } finally {
      translator.fail = null
    }
    const ko = await client.speechTranslate.turn({
      projectId,
      from: 'zh-Hans',
      to: 'ko',
      text: '洗手间在哪',
    })
    expect(ko).toMatchObject({ tier: 'phrasebook', reason: 'unsupported', outcome: 'matched' })
  })

  it('停用后走短语库；跨租户看不到配置；移除后密钥行删除、审计留痕', async () => {
    await client.speechTranslate.configure({
      provider: 'test-fake',
      enabled: false,
      options: { endpoint: 'http://127.0.0.1:9001' },
    })
    const off = await client.speechTranslate.turn({
      projectId,
      from: 'zh-Hans',
      to: 'en',
      text: '洗手间在哪',
    })
    expect(off).toMatchObject({ tier: 'phrasebook', reason: 'unconfigured' })
    expect((await client.speechTranslate.status({})).config?.enabled).toBe(false)
    expect((await other.speechTranslate.status({})).config).toBeNull()
    const removed = await client.speechTranslate.remove({})
    expect(removed).toMatchObject({ ready: false, tier: 'phrasebook', config: null })
    const { rows } = await admin.query(
      `select count(*)::int as n from tenant_secrets where kind = 'speech-translate-key'`,
    )
    expect(rows[0].n).toBe(0)
    const { rows: audits } = await admin.query(
      `select count(*)::int as n from audit_events where action = 'translate.provider_removed'`,
    )
    expect(audits[0].n).toBe(1)
    // 移除后可再配置（软删除行不占唯一键）
    const again = await client.speechTranslate.configure({
      provider: 'test-fake',
      options: { endpoint: 'http://127.0.0.1:9000' },
      key: PLAIN,
    })
    expect(again.ready).toBe(true)
  })
})
