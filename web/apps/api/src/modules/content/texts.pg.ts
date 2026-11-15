/**
 * 多语言内容（多语言与语音 §2.2、§2.4、§7.2–§7.3）：项目语种、点位 × 语种内容表、单格编辑与修订、审核状态、
 * 质检、术语表、读音词典、机器翻译（接口 + 未配置降级）。写操作都在 withTenant 事务里（RLS 生效）。
 */
import { createHash } from 'node:crypto'
import type {
  ContentMatrix,
  GlossaryTerm,
  LexiconEntry,
  PoiText,
  ProjectLanguage,
} from '@zhijing/contract'
import {
  checkQuality,
  contentHashInput,
  countUnits,
  deriveSummary,
  estimateReadMs,
  LANGUAGE_INFO,
  normalizeContent,
  normalizeLangTag,
  scriptSource,
} from '@zhijing/core'
import {
  and,
  asc,
  audioAssets,
  type Database,
  desc,
  eq,
  glossaryTerms,
  inArray,
  isNull,
  lexiconEntries,
  type PoiTextRow,
  pois,
  poiTextRevisions,
  poiTexts,
  projectLanguages,
  projects,
  sql,
  type Transaction,
  ttsJobs,
  withTenant,
} from '@zhijing/db'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import type { ProjectScope } from '../../context.js'
import type { ProjectRepository } from '../project/repository.js'
import { buildSsml, synthHash, voiceSettingsFor } from './speech.js'

export interface ContentActor {
  tenantId: string
  userId: string | null
  scope: ProjectScope | undefined
  ip?: string | undefined
  userAgent?: string | undefined
  traceId?: string | undefined
}

const ZERO_ID = '00000000-0000-0000-0000-000000000000'

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

export interface TextFields {
  title: string
  summary: string
  body: string
  script: string
}

export function hashesOf(fields: Partial<TextFields>) {
  return { contentHash: sha256(contentHashInput(fields)), scriptHash: sha256(scriptSource(fields)) }
}

export function normalizeFields(fields: Partial<TextFields>): TextFields {
  const body = normalizeContent(fields.body)
  const given = normalizeContent(fields.summary)
  return {
    title: normalizeContent(fields.title),
    // 简介留空且有正文时自动从正文摘取（点位简化 A2）；摘完是普通值，管理员可改
    summary: given || deriveSummary(body),
    body,
    script: normalizeContent(fields.script),
  }
}

/** 机器翻译提供方（§7.1）。模型网关（M4）就绪前没有实现，接口返回 MT_NOT_CONFIGURED */
export interface MtProvider {
  readonly id: string
  translate(texts: string[], from: string, to: string): Promise<string[]>
}

/**
 * 写一条语言内容（手工编辑与导入共用）：内容哈希没变 → 不动；变了 → 改前快照进修订表、revision + 1；
 * 新建也记一条 created 快照（撤销导入用）。返回写后的行与是否有变化。
 */
