/**
 * 语音翻译（实时语音翻译第一期第 2 步，多语言与语音 §6.3、§6.4）：提供方配置（租户级，存 speech_provider_configs 的
 * speech-translate 行，密钥走与语音提供方同一套 AES-256-GCM 密文）与「翻译一句话」。
 *
 * 一轮怎么走：
 * 1. 直接指定短语（phraseId / intent）→ 短语库。
 * 2. 原话归一化后正好是一条短语 → 短语库（人工维护的译文、预生成音频、零额度），即便配了提供方。
 * 3. 有可用提供方且支持这一轮（语种、识别）→ 组合档：识别 → 翻译 → 朗读（TTS 管线，译音内联返回、不落存储）。
 * 4. 其余情况一律走短语库，不报错：未配置 / 不支持 / 提供方出错（当次降级，记错误键）。文字按相近说法匹配，
 *    命中给译文与预生成音频，没命中给「可能想说的」；音频轮没有识别能力时返回 needs_selection 请点选。
 * 原音与转写都不保存（§6.6）；会话元数据表随测试台再建。
 */
import type {
  Phrase,
  SpeechTranslateAudio,
  SpeechTranslateStatus,
  SpeechTranslateTurn,
} from '@zhijing/contract'
import {
  and,
  type Database,
  eq,
  isNull,
  speechProviderConfigs,
  tenantSecrets,
  withTenant,
} from '@zhijing/db'
import { pickText } from '@zhijing/pack'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import { last4, SecretBox } from '../content/secret-box.js'
import type { ContentActor, ContentService } from '../content/texts.pg.js'
import type { VoiceService } from '../content/voice.pg.js'
import type { PhrasebookService } from '../phrasebook/service.pg.js'
import {
  CompositeSpeechTranslate,
  PipelineSynthesizer,
  SpeechTranslateError,
  STAGE_TIMEOUT_MS,
} from './composite.js'
import { MATCH_THRESHOLD, type MatchHit, rankPhrases, SUGGEST_THRESHOLD } from './match.js'
import {
  missingFields,
  PRODUCTION_SPEECH_TRANSLATE_PROVIDERS,
  type SpeechTranslateDescriptor,
} from './registry.js'

const KIND = 'speech-translate'
const SECRET_KIND = 'speech-translate-key'
const SUGGESTIONS = 5

type ConfigRow = typeof speechProviderConfigs.$inferSelect
type SecretRow = typeof tenantSecrets.$inferSelect

export interface TurnInput {
  projectId: string
  from: string
  to: string
  text?: string | undefined
  audio?: string | undefined
  phraseId?: string | undefined
  intent?: string | undefined
  speak?: boolean | undefined
}

export class SpeechTranslateService {
  readonly #db: Database
  readonly #content: ContentService
  readonly #voice: VoiceService
  readonly #phrasebook: PhrasebookService
  readonly #secrets: SecretBox
  readonly #providers: readonly SpeechTranslateDescriptor[]
  readonly #timeoutMs: number

  constructor(deps: {
    db: Database
    content: ContentService
    voice: VoiceService
    phrasebook: PhrasebookService
    /** 部署密钥（与 VoiceService 同一个，派生同一把租户密钥） */
    secret: string
    /** 本部署可选的提供方；默认生产登记表（目前为空）。测试注入本地假提供方 */
    providers?: readonly SpeechTranslateDescriptor[]
    timeoutMs?: number
  }) {
    this.#db = deps.db
    this.#content = deps.content
    this.#voice = deps.voice
    this.#phrasebook = deps.phrasebook
    this.#secrets = new SecretBox(deps.secret)
    this.#providers = deps.providers ?? PRODUCTION_SPEECH_TRANSLATE_PROVIDERS
    this.#timeoutMs = deps.timeoutMs ?? STAGE_TIMEOUT_MS
  }

  // ───────────────────────── 配置 ─────────────────────────

