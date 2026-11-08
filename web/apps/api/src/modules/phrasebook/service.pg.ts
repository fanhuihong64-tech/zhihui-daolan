/**
 * 常用短语库（实时语音翻译第一期，多语言与语音 §2.7、§6.4）：分类与短语的增删改、预置景区常用问答、各语种文字、
 * 用讲解音频的同一条 TTS 管线生成音频（VoiceService.textPlan / textTarget / synthesize），随内容包下发（@zhijing/pack）。
 *
 * - 音频去重键与讲解音频同一算法：同样的文字、同样的音色只合成一次；租户里已有同去重键的可播放音频时直接复用。
 * - 文字改了就清掉旧音频（不让终端读出与字幕不符的话）；音色、读音词典、提供方变了只标「过期」，旧音频照样能播。
 * - 生成走 Outbox 事件 ai.phrasebook.audio_queued → pg-boss 队列 phrase-synthesize（每条一个任务），与讲解音频同一做法；
 *   单测与无队列环境用 drain() 逐条跑完。
 * - 读（浏览、试听）要 ai.livetranslate.use，写与生成要 ai.livetranslate.configure；数据范围按项目（与内容模块一致）。
 */
import { createHash } from 'node:crypto'
import type {
  Phrase,
  PhraseAudioState,
  Phrasebook,
  PhrasebookAudioResult,
  PhrasebookPresetResult,
  PhraseCategory,
} from '@zhijing/contract'
import { normalizeContent, uuidv7 } from '@zhijing/core'
import {
  and,
  appendToOutbox,
  asc,
  type Database,
  eq,
  inArray,
  isNull,
  type PhraseCategoryRow,
  type PhraseRow,
  type PhraseTextRow,
  phraseCategories,
  phrases,
  phraseTexts,
  sql,
  type Transaction,
  withTenant,
} from '@zhijing/db'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import { buildEvent } from '../../events.js'
import { TtsError } from '../content/speech.js'
import type { ContentActor, ContentService } from '../content/texts.pg.js'
import type { TextPlan, VoiceService } from '../content/voice.pg.js'
import { PHRASE_PRESETS, PRESET_LANGS } from './presets.js'

/** 可重试错误的最多尝试次数（与讲解音频一致，pg-boss 指数退避） */
export const PHRASE_MAX_ATTEMPTS = 5

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const textHash = (text: string) => sha256(normalizeContent(text))
const iso = (d: Date | null) => (d ? d.toISOString() : null)
const isUniqueViolation = (e: unknown) =>
  (e as { code?: string })?.code === '23505' ||
  (e as { cause?: { code?: string } })?.cause?.code === '23505'

export class PhrasebookService {
  readonly #db: Database
  readonly #content: ContentService
  readonly #voice: VoiceService
  /** 生成请求入队（server.ts 接 pg-boss；单测不接，直接 drain） */
  enqueue: ((items: { tenantId: string; textId: string }[]) => Promise<void>) | null = null

  constructor(deps: { db: Database; content: ContentService; voice: VoiceService }) {
    this.#db = deps.db
    this.#content = deps.content
    this.#voice = deps.voice
  }