export async function writeText(
  tx: Transaction,
  args: {
    tenantId: string
    projectId: string
    poiId: string
    lang: string
    fields: Partial<TextFields>
    status?: PoiTextRow['status']
    source: PoiTextRow['source']
    sourceRef?: string | null
    detectedLang?: string | null
    detectConfidence?: number | null
    importBatchId?: string | null
    userId: string | null
    existing?: PoiTextRow | null
  },
): Promise<{
  row: PoiTextRow
  changed: boolean
  created: boolean
  scriptChanged: boolean
  /** 本次写入确实新摘出了简介：写入前（含既有行）简介为空、正文非空，简介由正文自动摘取生成。
   * 既有简介被保留/覆盖、或简介是显式给的，都为 false（导入统计「自动摘了简介」按此计数）。 */
  summaryDerived: boolean
}> {
  const existing =
    args.existing !== undefined
      ? args.existing
      : ((
          await tx
            .select()
            .from(poiTexts)
            .where(
              and(
                eq(poiTexts.poiId, args.poiId),
                eq(poiTexts.lang, args.lang),
                isNull(poiTexts.deletedAt),
              ),
            )
            .for('update')
        )[0] ?? null)
  const merged = normalizeFields({ ...(existing ?? {}), ...args.fields })
  // 简介是否由本次写入自动摘出：合并前的简介输入为空、正文非空时 normalizeFields 才会摘。
  // 既有行已有简介时合并简介就是既有值（保留），不算新摘——导入侧曾按行原文误计。
  const summaryInput = normalizeContent(
    (args.fields.summary !== undefined ? args.fields.summary : existing?.summary) ?? '',
  )
  const bodyInput = normalizeContent(
    (args.fields.body !== undefined ? args.fields.body : existing?.body) ?? '',
  )
  const summaryDerived = summaryInput === '' && bodyInput !== '' && merged.summary !== ''
  const { contentHash, scriptHash } = hashesOf(merged)
  if (
    existing &&
    existing.contentHash === contentHash &&
    (!args.status || args.status === existing.status)
  )
    return {
      row: existing,
      changed: false,
      created: false,
      scriptChanged: false,
      summaryDerived: false,
    }
  if (!existing) {
    const [row] = await tx
      .insert(poiTexts)
      .values({
        tenantId: args.tenantId,
        projectId: args.projectId,
        poiId: args.poiId,
        lang: args.lang,
        ...merged,
        status: args.status ?? 'draft',
        source: args.source,
        sourceRef: args.sourceRef ?? null,
        detectedLang: args.detectedLang ?? null,
        detectConfidence: args.detectConfidence ?? null,
        contentHash,
        scriptHash,
        createdBy: args.userId,
        updatedBy: args.userId,
      })
      .returning()
    const created = row as PoiTextRow
    await tx.insert(poiTextRevisions).values({
      tenantId: args.tenantId,
      poiTextId: created.id,
      revision: 0,
      snapshot: {
        title: '',
        summary: '',
        body: '',
        script: '',
        status: 'draft',
        source: args.source,
        afterHash: contentHash,
        created: true,
      },
      importBatchId: args.importBatchId ?? null,
      createdBy: args.userId,
    })
    return { row: created, changed: true, created: true, scriptChanged: true, summaryDerived }
  }
  const contentChanged = existing.contentHash !== contentHash
  if (contentChanged)
    await tx.insert(poiTextRevisions).values({
      tenantId: args.tenantId,
      poiTextId: existing.id,
      revision: existing.revision,
      snapshot: {
        title: existing.title,
        summary: existing.summary,
        body: existing.body,
        script: existing.script,
        status: existing.status,
        source: existing.source,
        afterHash: contentHash,
      },
      importBatchId: args.importBatchId ?? null,
      createdBy: args.userId,
    })
  const [row] = await tx
    .update(poiTexts)
    .set({
      ...merged,
      status: args.status ?? existing.status,
      source: contentChanged ? args.source : existing.source,
      sourceRef: contentChanged ? (args.sourceRef ?? null) : existing.sourceRef,
      ...(args.detectedLang !== undefined
        ? { detectedLang: args.detectedLang, detectConfidence: args.detectConfidence ?? null }
        : {}),
      contentHash,
      scriptHash,
      revision: contentChanged ? existing.revision + 1 : existing.revision,
      version: existing.version + 1,
      updatedBy: args.userId,
    })
    .where(eq(poiTexts.id, existing.id))
    .returning()
  return {
    row: row as PoiTextRow,
    changed: true,
    created: false,
    scriptChanged: existing.scriptHash !== scriptHash,
    summaryDerived,
  }
}

/** 单条单独选的声音：生成它的批次给了 voice（且不是语种默认声音）时，之后批量生成与过期判断都沿用 */
export interface VoiceOverride {
  voice: string
  rate: number | null
}

/** 生成批次 scope 里与声音有关的字段（scope 是 jsonb） */
export interface JobVoiceScope {
  voice?: string | null
  rate?: number | null
  voiceIsDefault?: boolean
}

export function overrideOfScope(scope: unknown): VoiceOverride | null {
  const s = (scope ?? {}) as JobVoiceScope
  if (!s.voice || s.voiceIsDefault) return null
  return { voice: s.voice, rate: s.rate ?? null }
}

/** 当前音频 → 单独选的声音（按内容 ID）。音频的 job_id 指向生成它的批次 */
export async function overridesOf(
  tx: Transaction,
  audio: readonly { poiTextId: string; jobId: string | null; isCurrent: boolean }[],
): Promise<Map<string, VoiceOverride>> {
  const jobIds = [
    ...new Set(audio.filter((a) => a.isCurrent && a.jobId).map((a) => a.jobId as string)),
  ]
  const out = new Map<string, VoiceOverride>()
  if (!jobIds.length) return out
  const jobs = await tx
    .select({ id: ttsJobs.id, scope: ttsJobs.scope })
    .from(ttsJobs)
    .where(inArray(ttsJobs.id, jobIds))
  const byJob = new Map(jobs.map((j) => [j.id, overrideOfScope(j.scope)]))
  for (const a of audio) {
    if (!a.isCurrent || !a.jobId) continue
    const o = byJob.get(a.jobId)
    if (o) out.set(a.poiTextId, o)
  }
  return out
}