  async #row(tenantId: string): Promise<{ config: ConfigRow; secret: SecretRow | null } | null> {
    const [row] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ config: speechProviderConfigs, secret: tenantSecrets })
        .from(speechProviderConfigs)
        .leftJoin(tenantSecrets, eq(tenantSecrets.id, speechProviderConfigs.secretId))
        .where(and(eq(speechProviderConfigs.kind, KIND), isNull(speechProviderConfigs.deletedAt))),
    )
    return row ?? null
  }

  #descriptor(id: string | null | undefined) {
    return this.#providers.find((d) => d.option.id === id) ?? null
  }

  /** 配置可用：启用、提供方在本部署登记、必填项齐全 */
  #usable(row: { config: ConfigRow; secret: SecretRow | null } | null) {
    if (!row?.config.enabled) return null
    const d = this.#descriptor(row.config.provider)
    if (!d) return null
    if (missingFields(d.option, row.config.options, Boolean(row.secret)).length) return null
    return d
  }

  async status(actor: ContentActor): Promise<SpeechTranslateStatus> {
    const row = await this.#row(actor.tenantId)
    const d = this.#usable(row)
    const tts = await this.#voice.activeKind(actor.tenantId)
    const caps = d?.option.capabilities
    return {
      ready: Boolean(d),
      tier: d ? 'cloud' : 'phrasebook',
      active:
        d && caps
          ? {
              provider: d.option.id,
              label: d.option.label,
              capabilities: {
                ...caps,
                synthesize:
                  caps.synthesize ??
                  (tts ? { langs: caps.translate?.langs ?? [], source: 'pipeline' } : null),
              },
            }
          : null,
      synthesizer: { provider: tts },
      providers: this.#providers.map((p) => p.option),
      config: row
        ? {
            provider: row.config.provider ?? '',
            enabled: row.config.enabled,
            options: row.config.options,
            keyLast4: row.secret?.last4 ?? null,
            available: Boolean(this.#descriptor(row.config.provider)),
            updatedAt: row.config.updatedAt.toISOString(),
          }
        : null,
    }
  }

  async configure(
    actor: ContentActor,
    input: {
      provider: string
      enabled: boolean
      options: Record<string, string>
      key?: string | undefined
    },
  ): Promise<SpeechTranslateStatus> {
    const d = this.#descriptor(input.provider)
    if (!d) throw contractError('TRANSLATE_PROVIDER_UNKNOWN', { provider: input.provider })
    // 只收提供方声明过的非密字段；值去首尾空白，空值不存
    const options: Record<string, string> = {}
    for (const f of d.option.fields) {
      const v = input.options[f.key]?.trim()
      if (f.kind !== 'secret' && v) options[f.key] = v
    }
    const key = input.key?.trim() || undefined
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(speechProviderConfigs)
        .where(and(eq(speechProviderConfigs.kind, KIND), isNull(speechProviderConfigs.deletedAt)))
      const switched = existing ? existing.provider !== input.provider : false
      let secretId = existing?.secretId ?? null
      if (key) {
        const values = {
          ciphertext: this.#secrets.seal(key),
          last4: last4(key),
          rotatedAt: new Date(),
        }
        if (secretId)
          await tx.update(tenantSecrets).set(values).where(eq(tenantSecrets.id, secretId))
        else {
          const [s] = await tx
            .insert(tenantSecrets)
            .values({
              tenantId: actor.tenantId,
              kind: SECRET_KIND,
              label: `语音翻译密钥（${d.option.label}）`,
              createdBy: actor.userId,
              ...values,
            })
            .returning({ id: tenantSecrets.id })
          secretId = s?.id ?? null
        }
      } else if (switched && secretId) {
        // 换了提供方又没给新密钥：旧密钥属于别家，作废
        await tx.delete(tenantSecrets).where(eq(tenantSecrets.id, secretId))
        secretId = null
      }
      const missing = missingFields(d.option, options, Boolean(secretId))
      if (missing.length) throw contractError('TRANSLATE_PROVIDER_INCOMPLETE', { fields: missing })
      const values = {
        provider: input.provider,
        options,
        enabled: input.enabled,
        secretId,
        monthlyFreeChars: 0,
        circuit: { failures: 0, openUntil: null },
      }
      if (existing)
        await tx
          .update(speechProviderConfigs)
          .set(values)
          .where(eq(speechProviderConfigs.id, existing.id))
      else
        await tx
          .insert(speechProviderConfigs)
          .values({ tenantId: actor.tenantId, kind: KIND, cloud: 'global', ...values })
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'translate.provider_configured',
        targetType: 'tenant',
        targetId: actor.tenantId,
        ...(existing ? { before: { provider: existing.provider, enabled: existing.enabled } } : {}),
        // 只记字段名与是否换了密钥，不记任何值
        after: {
          provider: input.provider,
          enabled: input.enabled,
          fields: Object.keys(options),
          keyChanged: Boolean(key),
        },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
    })
    return this.status(actor)
  }

  async remove(actor: ContentActor): Promise<SpeechTranslateStatus> {
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(speechProviderConfigs)
        .where(and(eq(speechProviderConfigs.kind, KIND), isNull(speechProviderConfigs.deletedAt)))
      if (!existing) return
      await tx
        .update(speechProviderConfigs)
        .set({ deletedAt: new Date(), secretId: null, enabled: false })
        .where(eq(speechProviderConfigs.id, existing.id))
      if (existing.secretId)
        await tx.delete(tenantSecrets).where(eq(tenantSecrets.id, existing.secretId))
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'translate.provider_removed',
        targetType: 'tenant',
        targetId: actor.tenantId,
        before: { provider: existing.provider },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
    })
    return this.status(actor)
  }

  // ───────────────────────── 翻译一句话 ─────────────────────────

  async turn(actor: ContentActor, input: TurnInput): Promise<SpeechTranslateTurn> {
    const started = performance.now()
    const book = await this.#phrasebook.get(actor, input.projectId)
    for (const lang of [input.from, input.to])
      if (!book.languages.includes(lang)) throw contractError('LANGUAGE_INVALID', { lang })
    const project = await this.#content.project(actor, input.projectId)
    const langRows = await this.#content.languagesOf(
      actor.tenantId,
      input.projectId,
      project.languages,
    )
    const chainSource = {
      defaultLanguage: langRows.find((r) => r.isDefault)?.lang ?? book.languages[0] ?? input.to,
      fallbackLanguages: [] as string[],
      languageSettings: langRows.map((r) => ({
        lang: r.lang,
        displayName: r.displayName,
        fallbackLang: r.fallbackLang,
      })),
    }
    const speak = input.speak !== false
    const enabled = book.phrases.filter((p) => p.enabled)
    const total = () => Math.round(performance.now() - started)

    const fromPhrase = (
      phrase: Phrase,
      score: number,
      extra: Pick<SpeechTranslateTurn, 'reason' | 'errorKey' | 'tier'> & { source?: string },
    ): SpeechTranslateTurn => {
      const shownSource = pickText(chainSource, phrase.texts, input.from)
      const shown = pickText(chainSource, phrase.texts, input.to)
      return {
        tier: extra.tier,
        outcome: 'matched',
        reason: extra.reason,
        errorKey: extra.errorKey,
        source: extra.source
          ? { text: extra.source, lang: input.from, confidence: null }
          : shownSource
            ? { text: shownSource.text, lang: shownSource.lang, confidence: null }
            : null,
        translation: shown
          ? { text: shown.text, lang: shown.lang, fallback: shown.fallback }
          : null,
        audio: speak && shown ? phraseAudio(phrase, shown.lang) : null,
        phrase: { id: phrase.id, intent: phrase.intent, categoryId: phrase.categoryId, score },
        suggestions: [],
        timings: { recognizeMs: null, translateMs: null, synthesizeMs: null, totalMs: total() },
        warnings: [],
      }
    }
    const suggestionsOf = (hits: MatchHit[]) =>
      hits
        .filter((h) => h.score >= SUGGEST_THRESHOLD)
        .slice(0, SUGGESTIONS)
        .flatMap((h) => {
          const phrase = enabled.find((p) => p.id === h.candidate.phraseId)
          if (!phrase) return []
          return [
            {
              phraseId: phrase.id,
              intent: phrase.intent,
              text: h.text,
              lang: h.lang,
              translation: pickText(chainSource, phrase.texts, input.to)?.text ?? null,
              score: Math.round(h.score * 1000) / 1000,
            },
          ]
        })

    // 1. 直接指定短语
    if (input.phraseId || input.intent) {
      const phrase = book.phrases.find((p) =>
        input.phraseId ? p.id === input.phraseId : p.intent === input.intent,
      )
      if (!phrase) throw contractError('PHRASE_NOT_FOUND')
      return fromPhrase(phrase, 1, { tier: 'phrasebook', reason: null, errorKey: null })
    }

    const text = input.text?.trim() || undefined
    const pcm = input.audio && !text ? decodePcm(input.audio) : null
    const hits = text
      ? rankPhrases(
          enabled.map((p) => ({
            phraseId: p.id,
            intent: p.intent,
            categoryId: p.categoryId,
            texts: p.texts,
          })),
          text,
          input.from,
        )
      : []
    const best = hits[0]
    const bestPhrase = best ? enabled.find((p) => p.id === best.candidate.phraseId) : undefined

    // 2. 原话正好是一条短语
    if (best?.score === 1 && bestPhrase && pickText(chainSource, bestPhrase.texts, input.to))
      return fromPhrase(bestPhrase, 1, {
        tier: 'phrasebook',
        reason: 'exact_phrase',
        errorKey: null,
        source: text,
      })

    // 3. 提供方（组合档）
    let reason: 'unconfigured' | 'unsupported' | 'provider_failed' = 'unconfigured'
    let errorKey: string | null = null
    const row = await this.#row(actor.tenantId)
    const d = this.#usable(row)
    if (d) {
      const parts = d.create({
        options: row?.config.options ?? {},
        key: row?.secret ? this.#secrets.open(row.secret.ciphertext) : null,
      })
      const tts = await this.#voice.activeKind(actor.tenantId)
      const provider = new CompositeSpeechTranslate({
        ...parts,
        synthesizer: tts
          ? new PipelineSynthesizer({
              voice: this.#voice,
              actor,
              projectId: input.projectId,
              langs: book.languages,
              provider: tts,
            })
          : null,
        timeoutMs: this.#timeoutMs,
      })
      if (!provider.supports(pcm ? 'audio' : 'text', [input.from], input.to)) reason = 'unsupported'
      else
        try {
          const r = await provider.turn({
            ...(pcm ? { audio: pcm } : { text: text ?? '' }),
            from: [input.from],
            to: input.to,
            speak,
          })
          return {
            tier: 'cloud',
            outcome: 'translated',
            reason: null,
            errorKey: null,
            source: r.source,
            translation: { ...r.translation, fallback: false },
            audio: r.audio
              ? {
                  mime: r.audio.mime,
                  durationMs: r.audio.durationMs,
                  mp3AssetId: null,
                  opusAssetId: null,
                  base64: Buffer.from(r.audio.audio).toString('base64'),
                }
              : null,
            phrase: null,
            suggestions: [],
            timings: { ...r.timings, totalMs: total() },
            warnings: r.warnings,
          }
        } catch (error) {
          reason = 'provider_failed'
          errorKey = error instanceof SpeechTranslateError ? error.key : 'ST_PROVIDER_DOWN'
        }
    }

    // 4. 短语库
    if (!text)
      return {
        tier: 'phrasebook',
        outcome: 'needs_selection',
        reason,
        errorKey,
        source: null,
        translation: null,
        audio: null,
        phrase: null,
        suggestions: [],
        timings: { recognizeMs: null, translateMs: null, synthesizeMs: null, totalMs: total() },
        warnings: [],
      }
    if (best && bestPhrase && best.score >= MATCH_THRESHOLD)
      return fromPhrase(bestPhrase, Math.round(best.score * 1000) / 1000, {
        tier: 'phrasebook',
        reason,
        errorKey,
        source: text,
      })
    return {
      tier: 'phrasebook',
      outcome: 'no_match',
      reason,
      errorKey,
      source: { text, lang: input.from, confidence: null },
      translation: null,
      audio: null,
      phrase: null,
      suggestions: suggestionsOf(hits),
      timings: { recognizeMs: null, translateMs: null, synthesizeMs: null, totalMs: total() },
      warnings: [],
    }
  }
}

/** 短语在某语种的预生成音频（可播放的与过期的都能播；过期只是音色等变了） */
function phraseAudio(phrase: Phrase, lang: string): SpeechTranslateAudio | null {
  const t = phrase.texts.find((x) => x.lang === lang)
  if (!t || !(t.audio.state === 'ready' || t.audio.state === 'stale')) return null
  if (!t.audio.mp3AssetId && !t.audio.opusAssetId) return null
  return {
    mime: t.audio.mp3AssetId ? 'audio/mpeg' : 'audio/ogg',
    durationMs: t.audio.durationMs,
    mp3AssetId: t.audio.mp3AssetId,
    opusAssetId: t.audio.opusAssetId,
    base64: null,
  }
}

/** base64 → 16 bit 小端 PCM；字节数必须是偶数 */
function decodePcm(b64: string): Int16Array {
  const buf = Buffer.from(b64, 'base64')
  if (!buf.length || buf.length % 2)
    throw contractError('VALIDATION_FAILED', {
      issues: [{ path: ['audio'], message: '音频应为 16 kHz 单声道 16 bit PCM' }],
    })
  const out = new Int16Array(buf.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = buf.readInt16LE(i * 2)
  return out
}