  async #audit(
    tx: Transaction,
    actor: ContentActor,
    entry: Omit<Parameters<typeof appendAudit>[1], 'tenantId' | 'actorUserId'>,
  ) {
    await appendAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      ...entry,
      ...(actor.ip ? { ip: actor.ip } : {}),
      userAgent: actor.userAgent,
      ...(actor.traceId ? { traceId: actor.traceId } : {}),
    })
  }

  /** 项目语种（全部，含停用）与启用语种（默认语种在前） */
  async #langs(actor: ContentActor, projectId: string) {
    const project = await this.#content.project(actor, projectId)
    const rows = await this.#content.languagesOf(actor.tenantId, projectId, project.languages)
    const enabled = rows
      .filter((r) => r.enabled)
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.sort - b.sort)
      .map((r) => r.lang)
    return { all: new Set(rows.map((r) => r.lang)), enabled }
  }

  #state(row: PhraseTextRow, plan: TextPlan): PhraseAudioState {
    if (row.audioStatus === 'pending') return 'pending'
    if (row.audioStatus === 'failed') return 'failed'
    if (row.audioStatus !== 'ready' || !row.opusAssetId) return 'none'
    const target = this.#voice.textTarget(plan, row.lang, row.text)
    return target && target.synth === row.synthHash ? 'ready' : 'stale'
  }

  #toPhrase(p: PhraseRow, texts: PhraseTextRow[], plan: TextPlan, order: string[]): Phrase {
    const rank = (l: string) => {
      const i = order.indexOf(l)
      return i < 0 ? order.length : i
    }
    return {
      id: p.id,
      projectId: p.projectId,
      categoryId: p.categoryId,
      intent: p.intent,
      sort: p.sort,
      enabled: p.enabled,
      presetKey: p.presetKey,
      version: p.version,
      updatedAt: p.updatedAt.toISOString(),
      texts: texts
        .filter((t) => t.phraseId === p.id)
        .sort((a, b) => rank(a.lang) - rank(b.lang) || a.lang.localeCompare(b.lang))
        .map((t) => ({
          lang: t.lang,
          text: t.text,
          audio: {
            state: this.#state(t, plan),
            opusAssetId: t.opusAssetId,
            mp3AssetId: t.mp3AssetId,
            durationMs: t.durationMs,
            provider: t.provider,
            voice: t.voice,
            errorKey: t.errorKey,
            generatedAt: iso(t.audioAt),
          },
        })),
    }
  }

  #toCategory(c: PhraseCategoryRow, phraseCount: number): PhraseCategory {
    return {
      id: c.id,
      projectId: c.projectId,
      key: c.key,
      names: c.names ?? {},
      sort: c.sort,
      presetKey: c.presetKey,
      phraseCount,
      version: c.version,
    }
  }

  async #rows(tenantId: string, projectId: string) {
    return withTenant(this.#db, tenantId, async (tx) => {
      const categories = await tx
        .select()
        .from(phraseCategories)
        .where(and(eq(phraseCategories.projectId, projectId), isNull(phraseCategories.deletedAt)))
        .orderBy(asc(phraseCategories.sort), asc(phraseCategories.key))
      const phraseRows = await tx
        .select()
        .from(phrases)
        .where(and(eq(phrases.projectId, projectId), isNull(phrases.deletedAt)))
        .orderBy(asc(phrases.sort), asc(phrases.intent))
      const texts = await tx
        .select()
        .from(phraseTexts)
        .where(and(eq(phraseTexts.projectId, projectId), isNull(phraseTexts.deletedAt)))
      return { categories, phrases: phraseRows, texts }
    })
  }

  // ───────────────────────── 读 ─────────────────────────

  async get(actor: ContentActor, projectId: string): Promise<Phrasebook> {
    const langs = await this.#langs(actor, projectId)
    const plan = await this.#voice.textPlan(actor, projectId)
    const rows = await this.#rows(actor.tenantId, projectId)
    const live = new Set(rows.categories.map((c) => c.id))
    const list = rows.phrases.filter((p) => live.has(p.categoryId))
    const counts = new Map<string, number>()
    for (const p of list) counts.set(p.categoryId, (counts.get(p.categoryId) ?? 0) + 1)
    const audio = { texts: 0, ready: 0, stale: 0, none: 0, pending: 0, failed: 0, missingTexts: 0 }
    const out = list.map((p) => this.#toPhrase(p, rows.texts, plan, langs.enabled))
    for (const p of out) {
      if (!p.enabled) continue
      for (const lang of langs.enabled) {
        const t = p.texts.find((x) => x.lang === lang)
        if (!t) {
          audio.missingTexts++
          continue
        }
        audio.texts++
        audio[t.audio.state]++
      }
    }
    const intents = new Set(list.map((p) => p.intent))
    const presetsAvailable = langs.enabled.some((l) =>
      (PRESET_LANGS as readonly string[]).includes(l),
    )
      ? PHRASE_PRESETS.reduce(
          (n, c) => n + c.phrases.filter((ph) => !intents.has(ph.intent)).length,
          0,
        )
      : 0
    return {
      languages: langs.enabled,
      categories: rows.categories.map((c) => this.#toCategory(c, counts.get(c.id) ?? 0)),
      phrases: out,
      audio,
      presetsAvailable,
      provider: await this.#voice.activeKind(actor.tenantId),
    }
  }

  async #phrase(actor: ContentActor, id: string) {
    const [row] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(phrases)
        .where(and(eq(phrases.id, id), isNull(phrases.deletedAt))),
    )
    if (!row) throw contractError('PHRASE_NOT_FOUND', {})
    await this.#content.project(actor, row.projectId)
    return row
  }

  async #category(actor: ContentActor, id: string, projectId?: string) {
    const [row] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(phraseCategories)
        .where(and(eq(phraseCategories.id, id), isNull(phraseCategories.deletedAt))),
    )
    if (!row || (projectId && row.projectId !== projectId))
      throw contractError('PHRASE_CATEGORY_NOT_FOUND', {})
    await this.#content.project(actor, row.projectId)
    return row
  }

  async #phraseDto(actor: ContentActor, id: string): Promise<Phrase> {
    const row = await this.#phrase(actor, id)
    const langs = await this.#langs(actor, row.projectId)
    const plan = await this.#voice.textPlan(actor, row.projectId)
    const texts = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(phraseTexts)
        .where(and(eq(phraseTexts.phraseId, id), isNull(phraseTexts.deletedAt))),
    )
    return this.#toPhrase(row, texts, plan, langs.enabled)
  }

  // ───────────────────────── 预置 ─────────────────────────

  /**
   * 复制平台预置短语：分类按键复用（已有就不动它的名称），短语按意图键幂等（已有就跳过、不覆盖人工改过的文字）；
   * 只写项目启用语种里预置覆盖到的（中英日韩）。新分类排在已有分类之后。
   */
  async importPresets(actor: ContentActor, projectId: string): Promise<PhrasebookPresetResult> {
    const langs = await this.#langs(actor, projectId)
    const covered = langs.enabled.filter((l) => (PRESET_LANGS as readonly string[]).includes(l))
    const result: PhrasebookPresetResult = {
      categoriesCreated: 0,
      phrasesCreated: 0,
      textsCreated: 0,
      skipped: 0,
      langsCovered: covered,
    }
    if (!covered.length) return result
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const cats = await tx
        .select()
        .from(phraseCategories)
        .where(and(eq(phraseCategories.projectId, projectId), isNull(phraseCategories.deletedAt)))
      const existing = await tx
        .select({ intent: phrases.intent })
        .from(phrases)
        .where(and(eq(phrases.projectId, projectId), isNull(phrases.deletedAt)))
      const intents = new Set(existing.map((p) => p.intent))
      let nextSort = cats.reduce((m, c) => Math.max(m, c.sort + 10), 0)
      for (const preset of PHRASE_PRESETS) {
        const todo = preset.phrases.filter((p) => !intents.has(p.intent))
        result.skipped += preset.phrases.length - todo.length
        if (!todo.length) continue
        let category = cats.find((c) => c.key === preset.key)
        if (!category) {
          const names = Object.fromEntries(covered.map((l) => [l, preset.names[l as 'en']]))
          const [created] = await tx
            .insert(phraseCategories)
            .values({
              tenantId: actor.tenantId,
              projectId,
              key: preset.key,
              names,
              sort: nextSort,
              presetKey: preset.key,
              createdBy: actor.userId,
              updatedBy: actor.userId,
            })
            .returning()
          category = created as PhraseCategoryRow
          cats.push(category)
          nextSort += 10
          result.categoriesCreated++
        }
        for (const p of todo) {
          const sort = preset.phrases.indexOf(p) * 10
          const id = uuidv7()
          await tx.insert(phrases).values({
            id,
            tenantId: actor.tenantId,
            projectId,
            categoryId: category.id,
            intent: p.intent,
            sort,
            presetKey: p.intent,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          })
          await tx.insert(phraseTexts).values(
            covered.map((lang) => ({
              tenantId: actor.tenantId,
              projectId,
              phraseId: id,
              lang,
              text: p.texts[lang as 'en'],
              textHash: textHash(p.texts[lang as 'en']),
              createdBy: actor.userId,
              updatedBy: actor.userId,
            })),
          )
          intents.add(p.intent)
          result.phrasesCreated++
          result.textsCreated += covered.length
        }
      }
      await this.#audit(tx, actor, {
        action: 'phrasebook.presets_imported',
        targetType: 'project',
        targetId: projectId,
        after: { ...result },
      })
    })
    return result
  }

  // ───────────────────────── 分类 ─────────────────────────

  #checkLangs(all: Set<string>, langs: string[]) {
    const bad = langs.filter((l) => !all.has(l))
    if (bad.length)
      throw contractError('LANGUAGE_INVALID', {
        detail: `项目里没有这些语种：${bad.join('、')}（先在项目语言设置里添加）`,
      })
  }

  async saveCategory(
    actor: ContentActor,
    input: {
      projectId: string
      id?: string | undefined
      expectedVersion?: number | undefined
      key: string
      names: Record<string, string>
      sort?: number | undefined
    },
  ): Promise<PhraseCategory> {
    const langs = await this.#langs(actor, input.projectId)
    const names = Object.fromEntries(
      Object.entries(input.names)
        .map(([l, t]) => [l, t.trim()] as const)
        .filter(([, t]) => t),
    )
    this.#checkLangs(langs.all, Object.keys(names))
    try {
      const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
        let saved: PhraseCategoryRow
        if (input.id) {
          const [cur] = await tx
            .select()
            .from(phraseCategories)
            .where(and(eq(phraseCategories.id, input.id), isNull(phraseCategories.deletedAt)))
          if (!cur || cur.projectId !== input.projectId)
            throw contractError('PHRASE_CATEGORY_NOT_FOUND', {})
          if (input.expectedVersion !== undefined && cur.version !== input.expectedVersion)
            throw contractError('VERSION_CONFLICT', {
              currentVersion: cur.version,
              updatedAt: cur.updatedAt.toISOString(),
              updatedBy: cur.updatedBy,
            })
          const [u] = await tx
            .update(phraseCategories)
            .set({
              key: input.key,
              names,
              sort: input.sort ?? cur.sort,
              version: cur.version + 1,
              updatedBy: actor.userId,
            })
            .where(and(eq(phraseCategories.id, cur.id), eq(phraseCategories.version, cur.version)))
            .returning()
          if (!u)
            throw contractError('VERSION_CONFLICT', {
              currentVersion: cur.version + 1,
              updatedAt: new Date().toISOString(),
              updatedBy: null,
            })
          saved = u
        } else {
          const [max] = await tx
            .select({ sort: sql<number>`coalesce(max(${phraseCategories.sort}), -10)::int` })
            .from(phraseCategories)
            .where(
              and(
                eq(phraseCategories.projectId, input.projectId),
                isNull(phraseCategories.deletedAt),
              ),
            )
          const [c] = await tx
            .insert(phraseCategories)
            .values({
              tenantId: actor.tenantId,
              projectId: input.projectId,
              key: input.key,
              names,
              sort: input.sort ?? (max?.sort ?? -10) + 10,
              createdBy: actor.userId,
              updatedBy: actor.userId,
            })
            .returning()
          saved = c as PhraseCategoryRow
        }
        await this.#audit(tx, actor, {
          action: 'phrasebook.category_saved',
          targetType: 'phrase_category',
          targetId: saved.id,
          targetLabel: saved.key,
          after: { key: saved.key, names, sort: saved.sort },
        })
        return saved
      })
      const [count] = await withTenant(this.#db, actor.tenantId, (tx) =>
        tx
          .select({ n: sql<number>`count(*)::int` })
          .from(phrases)
          .where(and(eq(phrases.categoryId, row.id), isNull(phrases.deletedAt))),
      )
      return this.#toCategory(row, count?.n ?? 0)
    } catch (error) {
      if (isUniqueViolation(error)) throw contractError('PHRASE_KEY_TAKEN', { key: input.key })
      throw error
    }
  }

  async removeCategory(actor: ContentActor, id: string) {
    const row = await this.#category(actor, id)
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [count] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(phrases)
        .where(and(eq(phrases.categoryId, id), isNull(phrases.deletedAt)))
      if ((count?.n ?? 0) > 0)
        throw contractError('PHRASE_CATEGORY_NOT_EMPTY', { phrases: count?.n ?? 0 })
      await tx
        .update(phraseCategories)
        .set({ deletedAt: new Date(), version: row.version + 1, updatedBy: actor.userId })
        .where(eq(phraseCategories.id, id))
      await this.#audit(tx, actor, {
        action: 'phrasebook.category_deleted',
        targetType: 'phrase_category',
        targetId: id,
        targetLabel: row.key,
      })
    })
    return { removed: true }
  }

  // ───────────────────────── 短语 ─────────────────────────

  async savePhrase(
    actor: ContentActor,
    input: {
      projectId: string
      id?: string | undefined
      expectedVersion?: number | undefined
      categoryId: string
      intent: string
      enabled?: boolean | undefined
      sort?: number | undefined
      texts: { lang: string; text: string }[]
    },
  ): Promise<Phrase> {
    const langs = await this.#langs(actor, input.projectId)
    this.#checkLangs(
      langs.all,
      input.texts.map((t) => t.lang),
    )
    await this.#category(actor, input.categoryId, input.projectId)
    let phraseId: string
    try {
      phraseId = await withTenant(this.#db, actor.tenantId, async (tx) => {
        let row: PhraseRow
        if (input.id) {
          const [cur] = await tx
            .select()
            .from(phrases)
            .where(and(eq(phrases.id, input.id), isNull(phrases.deletedAt)))
          if (!cur || cur.projectId !== input.projectId) throw contractError('PHRASE_NOT_FOUND', {})
          if (input.expectedVersion !== undefined && cur.version !== input.expectedVersion)
            throw contractError('VERSION_CONFLICT', {
              currentVersion: cur.version,
              updatedAt: cur.updatedAt.toISOString(),
              updatedBy: cur.updatedBy,
            })
          const [u] = await tx
            .update(phrases)
            .set({
              categoryId: input.categoryId,
              intent: input.intent,
              enabled: input.enabled ?? cur.enabled,
              sort: input.sort ?? cur.sort,
              version: cur.version + 1,
              updatedBy: actor.userId,
            })
            .where(and(eq(phrases.id, cur.id), eq(phrases.version, cur.version)))
            .returning()
          if (!u)
            throw contractError('VERSION_CONFLICT', {
              currentVersion: cur.version + 1,
              updatedAt: new Date().toISOString(),
              updatedBy: null,
            })
          row = u
        } else {
          const [max] = await tx
            .select({ sort: sql<number>`coalesce(max(${phrases.sort}), -10)::int` })
            .from(phrases)
            .where(and(eq(phrases.categoryId, input.categoryId), isNull(phrases.deletedAt)))
          const [c] = await tx
            .insert(phrases)
            .values({
              tenantId: actor.tenantId,
              projectId: input.projectId,
              categoryId: input.categoryId,
              intent: input.intent,
              enabled: input.enabled ?? true,
              sort: input.sort ?? (max?.sort ?? -10) + 10,
              createdBy: actor.userId,
              updatedBy: actor.userId,
            })
            .returning()
          row = c as PhraseRow
        }
        const current = await tx
          .select()
          .from(phraseTexts)
          .where(and(eq(phraseTexts.phraseId, row.id), isNull(phraseTexts.deletedAt)))
        const changed: string[] = []
        for (const t of input.texts) {
          const text = normalizeContent(t.text)
          const cur = current.find((c) => c.lang === t.lang)
          if (!text) {
            if (cur) {
              await tx
                .update(phraseTexts)
                .set({ deletedAt: new Date(), version: cur.version + 1, updatedBy: actor.userId })
                .where(eq(phraseTexts.id, cur.id))
              changed.push(t.lang)
            }
            continue
          }
          const hash = textHash(text)
          if (cur && cur.textHash === hash) continue
          changed.push(t.lang)
          if (cur)
            // 文字变了：清掉旧音频（终端不能读出与字幕不符的话），等「生成音频」重做
            await tx
              .update(phraseTexts)
              .set({
                text,
                textHash: hash,
                audioStatus: 'none',
                synthHash: null,
                provider: null,
                voice: null,
                opusAssetId: null,
                mp3AssetId: null,
                durationMs: null,
                loudnessLufs: null,
                errorKey: null,
                audioAt: null,
                version: cur.version + 1,
                updatedBy: actor.userId,
              })
              .where(eq(phraseTexts.id, cur.id))
          else
            await tx.insert(phraseTexts).values({
              tenantId: actor.tenantId,
              projectId: input.projectId,
              phraseId: row.id,
              lang: t.lang,
              text,
              textHash: hash,
              createdBy: actor.userId,
              updatedBy: actor.userId,
            })
        }
        await this.#audit(tx, actor, {
          action: 'phrasebook.phrase_saved',
          targetType: 'phrase',
          targetId: row.id,
          targetLabel: row.intent,
          after: { intent: row.intent, enabled: row.enabled, changedLangs: changed },
        })
        return row.id
      })
    } catch (error) {
      if (isUniqueViolation(error)) throw contractError('PHRASE_KEY_TAKEN', { key: input.intent })
      throw error
    }
    return this.#phraseDto(actor, phraseId)
  }

  async removePhrase(actor: ContentActor, id: string) {
    const row = await this.#phrase(actor, id)
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const now = new Date()
      await tx
        .update(phrases)
        .set({ deletedAt: now, version: row.version + 1, updatedBy: actor.userId })
        .where(eq(phrases.id, id))
      await tx
        .update(phraseTexts)
        .set({ deletedAt: now, updatedBy: actor.userId })
        .where(and(eq(phraseTexts.phraseId, id), isNull(phraseTexts.deletedAt)))
      await this.#audit(tx, actor, {
        action: 'phrasebook.phrase_deleted',
        targetType: 'phrase',
        targetId: id,
        targetLabel: row.intent,
      })
    })
    return { removed: true }
  }

  // ───────────────────────── 音频 ─────────────────────────

  /**
   * 生成音频：范围内（启用短语 × 启用语种，可限定短语与语种）没音频、过期或失败的（force 时连可播放的也重做；排队中的不动）。
   * 同去重键在租户里已有可播放音频的直接复用；同一批里同去重键的只合成第一条，其余等它出来后一起填上。
   */
  async generateAudio(
    actor: ContentActor,
    input: {
      projectId: string
      phraseIds?: string[] | undefined
      langs?: string[] | undefined
      force?: boolean | undefined
    },
  ): Promise<PhrasebookAudioResult> {
    const langs = await this.#langs(actor, input.projectId)
    const kind = await this.#voice.activeKind(actor.tenantId)
    if (!kind) return { outcome: 'unconfigured', queued: 0, reused: 0, provider: null }
    const plan = await this.#voice.textPlan(actor, input.projectId)
    const rows = await this.#rows(actor.tenantId, input.projectId)
    const live = new Set(rows.categories.map((c) => c.id))
    const enabledPhrases = new Set(
      rows.phrases
        .filter(
          (p) =>
            p.enabled &&
            live.has(p.categoryId) &&
            (!input.phraseIds?.length || input.phraseIds.includes(p.id)),
        )
        .map((p) => p.id),
    )
    const wantLangs = new Set(
      langs.enabled.filter((l) => !input.langs?.length || input.langs.includes(l)),
    )
    const todo: { row: PhraseTextRow; synth: string }[] = []
    for (const t of rows.texts) {
      if (!enabledPhrases.has(t.phraseId) || !wantLangs.has(t.lang)) continue
      const state = this.#state(t, plan)
      if (state === 'pending') continue
      if (state === 'ready' && !input.force) continue
      const target = this.#voice.textTarget(plan, t.lang, t.text)
      if (target) todo.push({ row: t, synth: target.synth })
    }
    if (!todo.length) return { outcome: 'nothing', queued: 0, reused: 0, provider: kind }
    let reused = 0
    const queued: string[] = []
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const synths = [...new Set(todo.map((t) => t.synth))]
      const ready = input.force
        ? []
        : await tx
            .select()
            .from(phraseTexts)
            .where(
              and(
                inArray(phraseTexts.synthHash, synths),
                eq(phraseTexts.audioStatus, 'ready'),
                isNull(phraseTexts.deletedAt),
              ),
            )
      const first = new Set<string>()
      for (const t of todo) {
        const hit = ready.find((r) => r.synthHash === t.synth && r.opusAssetId)
        if (hit) {
          await tx
            .update(phraseTexts)
            .set(PhrasebookService.copyAudio(hit))
            .where(eq(phraseTexts.id, t.row.id))
          reused++
          continue
        }
        await tx
          .update(phraseTexts)
          .set({ audioStatus: 'pending', errorKey: null })
          .where(eq(phraseTexts.id, t.row.id))
        // 同一批里同去重键只排第一条，其余在它完成时一起填上（processText 里按去重键回填）
        if (!first.has(t.synth)) {
          first.add(t.synth)
          queued.push(t.row.id)
        }
      }
      if (queued.length)
        await appendToOutbox(tx, [
          buildEvent('ai.phrasebook.audio_queued', {
            tenantId: actor.tenantId,
            traceId: actor.traceId,
            payload: { projectId: input.projectId, textIds: queued },
          }),
        ])
      await this.#audit(tx, actor, {
        action: 'phrasebook.audio_requested',
        targetType: 'project',
        targetId: input.projectId,
        after: { provider: kind, queued: queued.length, reused, force: Boolean(input.force) },
      })
    })
    return {
      outcome: 'queued',
      queued: todo.length - reused,
      reused,
      provider: kind,
    }
  }

  static copyAudio(from: PhraseTextRow) {
    return {
      audioStatus: 'ready' as const,
      synthHash: from.synthHash,
      provider: from.provider,
      voice: from.voice,
      opusAssetId: from.opusAssetId,
      mp3AssetId: from.mp3AssetId,
      durationMs: from.durationMs,
      loudnessLufs: from.loudnessLufs,
      errorKey: null,
      audioAt: from.audioAt ?? new Date(),
    }
  }

  /** Outbox 事件 → 队列：每条一个任务 */
  async dispatch(tenantId: string, textIds: string[]) {
    if (this.enqueue) await this.enqueue(textIds.map((textId) => ({ tenantId, textId })))
    return textIds.length
  }

  /**
   * 处理一条（队列 worker，至少一次）：不是排队中的跳过；文字在排队期间变了作废；同去重键已有可播放的复用；
   * 否则走讲解音频同一条管线合成（限速、熔断、响度归一、opus + mp3、存储、用量）。成功或最终失败时，
   * 同租户里同去重键还在排队的条目一起填上结果。可重试错误在尝试次数内抛出，交给 pg-boss 退避。
   */
  async processText(
    tenantId: string,
    textId: string,
    attempt = 1,
  ): Promise<'done' | 'reused' | 'failed' | 'noop'> {
    const [row] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ text: phraseTexts, phrase: phrases })
        .from(phraseTexts)
        .innerJoin(phrases, eq(phrases.id, phraseTexts.phraseId))
        .where(and(eq(phraseTexts.id, textId), isNull(phraseTexts.deletedAt))),
    )
    if (!row || row.text.audioStatus !== 'pending' || row.phrase.deletedAt) return 'noop'
    const actor: ContentActor = { tenantId, userId: null, scope: undefined }
    const plan = await this.#voice.textPlan(actor, row.text.projectId)
    const target = this.#voice.textTarget(plan, row.text.lang, row.text.text)
    if (!target) {
      await this.#setStatus(tenantId, [textId], { audioStatus: 'none' })
      return 'noop'
    }
    const [ready] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(phraseTexts)
        .where(
          and(
            eq(phraseTexts.synthHash, target.synth),
            eq(phraseTexts.audioStatus, 'ready'),
            isNull(phraseTexts.deletedAt),
          ),
        )
        .limit(1),
    )
    if (ready?.opusAssetId) {
      await this.#fill(tenantId, textId, target.synth, PhrasebookService.copyAudio(ready))
      return 'reused'
    }
    let result: Awaited<ReturnType<VoiceService['synthesize']>>
    try {
      result = await this.#voice.synthesize(tenantId, {
        ssml: target.ssml,
        loudness: target.loudness,
        lang: target.lang,
      })
    } catch (error) {
      const tts =
        error instanceof TtsError
          ? error
          : new TtsError('TTS_PROVIDER_DOWN', (error as Error).message)
      if (tts.retryable && attempt < PHRASE_MAX_ATTEMPTS) {
        await this.#setStatus(tenantId, [textId], { errorKey: tts.key })
        throw tts
      }
      await this.#fill(tenantId, textId, target.synth, {
        audioStatus: 'failed',
        errorKey: tts.key,
      })
      return 'failed'
    }
    if (!result) {
      await this.#fill(tenantId, textId, target.synth, {
        audioStatus: 'failed',
        errorKey: 'TTS_NOT_CONFIGURED',
      })
      return 'failed'
    }
    await this.#fill(tenantId, textId, target.synth, {
      audioStatus: 'ready',
      synthHash: target.synth,
      provider: result.kind,
      voice: target.voice.voice,
      opusAssetId: result.opus.id,
      mp3AssetId: result.mp3.id,
      durationMs: result.processed.durationMs,
      loudnessLufs: result.processed.loudnessLufs,
      errorKey: null,
      audioAt: new Date(),
    })
    return 'done'
  }

  async #setStatus(
    tenantId: string,
    ids: string[],
    patch: Partial<typeof phraseTexts.$inferInsert>,
  ) {
    await withTenant(this.#db, tenantId, (tx) =>
      tx.update(phraseTexts).set(patch).where(inArray(phraseTexts.id, ids)),
    )
  }

  /** 写这一条，并把同租户里同去重键、还在排队（且文字仍对应这个去重键）的条目一起填上 */
  async #fill(
    tenantId: string,
    textId: string,
    synth: string,
    patch: Partial<typeof phraseTexts.$inferInsert>,
  ) {
    await this.#setStatus(tenantId, [textId], patch)
    const pending = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(phraseTexts)
        .where(and(eq(phraseTexts.audioStatus, 'pending'), isNull(phraseTexts.deletedAt))),
    )
    if (!pending.length) return
    const byProject = new Map<string, PhraseTextRow[]>()
    for (const p of pending) byProject.set(p.projectId, [...(byProject.get(p.projectId) ?? []), p])
    const same: string[] = []
    for (const [projectId, list] of byProject) {
      const plan = await this.#voice.textPlan(
        { tenantId, userId: null, scope: undefined },
        projectId,
      )
      for (const p of list)
        if (this.#voice.textTarget(plan, p.lang, p.text)?.synth === synth) same.push(p.id)
    }
    if (same.length) await this.#setStatus(tenantId, same, patch)
  }

  /** 单测与无队列环境：把项目里排队中的条目逐条跑完（可重试错误按次数重试） */
  async drain(tenantId: string, projectId: string) {
    const items = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ id: phraseTexts.id })
        .from(phraseTexts)
        .where(
          and(
            eq(phraseTexts.projectId, projectId),
            eq(phraseTexts.audioStatus, 'pending'),
            isNull(phraseTexts.deletedAt),
          ),
        )
        .orderBy(asc(phraseTexts.id)),
    )
    const out: Record<string, number> = {}
    for (const item of items) {
      for (let attempt = 1; attempt <= PHRASE_MAX_ATTEMPTS; attempt++) {
        try {
          const r = await this.processText(tenantId, item.id, attempt)
          out[r] = (out[r] ?? 0) + 1
          break
        } catch (error) {
          if (attempt === PHRASE_MAX_ATTEMPTS) throw error
        }
      }
    }
    return out
  }
}