/** 刷新 pois.name / pois.intro 派生缓存（M0 接口继续可用）：zh 取 zh-Hans、en 取 en 的标题与简介 */
export async function refreshPoiCache(tx: Transaction, poiIds: readonly string[]) {
  if (!poiIds.length) return
  await tx.execute(sql`
    update pois p set
      name = jsonb_strip_nulls(jsonb_build_object(
        'zh', coalesce(nullif(zh.title, ''), p.name ->> 'zh'),
        'en', coalesce(nullif(en.title, ''), p.name ->> 'en'))),
      intro = case
        when nullif(zh.summary, '') is null and nullif(en.summary, '') is null then p.intro
        else jsonb_strip_nulls(jsonb_build_object(
          'zh', coalesce(nullif(zh.summary, ''), p.intro ->> 'zh', p.name ->> 'zh'),
          'en', nullif(en.summary, '')))
      end
    from pois q
      left join poi_texts zh on zh.poi_id = q.id and zh.lang = 'zh-Hans' and zh.deleted_at is null
      left join poi_texts en on en.poi_id = q.id and en.lang = 'en' and en.deleted_at is null
    where p.id = q.id and p.id in (${sql.join(
      poiIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})
  `)
}

export function toPoiText(row: PoiTextRow, forbidden: readonly string[] = []): PoiText {
  const script = scriptSource(row)
  return {
    id: row.id,
    poiId: row.poiId,
    lang: row.lang,
    title: row.title,
    summary: row.summary,
    body: row.body,
    script: row.script,
    status: row.status as PoiText['status'],
    source: row.source as PoiText['source'],
    sourceRef: row.sourceRef,
    detectedLang: row.detectedLang,
    detectConfidence: row.detectConfidence,
    contentHash: row.contentHash,
    scriptHash: row.scriptHash,
    revision: row.revision,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    units: countUnits(script, row.lang).count,
    readMs: estimateReadMs(script, row.lang),
    issues: checkQuality(row, { forbidden }),
  }
}

type LangRow = typeof projectLanguages.$inferSelect

export function toProjectLanguage(row: LangRow): ProjectLanguage {
  return {
    lang: row.lang,
    enabled: row.enabled,
    isDefault: row.isDefault,
    sort: row.sort,
    fallbackLang: row.fallbackLang,
    displayName: row.displayName,
    voice: row.voice,
    voiceLocale: row.voiceLocale,
    rate: row.rate,
    pitch: row.pitch,
    formats: row.formats as ProjectLanguage['formats'],
  }
}

export class ContentService {
  readonly #db: Database
  readonly #projects: ProjectRepository
  readonly #mt: MtProvider | null

  constructor(deps: { db: Database; projects: ProjectRepository; mt?: MtProvider | null }) {
    this.#db = deps.db
    this.#projects = deps.projects
    this.#mt = deps.mt ?? null
  }

  async project(actor: ContentActor, projectId: string) {
    const project = await this.#projects.get(actor.tenantId, projectId, actor.scope)
    if (!project) throw contractError('PROJECT_NOT_FOUND', { projectId })
    return project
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

  // ───────────────────────── 语种 ─────────────────────────

  async languageRows(tenantId: string, projectId: string): Promise<LangRow[]> {
    return withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(projectLanguages)
        .where(and(eq(projectLanguages.projectId, projectId), isNull(projectLanguages.deletedAt)))
        .orderBy(asc(projectLanguages.sort)),
    )
  }

  async listLanguages(actor: ContentActor, projectId: string) {
    await this.project(actor, projectId)
    return (await this.languageRows(actor.tenantId, projectId)).map(toProjectLanguage)
  }

  async updateLanguages(
    actor: ContentActor,
    projectId: string,
    items: (Partial<ProjectLanguage> & { lang: string; enabled: boolean; isDefault: boolean })[],
  ) {
    await this.project(actor, projectId)
    const langs = items.map((i) => {
      const lang = normalizeLangTag(i.lang)
      if (!lang) throw contractError('LANGUAGE_INVALID', { detail: `语种标签不合法：${i.lang}` })
      return lang.startsWith('zh-') ? lang : (lang.split('-')[0] as string)
    })
    if (new Set(langs).size !== langs.length)
      throw contractError('LANGUAGE_INVALID', { detail: '语种重复' })
    const defaults = items.filter((i) => i.isDefault)
    if (defaults.length !== 1)
      throw contractError('LANGUAGE_INVALID', { detail: '必须恰好有一个默认语种' })
    if (!defaults[0]?.enabled)
      throw contractError('LANGUAGE_INVALID', { detail: '默认语种必须启用' })
    // 回退链：不能指向不存在的语种，不能成环
    const fallback = new Map(items.map((i, k) => [langs[k] as string, i.fallbackLang ?? null]))
    for (const [lang, fb] of fallback) {
      if (fb && !fallback.has(fb))
        throw contractError('LANGUAGE_INVALID', { detail: `${lang} 回退到未设置的语种 ${fb}` })
      const seen = new Set([lang])
      let cur = fb
      while (cur) {
        if (seen.has(cur))
          throw contractError('LANGUAGE_INVALID', {
            detail: `回退链成环：${[...seen, cur].join(' → ')}`,
          })
        seen.add(cur)
        cur = fallback.get(cur) ?? null
      }
    }
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const existing = await tx
        .select()
        .from(projectLanguages)
        .where(eq(projectLanguages.projectId, projectId))
      const keep = new Set(langs)
      // 先清默认（部分唯一索引）
      await tx
        .update(projectLanguages)
        .set({ isDefault: false })
        .where(eq(projectLanguages.projectId, projectId))
      for (const row of existing)
        if (!keep.has(row.lang))
          await tx.delete(projectLanguages).where(eq(projectLanguages.id, row.id))
      for (const [k, item] of items.entries()) {
        const lang = langs[k] as string
        const info = LANGUAGE_INFO[lang]
        const values = {
          enabled: item.enabled,
          isDefault: item.isDefault,
          sort: k,
          fallbackLang: item.fallbackLang ?? null,
          displayName: item.displayName ?? info?.endonym ?? lang,
          voice: item.voice ?? null,
          voiceLocale: item.voiceLocale ?? info?.voiceLocale ?? null,
          rate: item.rate ?? 1,
          pitch: item.pitch ?? 0,
          formats: item.formats ?? ['opus', 'mp3'],
        }
        const found = existing.find((r) => r.lang === lang)
        if (found)
          await tx
            .update(projectLanguages)
            .set({ ...values, version: found.version + 1 })
            .where(eq(projectLanguages.id, found.id))
        else
          await tx
            .insert(projectLanguages)
            .values({ tenantId: actor.tenantId, projectId, lang, ...values })
      }
      // projects.languages 由它派生：启用的语种，默认语种在第一位
      const enabled = items
        .map((i, k) => ({ lang: langs[k] as string, i }))
        .filter((x) => x.i.enabled)
        .sort((a, b) => Number(b.i.isDefault) - Number(a.i.isDefault))
        .map((x) => x.lang)
      await tx.update(projects).set({ languages: enabled }).where(eq(projects.id, projectId))
      await this.#audit(tx, actor, {
        action: 'project.languages_updated',
        targetType: 'project',
        targetId: projectId,
        after: { languages: enabled },
      })
    })
    return this.listLanguages(actor, projectId)
  }

  /** 项目语种（没有设置行时按 projects.languages 兜底） */
  async languagesOf(
    tenantId: string,
    projectId: string,
    fallback: readonly string[],
  ): Promise<LangRow[]> {
    const rows = await this.languageRows(tenantId, projectId)
    if (rows.length) return rows
    return fallback.map((lang, i) => ({
      id: lang,
      tenantId,
      projectId,
      lang: lang === 'zh' ? 'zh-Hans' : lang,
      enabled: true,
      isDefault: i === 0,
      sort: i,
      fallbackLang: null,
      displayName: LANGUAGE_INFO[lang]?.endonym ?? lang,
      voiceProvider: null,
      voice: null,
      voiceLocale: LANGUAGE_INFO[lang]?.voiceLocale ?? null,
      rate: 1,
      pitch: 0,
      style: null,
      formats: ['opus', 'mp3'],
      loudnessTarget: -16,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      version: 0,
      deletedAt: null,
    }))
  }

  // ───────────────────────── 内容表 ─────────────────────────

  async matrix(
    actor: ContentActor,
    projectId: string,
    only?: { poiId: string },
  ): Promise<ContentMatrix> {
    const project = await this.project(actor, projectId)
    const langs = await this.languagesOf(actor.tenantId, projectId, project.languages)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const poiFilter = only ? eq(pois.id, only.poiId) : undefined
      const textFilter = only ? eq(poiTexts.poiId, only.poiId) : undefined
      const poiRows = await tx
        .select({
          id: pois.id,
          spaceId: pois.spaceId,
          code: pois.code,
          name: pois.name,
          placed: pois.placed,
        })
        .from(pois)
        .where(and(eq(pois.projectId, projectId), isNull(pois.deletedAt), poiFilter))
        .orderBy(asc(pois.code), asc(pois.id))
      const texts = await tx
        .select()
        .from(poiTexts)
        .where(and(eq(poiTexts.projectId, projectId), isNull(poiTexts.deletedAt), textFilter))
      const audio = await tx
        .select()
        .from(audioAssets)
        .where(
          and(
            eq(audioAssets.projectId, projectId),
            isNull(audioAssets.deletedAt),
            eq(audioAssets.isCurrent, true),
            only
              ? inArray(audioAssets.poiTextId, texts.length ? texts.map((t) => t.id) : [ZERO_ID])
              : undefined,
          ),
        )
      const overrides = await overridesOf(tx, audio)
      const lexicon = await tx
        .select()
        .from(lexiconEntries)
        .where(and(eq(lexiconEntries.projectId, projectId), isNull(lexiconEntries.deletedAt)))
      const forbidden = (
        await tx
          .select({ term: glossaryTerms.term })
          .from(glossaryTerms)
          .where(
            and(
              eq(glossaryTerms.projectId, projectId),
              eq(glossaryTerms.mode, 'forbid'),
              isNull(glossaryTerms.deletedAt),
            ),
          )
      ).map((r) => r.term)
      const byPoi = new Map<string, Map<string, PoiTextRow>>()
      for (const t of texts) {
        const m = byPoi.get(t.poiId) ?? new Map()
        m.set(t.lang, t)
        byPoi.set(t.poiId, m)
      }
      const audioByText = new Map<string, typeof audio>()
      for (const a of audio)
        audioByText.set(a.poiTextId, [...(audioByText.get(a.poiTextId) ?? []), a])
      const langMap = new Map(langs.map((l) => [l.lang, l]))
      const coverage: ContentMatrix['coverage'] = {}
      for (const l of langs)
        coverage[l.lang] = { texts: 0, approved: 0, audio: 0, stale: 0, issues: 0 }
      const rows = poiRows.map((p) => {
        const cells: ContentMatrix['rows'][number]['cells'] = {}
        for (const l of langs) {
          const t = byPoi.get(p.id)?.get(l.lang) ?? null
          const text = t ? toPoiText(t, forbidden) : null
          const current = t ? (audioByText.get(t.id) ?? []) : []
          const mp3 = current.find((a) => a.format === 'mp3') ?? current[0] ?? null
          let status: ContentMatrix['rows'][number]['cells'][string]['audio']['status'] = 'missing'
          if (mp3 && t) {
            if (mp3.status === 'failed') status = 'failed'
            else if (mp3.status === 'generating' || mp3.status === 'pending') status = 'generating'
            else if (mp3.locked) status = 'locked'
            else {
              const settings = langMap.get(t.lang)
              const override = overrides.get(t.id)
              const voice = settings
                ? voiceSettingsFor({
                    ...settings,
                    voice: override?.voice ?? settings.voice,
                    rate: override?.rate ?? settings.rate,
                  })
                : null
              const expected = voice
                ? synthHash(
                    mp3.provider,
                    voice,
                    buildSsml(
                      scriptSource(t),
                      voice,
                      lexicon.filter((e) => e.lang === t.lang) as never,
                    ).ssmlHash,
                    settings?.loudnessTarget ?? -16,
                  )
                : mp3.synthHash
              status = expected === mp3.synthHash ? 'ready' : 'stale'
            }
          }
          const cov = coverage[l.lang]
          if (cov && text) {
            cov.texts += 1
            if (text.status === 'approved' || text.status === 'locked') cov.approved += 1
            if (status === 'ready' || status === 'locked') cov.audio += 1
            if (status === 'stale') cov.stale += 1
            if (text.issues.length) cov.issues += 1
          }
          cells[l.lang] = {
            text,
            audio: {
              status,
              audioId: mp3?.id ?? null,
              assetId: mp3?.assetId ?? null,
              durationMs: mp3?.durationMs ?? null,
              errorKey: mp3?.errorKey ?? null,
              voice: mp3?.voice ?? null,
              voiceOverride: t ? overrides.has(t.id) : false,
            },
          }
        }
        return {
          poiId: p.id,
          spaceId: p.spaceId,
          code: p.code,
          name: p.name.zh,
          placed: p.placed,
          cells,
        }
      })
      return { languages: langs.map(toProjectLanguage), rows, coverage }
    })
  }

  /** 点位面板「介绍与讲解」：只取一个点位的那一行 */
  async ofPoi(actor: ContentActor, poiId: string) {
    const poi = await this.#poi(actor, poiId)
    const m = await this.matrix(actor, poi.projectId, { poiId: poi.id })
    const row = m.rows[0]
    if (!row) throw contractError('POI_NOT_FOUND', { poiId })
    return { languages: m.languages, row }
  }

  async #poi(actor: ContentActor, poiId: string) {
    const [row] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select({ id: pois.id, projectId: pois.projectId })
        .from(pois)
        .where(and(eq(pois.id, poiId), isNull(pois.deletedAt))),
    )
    if (!row || !(await this.#projects.get(actor.tenantId, row.projectId, actor.scope)))
      throw contractError('POI_NOT_FOUND', { poiId })
    return row
  }

  async upsertText(
    actor: ContentActor,
    input: {
      poiId: string
      lang: string
      expectedVersion?: number | undefined
    } & Partial<TextFields>,
  ): Promise<PoiText> {
    const poi = await this.#poi(actor, input.poiId)
    const lang = normalizeLangTag(input.lang)
    if (!lang) throw contractError('LANGUAGE_INVALID', { detail: `语种标签不合法：${input.lang}` })
    const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(poiTexts)
        .where(and(eq(poiTexts.poiId, poi.id), eq(poiTexts.lang, lang), isNull(poiTexts.deletedAt)))
        .for('update')
      if (
        existing &&
        input.expectedVersion !== undefined &&
        existing.version !== input.expectedVersion
      )
        throw contractError('VERSION_CONFLICT', {
          currentVersion: existing.version,
          updatedAt: existing.updatedAt.toISOString(),
          updatedBy: existing.updatedBy,
        })
      if (existing?.status === 'locked')
        throw contractError('VERSION_CONFLICT', {
          currentVersion: existing.version,
          updatedAt: existing.updatedAt.toISOString(),
          updatedBy: existing.updatedBy,
        })
      const fields: Partial<TextFields> = {}
      for (const k of ['title', 'summary', 'body', 'script'] as const)
        if (input[k] !== undefined) fields[k] = input[k]
      const result = await writeText(tx, {
        tenantId: actor.tenantId,
        projectId: poi.projectId,
        poiId: poi.id,
        lang,
        fields,
        // 人写的文字保存即为已审（可发布）；机器译稿改了仍是机器译稿，点「通过」才算已审
        ...(existing?.status === 'machine' ? {} : { status: 'approved' as const }),
        source: 'manual',
        userId: actor.userId,
        existing: existing ?? null,
      })
      if (result.changed) {
        await refreshPoiCache(tx, [poi.id])
        await this.#audit(tx, actor, {
          action: 'content.text_saved',
          targetType: 'poi',
          targetId: poi.id,
          targetLabel: `${result.row.title} · ${lang}`,
          after: { lang, revision: result.row.revision },
        })
      }
      return result.row
    })
    return toPoiText(row)
  }

  async setStatus(
    actor: ContentActor,
    projectId: string,
    ids: readonly string[],
    status: PoiText['status'],
  ) {
    await this.project(actor, projectId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const updated = await tx
        .update(poiTexts)
        .set({ status, version: sql`${poiTexts.version} + 1`, updatedBy: actor.userId })
        .where(
          and(
            eq(poiTexts.projectId, projectId),
            inArray(poiTexts.id, [...ids]),
            isNull(poiTexts.deletedAt),
          ),
        )
        .returning({ id: poiTexts.id })
      await this.#audit(tx, actor, {
        action: 'content.status_changed',
        targetType: 'project',
        targetId: projectId,
        after: { status, count: updated.length },
      })
      return updated.length
    })
  }

  async revisions(actor: ContentActor, id: string) {
    const [text] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx.select().from(poiTexts).where(eq(poiTexts.id, id)),
    )
    if (!text || !(await this.#projects.get(actor.tenantId, text.projectId, actor.scope)))
      throw contractError('POI_TEXT_NOT_FOUND')
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(poiTextRevisions)
        .where(eq(poiTextRevisions.poiTextId, id))
        .orderBy(desc(poiTextRevisions.createdAt)),
    )
    return rows.map((r) => ({
      revision: r.revision,
      title: r.snapshot.title,
      summary: r.snapshot.summary,
      body: r.snapshot.body,
      script: r.snapshot.script,
      status: r.snapshot.status,
      source: r.snapshot.source,
      importBatchId: r.importBatchId,
      createdBy: r.createdBy,
      createdAt: r.createdAt.toISOString(),
    }))
  }

  async quality(actor: ContentActor, projectId: string) {
    const matrix = await this.matrix(actor, projectId)
    const issues = matrix.rows.flatMap((row) =>
      Object.values(row.cells).flatMap((cell) =>
        cell.text
          ? cell.text.issues.map((i) => ({
              ...i,
              poiId: row.poiId,
              poiTextId: cell.text?.id as string,
              lang: cell.text?.lang as string,
            }))
          : [],
      ),
    )
    const missing = matrix.languages
      .filter((l) => l.enabled)
      .map((l) => ({
        lang: l.lang,
        poiIds: matrix.rows.filter((r) => !r.cells[l.lang]?.text).map((r) => r.poiId),
      }))
      .filter((m) => m.poiIds.length)
    return { issues, missing }
  }

  // ───────────────────────── 术语与读音 ─────────────────────────

  async glossary(actor: ContentActor, projectId: string): Promise<GlossaryTerm[]> {
    await this.project(actor, projectId)
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(glossaryTerms)
        .where(and(eq(glossaryTerms.projectId, projectId), isNull(glossaryTerms.deletedAt)))
        .orderBy(asc(glossaryTerms.term)),
    )
    return rows.map((r) => ({
      id: r.id,
      term: r.term,
      sourceLang: r.sourceLang,
      targetLang: r.targetLang,
      mode: r.mode as GlossaryTerm['mode'],
      translation: r.translation,
      caseSensitive: r.caseSensitive,
      note: r.note,
    }))
  }

  async saveGlossary(
    actor: ContentActor,
    input: Omit<GlossaryTerm, 'id' | 'caseSensitive' | 'note' | 'targetLang' | 'translation'> &
      Partial<GlossaryTerm> & { projectId: string },
  ) {
    await this.project(actor, input.projectId)
    if (input.mode === 'fixed' && (!input.translation || !input.targetLang))
      throw contractError('LANGUAGE_INVALID', { detail: '固定译法要给出目标语种与译法' })
    const values = {
      term: input.term.trim(),
      sourceLang: input.sourceLang,
      targetLang: input.targetLang ?? null,
      mode: input.mode,
      translation: input.translation ?? null,
      caseSensitive: input.caseSensitive ?? false,
      note: input.note ?? null,
    }
    const [row] = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [saved] = input.id
        ? await tx
            .update(glossaryTerms)
            .set(values)
            .where(
              and(eq(glossaryTerms.id, input.id), eq(glossaryTerms.projectId, input.projectId)),
            )
            .returning()
        : await tx
            .insert(glossaryTerms)
            .values({ tenantId: actor.tenantId, projectId: input.projectId, ...values })
            .returning()
      if (saved)
        await this.#audit(tx, actor, {
          action: 'content.glossary_saved',
          targetType: 'project',
          targetId: input.projectId,
          targetLabel: values.term,
          after: { termId: saved.id, mode: values.mode },
        })
      return [saved]
    })
    if (!row) throw contractError('PROJECT_NOT_FOUND', { projectId: input.projectId })
    return { id: row.id, ...values, mode: row.mode as GlossaryTerm['mode'] }
  }

  async removeGlossary(actor: ContentActor, id: string) {
    const rows = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const removed = await tx
        .update(glossaryTerms)
        .set({ deletedAt: new Date() })
        .where(and(eq(glossaryTerms.id, id), isNull(glossaryTerms.deletedAt)))
        .returning({
          id: glossaryTerms.id,
          projectId: glossaryTerms.projectId,
          term: glossaryTerms.term,
        })
      const first = removed[0]
      if (first)
        await this.#audit(tx, actor, {
          action: 'content.glossary_deleted',
          targetType: 'project',
          targetId: first.projectId,
          targetLabel: first.term,
          before: { termId: first.id },
        })
      return removed
    })
    return rows.length > 0
  }

  async lexicon(actor: ContentActor, projectId: string): Promise<LexiconEntry[]> {
    await this.project(actor, projectId)
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(lexiconEntries)
        .where(and(eq(lexiconEntries.projectId, projectId), isNull(lexiconEntries.deletedAt)))
        .orderBy(asc(lexiconEntries.lang), asc(lexiconEntries.grapheme)),
    )
    return rows.map((r) => ({
      id: r.id,
      lang: r.lang,
      grapheme: r.grapheme,
      kind: r.kind as LexiconEntry['kind'],
      value: r.value,
      alphabet: r.alphabet,
      note: r.note,
    }))
  }

  /** 含这个词、且已有当前音频的稿子条数（这些音频会变成过期） */
  async #affected(tenantId: string, projectId: string, lang: string, grapheme: string) {
    const rows = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .selectDistinct({ id: poiTexts.id, script: poiTexts.script, body: poiTexts.body })
        .from(poiTexts)
        .innerJoin(
          audioAssets,
          and(eq(audioAssets.poiTextId, poiTexts.id), eq(audioAssets.isCurrent, true)),
        )
        .where(
          and(
            eq(poiTexts.projectId, projectId),
            eq(poiTexts.lang, lang),
            isNull(poiTexts.deletedAt),
          ),
        ),
    )
    return rows.filter((r) => scriptSource(r).includes(grapheme)).length
  }

  async saveLexicon(
    actor: ContentActor,
    input: Omit<LexiconEntry, 'id' | 'alphabet' | 'note'> &
      Partial<LexiconEntry> & { projectId: string },
  ) {
    await this.project(actor, input.projectId)
    const values = {
      lang: input.lang,
      grapheme: input.grapheme.trim(),
      kind: input.kind,
      value: input.value.trim(),
      alphabet: input.alphabet ?? null,
      note: input.note ?? null,
    }
    const [row] = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [saved] = input.id
        ? await tx
            .update(lexiconEntries)
            .set(values)
            .where(
              and(eq(lexiconEntries.id, input.id), eq(lexiconEntries.projectId, input.projectId)),
            )
            .returning()
        : await tx
            .insert(lexiconEntries)
            .values({ tenantId: actor.tenantId, projectId: input.projectId, ...values })
            .onConflictDoUpdate({
              target: [lexiconEntries.projectId, lexiconEntries.lang, lexiconEntries.grapheme],
              targetWhere: sql`${lexiconEntries.deletedAt} is null`,
              set: {
                kind: values.kind,
                value: values.value,
                alphabet: values.alphabet,
                note: values.note,
              },
            })
            .returning()
      if (saved)
        await this.#audit(tx, actor, {
          action: 'content.lexicon_saved',
          targetType: 'project',
          targetId: input.projectId,
          targetLabel: `${values.grapheme} · ${values.lang}`,
          after: { entryId: saved.id, kind: values.kind },
        })
      return [saved]
    })
    if (!row) throw contractError('PROJECT_NOT_FOUND', { projectId: input.projectId })
    const staled = await this.#affected(
      actor.tenantId,
      input.projectId,
      values.lang,
      values.grapheme,
    )
    return { entry: { id: row.id, ...values, kind: row.kind as LexiconEntry['kind'] }, staled }
  }

  async removeLexicon(actor: ContentActor, id: string) {
    const [row] = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [removed] = await tx
        .update(lexiconEntries)
        .set({ deletedAt: new Date() })
        .where(and(eq(lexiconEntries.id, id), isNull(lexiconEntries.deletedAt)))
        .returning()
      if (removed)
        await this.#audit(tx, actor, {
          action: 'content.lexicon_deleted',
          targetType: 'project',
          targetId: removed.projectId,
          targetLabel: `${removed.grapheme} · ${removed.lang}`,
          before: { entryId: removed.id },
        })
      return [removed]
    })
    if (!row) return { removed: false, staled: 0 }
    return {
      removed: true,
      staled: await this.#affected(actor.tenantId, row.projectId, row.lang, row.grapheme),
    }
  }

  // ───────────────────────── 机器翻译 ─────────────────────────

  mtStatus() {
    return this.#mt
      ? {
          configured: true,
          provider: this.#mt.id,
          reason: '已接入机器翻译，草稿状态为「机器译稿待审」',
        }
      : {
          configured: false,
          provider: null,
          reason:
            '尚未接入机器翻译（模型网关在 M4 接入）。可先导出翻译工作表交给译员，填好后用「导入介绍表」导回',
        }
  }

  async machineTranslate(
    actor: ContentActor,
    projectId: string,
    targetLang: string,
    poiIds?: readonly string[],
  ) {
    const project = await this.project(actor, projectId)
    if (!this.#mt) throw contractError('MT_NOT_CONFIGURED')
    const mt = this.#mt
    const langs = await this.languagesOf(actor.tenantId, projectId, project.languages)
    const source = langs.find((l) => l.isDefault)?.lang ?? 'zh-Hans'
    const terms = await this.glossary(actor, projectId)
    const { protectTerms } = await import('@zhijing/core')
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const all = await tx
        .select()
        .from(poiTexts)
        .where(
          and(
            eq(poiTexts.projectId, projectId),
            isNull(poiTexts.deletedAt),
            inArray(poiTexts.lang, [source, targetLang]),
          ),
        )
      const target = new Map(all.filter((t) => t.lang === targetLang).map((t) => [t.poiId, t]))
      let drafted = 0
      let skipped = 0
      for (const src of all.filter(
        (t) => t.lang === source && (!poiIds || poiIds.includes(t.poiId)),
      )) {
        const existing = target.get(src.poiId)
        if (existing && (existing.status === 'approved' || existing.status === 'locked')) {
          skipped += 1
          continue
        }
        const rules = terms.filter((t) => !t.targetLang || t.targetLang === targetLang)
        const fields = [src.title, src.summary, src.body, src.script].map((f) =>
          protectTerms(f, rules),
        )
        const out = await mt.translate(
          fields.map((f) => f.text),
          source,
          targetLang,
        )
        const [title, summary, body, script] = out.map((t, i) =>
          (fields[i] as ReturnType<typeof protectTerms>).restore(t),
        )
        await writeText(tx, {
          tenantId: actor.tenantId,
          projectId,
          poiId: src.poiId,
          lang: targetLang,
          fields: {
            title: title ?? '',
            summary: summary ?? '',
            body: body ?? '',
            script: script ?? '',
          },
          status: 'machine',
          source: 'mt',
          sourceRef: mt.id,
          userId: actor.userId,
          existing: existing ?? null,
        })
        drafted += 1
      }
      return { drafted, skipped }
    })
  }
}
