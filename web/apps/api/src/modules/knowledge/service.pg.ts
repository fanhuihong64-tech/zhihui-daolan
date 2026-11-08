/**
 * 知识库（M2 I5）：条目与分块、点位内容同步、文档入库、混合检索（BM25 + 向量，RRF 融合）、导览问答。
 *
 * - 切词、切块、高亮、问答规则都在 @zhijing/guide（终端同一套）；这里只管存取与 SQL 打分。
 * - 关键词检索：terms（text[]，GIN）筛候选，tf（jsonb）× BM25 公式在 SQL 里算（k1 = 1.2，b = 0.75）。
 * - 向量检索：配置了嵌入提供方才走；只比同一模型、同一维度的向量。没有时 vector 列为空，结果只按关键词。
 * - 点位条目由点位多语言内容派生：按来源哈希比对，内容变了就重建；问答前自动同步一次。
 */
import { createHash } from 'node:crypto'
import type {
  GuideAnswerDto,
  KnowledgeChunk,
  KnowledgeEntry,
  KnowledgeHit,
} from '@zhijing/contract'
import { detectLanguage } from '@zhijing/core'
import {
  and,
  type Database,
  deviceSlots,
  eq,
  type KnowledgeEntryRow,
  type KnowledgeKind,
  knowledgeChunks,
  knowledgeEntries,
  knowledgeRevisions,
  sql,
  type Transaction,
  withTenant,
} from '@zhijing/db'
import {
  answerQuestion,
  BM25_B,
  BM25_K1,
  chunkText,
  type GuideLang,
  type GuidePoi,
  highlight,
  rrfFuse,
  searchTokens,
  termFrequencies,
} from '@zhijing/guide'
import type { ObjectStorage } from '@zhijing/storage'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import type { ProjectScope } from '../../context.js'
import { storeAsset } from '../content/store.js'
import type { ProjectRepository } from '../project/repository.js'
import type { RouteNetworkEditor } from '../space/route-network.pg.js'
import { DocumentError, extractDocument } from './documents.js'
import { type EmbeddingProvider, embeddingInfo } from './embedding.js'

export interface KnowledgeActor {
  tenantId: string
  userId: string | null
  scope: ProjectScope | undefined
  ip?: string | undefined
  userAgent?: string | undefined
  traceId?: string | undefined
}

interface Logger {
  warn(obj: unknown, msg?: string): void
}

/** 准备写入的一块 */
interface ChunkDraft {
  lang: string | null
  heading: string
  content: string
  /** 参与切词的文字（标题、问题与正文一起，命中标题也算） */
  indexText: string
}

const DOC_TYPES: Record<string, [string, string]> = {
  txt: ['text/plain', '.txt'],
  md: ['text/markdown', '.md'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'],
  pdf: ['application/pdf', '.pdf'],
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const iso = (d: Date | null) => (d ? d.toISOString() : null)
const json = (v: unknown) => JSON.stringify(v)

/** 识别得出就记语种，测不准为空 */
function chunkLang(text: string): string | null {
  const g = detectLanguage(text)
  return g.lang && g.confidence >= 0.6 ? g.lang : null
}

interface PoiSource {
  poiId: string
  title: string
  hash: string
  chunks: ChunkDraft[]
}

interface ScoredRow {
  id: string
  score: number
  terms: string[]
}

export class KnowledgeService {
  readonly #db: Database
  readonly #storage: ObjectStorage
  readonly #projects: ProjectRepository
  readonly #routes: RouteNetworkEditor | undefined
  readonly #embedding: EmbeddingProvider | null
  readonly #log: Logger | undefined

  constructor(deps: {
    db: Database
    storage: ObjectStorage
    projects: ProjectRepository
    routes?: RouteNetworkEditor | undefined
    embedding?: EmbeddingProvider | null
    log?: Logger
  }) {
    this.#db = deps.db
    this.#storage = deps.storage
    this.#projects = deps.projects
    this.#routes = deps.routes
    this.#embedding = deps.embedding ?? null
    this.#log = deps.log
  }

  get embedding() {
    return embeddingInfo(this.#embedding)
  }

  async #project(actor: KnowledgeActor, projectId: string) {
    const project = await this.#projects.get(actor.tenantId, projectId, actor.scope)
    if (!project) throw contractError('PROJECT_NOT_FOUND', { projectId })
    return project
  }

  async #audit(
    tx: Transaction,
    actor: KnowledgeActor,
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

  // ───────────────────────── 读 ─────────────────────────

  async #entryRow(actor: KnowledgeActor, id: string): Promise<KnowledgeEntryRow> {
    const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [r] = await tx
        .select()
        .from(knowledgeEntries)
        .where(and(eq(knowledgeEntries.id, id), sql`${knowledgeEntries.deletedAt} is null`))
      return r
    })
    if (!row || !(await this.#projects.get(actor.tenantId, row.projectId, actor.scope)))
      throw contractError('KNOWLEDGE_ENTRY_NOT_FOUND', { id })
    return row
  }

  async #toEntries(
    tx: Transaction,
    rows: KnowledgeEntryRow[],
    currentHashes?: Map<string, string>,
  ): Promise<KnowledgeEntry[]> {
    if (!rows.length) return []
    const counts = await tx.execute(sql`
      select entry_id, count(*)::int as chunks, count(embedding)::int as embedded
        from knowledge_chunks where entry_id in (select jsonb_array_elements_text(${json(rows.map((r) => r.id))}::jsonb)::uuid)
       group by entry_id`)
    const byEntry = new Map(
      (counts.rows as { entry_id: string; chunks: number; embedded: number }[]).map((r) => [
        r.entry_id,
        r,
      ]),
    )
    const now = Date.now()
    return rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      kind: r.kind,
      title: r.title,
      question: r.question,
      body: r.body,
      langs: r.langs,
      tags: r.tags,
      status: r.status as KnowledgeEntry['status'],
      expiresAt: iso(r.expiresAt),
      expired: Boolean(r.expiresAt && r.expiresAt.getTime() <= now),
      sourcePoiId: r.sourcePoiId,
      syncState:
        r.kind === 'poi'
          ? currentHashes && r.sourcePoiId && currentHashes.get(r.sourcePoiId) !== r.sourceHash
            ? 'stale'
            : 'synced'
          : null,
      docName: r.docName,
      docFormat: (r.docFormat as KnowledgeEntry['docFormat']) ?? null,
      chunkCount: byEntry.get(r.id)?.chunks ?? 0,
      embeddedCount: byEntry.get(r.id)?.embedded ?? 0,
      revision: r.revision,
      version: r.version,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }))
  }

  async list(
    actor: KnowledgeActor,
    input: {
      projectId: string
      kind?: KnowledgeKind | undefined
      status?: 'active' | 'archived' | undefined
      q?: string | undefined
      cursor?: string | undefined
      limit: number
    },
  ) {
    await this.#project(actor, input.projectId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const like = input.q ? `%${input.q.replace(/[%_\\]/g, '\\$&')}%` : null
      const rows = await tx
        .select()
        .from(knowledgeEntries)
        .where(
          and(
            eq(knowledgeEntries.projectId, input.projectId),
            sql`${knowledgeEntries.deletedAt} is null`,
            input.kind ? eq(knowledgeEntries.kind, input.kind) : undefined,
            input.status ? eq(knowledgeEntries.status, input.status) : undefined,
            like
              ? sql`(${knowledgeEntries.title} ilike ${like} or ${knowledgeEntries.question} ilike ${like})`
              : undefined,
            input.cursor ? sql`${knowledgeEntries.id} < ${input.cursor}` : undefined,
          ),
        )
        .orderBy(sql`${knowledgeEntries.id} desc`)
        .limit(input.limit + 1)
      const page = rows.slice(0, input.limit)
      const hashes = page.some((r) => r.kind === 'poi')
        ? new Map(
            [...(await this.#poiSources(tx, input.projectId)).values()].map((s) => [
              s.poiId,
              s.hash,
            ]),
          )
        : undefined
      const counts = await tx.execute(sql`
        select kind, count(*)::int as n from knowledge_entries
         where project_id = ${input.projectId} and deleted_at is null group by kind`)
      const c = Object.fromEntries(
        (counts.rows as { kind: string; n: number }[]).map((r) => [r.kind, r.n]),
      )
      return {
        items: await this.#toEntries(tx, page, hashes),
        nextCursor: rows.length > input.limit ? (page[page.length - 1]?.id ?? null) : null,
        counts: { poi: c.poi ?? 0, faq: c.faq ?? 0, document: c.document ?? 0 },
      }
    })
  }

  async get(
    actor: KnowledgeActor,
    id: string,
  ): Promise<KnowledgeEntry & { chunks: KnowledgeChunk[] }> {
    const row = await this.#entryRow(actor, id)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const hashes =
        row.kind === 'poi'
          ? new Map(
              [...(await this.#poiSources(tx, row.projectId)).values()].map((s) => [
                s.poiId,
                s.hash,
              ]),
            )
          : undefined
      const [entry] = await this.#toEntries(tx, [row], hashes)
      const chunks = await tx
        .select({
          id: knowledgeChunks.id,
          seq: knowledgeChunks.seq,
          lang: knowledgeChunks.lang,
          heading: knowledgeChunks.heading,
          content: knowledgeChunks.content,
          tokenCount: knowledgeChunks.tokenCount,
          embedded: sql<boolean>`${knowledgeChunks.embedding} is not null`,
        })
        .from(knowledgeChunks)
        .where(eq(knowledgeChunks.entryId, id))
        .orderBy(knowledgeChunks.seq)
      return { ...(entry as KnowledgeEntry), chunks }
    })
  }

  // ───────────────────────── 分块写入 ─────────────────────────

  async #embed(drafts: ChunkDraft[]): Promise<(number[] | null)[]> {
    const provider = this.#embedding
    if (!provider || !drafts.length) return drafts.map(() => null)
    try {
      return await provider.embed(drafts.map((d) => d.indexText.slice(0, 2000)))
    } catch (error) {
      // 嵌入失败不影响入库：向量留空，只走关键词
      this.#log?.warn({ err: (error as Error).message }, '知识库嵌入失败，向量留空')
      return drafts.map(() => null)
    }
  }

  async #writeChunks(
    tx: Transaction,
    entry: { id: string; tenantId: string; projectId: string },
    drafts: ChunkDraft[],
    vectors: (number[] | null)[],
  ) {
    await tx.delete(knowledgeChunks).where(eq(knowledgeChunks.entryId, entry.id))
    if (!drafts.length) return
    const provider = this.#embedding
    await tx.insert(knowledgeChunks).values(
      drafts.map((d, seq) => {
        const tokens = searchTokens(d.indexText)
        const tf = termFrequencies(tokens)
        const vector = vectors[seq] ?? null
        return {
          tenantId: entry.tenantId,
          projectId: entry.projectId,
          entryId: entry.id,
          seq,
          lang: d.lang,
          heading: d.heading,
          content: d.content,
          terms: [...tf.keys()],
          tf: Object.fromEntries(tf),
          tokenCount: tokens.length,
          embedding: vector,
          embeddingModel: vector && provider ? provider.model : null,
          embeddingDim: vector ? vector.length : null,
        }
      }),
    )
  }

  static faqChunks(input: { title: string; question: string; body: string }): ChunkDraft[] {
    const q = input.question
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .join('；')
    return chunkText(input.body, { format: 'txt' }).map((c) => ({
      lang: chunkLang(`${q}\n${c.content}`),
      heading: c.heading,
      content: c.content,
      indexText: `${input.title}\n${q}\n${c.heading}\n${c.content}`,
    }))
  }

  static documentChunks(
    title: string,
    text: string,
    format: 'md' | 'txt',
    target?: number,
  ): ChunkDraft[] {
    return chunkText(text, {
      format,
      ...(target ? { target, max: Math.max(800, target * 2) } : {}),
    }).map((c) => ({
      lang: chunkLang(c.content),
      heading: c.heading,
      content: c.content,
      indexText: `${title}\n${c.heading}\n${c.content}`,
    }))
  }

  // ───────────────────────── FAQ 与修改 ─────────────────────────

  async createFaq(
    actor: KnowledgeActor,
    input: {
      projectId: string
      title: string
      question: string
      body: string
      langs: string[]
      tags: string[]
      expiresAt: string | null
    },
  ): Promise<KnowledgeEntry> {
    await this.#project(actor, input.projectId)
    const drafts = KnowledgeService.faqChunks(input)
    const vectors = await this.#embed(drafts)
    const id = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [row] = await tx
        .insert(knowledgeEntries)
        .values({
          tenantId: actor.tenantId,
          projectId: input.projectId,
          kind: 'faq',
          title: input.title,
          question: input.question.trim(),
          body: input.body,
          langs: input.langs,
          tags: input.tags,
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning()
      const entry = row as KnowledgeEntryRow
      await this.#writeChunks(tx, entry, drafts, vectors)
      await this.#audit(tx, actor, {
        action: 'knowledge.entry_created',
        targetType: 'knowledge_entry',
        targetId: entry.id,
        targetLabel: entry.title,
      })
      return entry.id
    })
    return this.get(actor, id)
  }

  async update(
    actor: KnowledgeActor,
    input: {
      id: string
      expectedVersion: number
      title?: string | undefined
      question?: string | undefined
      body?: string | undefined
      langs?: string[] | undefined
      tags?: string[] | undefined
      status?: 'active' | 'archived' | undefined
      expiresAt?: string | null | undefined
    },
  ): Promise<KnowledgeEntry> {
    const row = await this.#entryRow(actor, input.id)
    const contentChange =
      input.title !== undefined || input.question !== undefined || input.body !== undefined
    if (row.kind === 'poi' && contentChange) throw contractError('KNOWLEDGE_ENTRY_MANAGED', {})
    if (row.kind === 'document' && (input.question !== undefined || input.body !== undefined))
      throw contractError('KNOWLEDGE_ENTRY_MANAGED', {})
    if (row.version !== input.expectedVersion)
      throw contractError('VERSION_CONFLICT', {
        currentVersion: row.version,
        updatedAt: row.updatedAt.toISOString(),
        updatedBy: row.updatedBy,
      })
    const next = {
      title: input.title ?? row.title,
      question: input.question?.trim() ?? row.question,
      body: input.body ?? row.body,
      langs: input.langs ?? row.langs,
      tags: input.tags ?? row.tags,
      status: input.status ?? row.status,
      expiresAt: input.expiresAt === undefined ? iso(row.expiresAt) : input.expiresAt,
    }
    const before = {
      title: row.title,
      question: row.question,
      body: row.body,
      langs: row.langs,
      tags: row.tags,
      status: row.status,
      expiresAt: iso(row.expiresAt),
    }
    const changed = json(next) !== json(before)
    const rechunk =
      changed &&
      (next.title !== row.title || next.question !== row.question || next.body !== row.body)
    let drafts: ChunkDraft[] | null = null
    let vectors: (number[] | null)[] = []
    if (rechunk) {
      if (row.kind === 'faq') drafts = KnowledgeService.faqChunks(next)
      else if (row.kind === 'document') {
        // 文档只改标题：分块内容不变，切词带标题，按原块重算
        const old = await withTenant(this.#db, actor.tenantId, (tx) =>
          tx
            .select()
            .from(knowledgeChunks)
            .where(eq(knowledgeChunks.entryId, row.id))
            .orderBy(knowledgeChunks.seq),
        )
        drafts = old.map((c) => ({
          lang: c.lang,
          heading: c.heading,
          content: c.content,
          indexText: `${next.title}\n${c.heading}\n${c.content}`,
        }))
      }
      if (drafts) vectors = await this.#embed(drafts)
    }
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const updated = await tx
        .update(knowledgeEntries)
        .set({
          ...next,
          expiresAt: next.expiresAt ? new Date(next.expiresAt) : null,
          revision: changed ? row.revision + 1 : row.revision,
          version: row.version + 1,
          updatedBy: actor.userId,
        })
        .where(
          and(eq(knowledgeEntries.id, row.id), eq(knowledgeEntries.version, input.expectedVersion)),
        )
        .returning({ id: knowledgeEntries.id })
      if (!updated.length)
        throw contractError('VERSION_CONFLICT', {
          currentVersion: row.version + 1,
          updatedAt: new Date().toISOString(),
          updatedBy: null,
        })
      if (changed)
        await tx.insert(knowledgeRevisions).values({
          tenantId: actor.tenantId,
          entryId: row.id,
          revision: row.revision,
          snapshot: before,
          createdBy: actor.userId,
        })
      if (drafts) await this.#writeChunks(tx, row, drafts, vectors)
      await this.#audit(tx, actor, {
        action: 'knowledge.entry_updated',
        targetType: 'knowledge_entry',
        targetId: row.id,
        targetLabel: next.title,
      })
    })
    return this.get(actor, row.id)
  }

  async remove(actor: KnowledgeActor, id: string) {
    const row = await this.#entryRow(actor, id)
    if (row.kind === 'poi') throw contractError('KNOWLEDGE_ENTRY_MANAGED', {})
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      await tx.delete(knowledgeChunks).where(eq(knowledgeChunks.entryId, id))
      await tx
        .update(knowledgeEntries)
        .set({ deletedAt: new Date(), version: row.version + 1, updatedBy: actor.userId })
        .where(eq(knowledgeEntries.id, id))
      await this.#audit(tx, actor, {
        action: 'knowledge.entry_deleted',
        targetType: 'knowledge_entry',
        targetId: id,
        targetLabel: row.title,
      })
    })
    return { id }
  }

  // ───────────────────────── 文档 ─────────────────────────

  async #extract(file: File) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (bytes.byteLength > 20 * 1024 * 1024)
      throw contractError('KNOWLEDGE_DOCUMENT_INVALID', { detail: '文件超过 20 MB' })
    try {
      return { bytes, doc: await extractDocument(file.name || 'document.txt', bytes) }
    } catch (error) {
      if (error instanceof DocumentError)
        throw contractError('KNOWLEDGE_DOCUMENT_INVALID', { detail: error.message })
      throw error
    }
  }

  async previewDocument(
    actor: KnowledgeActor,
    input: { projectId: string; file: File; target?: number | undefined },
  ) {
    await this.#project(actor, input.projectId)
    const { doc } = await this.#extract(input.file)
    const title = input.file.name.replace(/\.[^.]+$/, '') || '文档'
    const chunks = KnowledgeService.documentChunks(title, doc.text, doc.chunkFormat, input.target)
    return {
      name: input.file.name,
      format: doc.format,
      chars: doc.text.replace(/\s/g, '').length,
      chunks: chunks.map((c, seq) => ({
        seq,
        heading: c.heading,
        content: c.content,
        chars: [...c.content].length,
        lang: c.lang,
      })),
      warnings: doc.warnings,
    }
  }

  async uploadDocument(
    actor: KnowledgeActor,
    input: {
      projectId: string
      file: File
      title?: string | undefined
      target?: number | undefined
      tags?: string[] | undefined
      langs?: string[] | undefined
    },
  ): Promise<KnowledgeEntry> {
    await this.#project(actor, input.projectId)
    const { bytes, doc } = await this.#extract(input.file)
    const title = (input.title ?? input.file.name.replace(/\.[^.]+$/, '')).slice(0, 200) || '文档'
    const drafts = KnowledgeService.documentChunks(title, doc.text, doc.chunkFormat, input.target)
    const vectors = await this.#embed(drafts)
    const [contentType, ext] = DOC_TYPES[doc.format] as [string, string]
    const asset = await storeAsset(
      this.#db,
      this.#storage,
      actor.tenantId,
      bytes,
      contentType,
      ext,
      input.file.name,
    )
    const id = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [row] = await tx
        .insert(knowledgeEntries)
        .values({
          tenantId: actor.tenantId,
          projectId: input.projectId,
          kind: 'document',
          title,
          body: doc.text.slice(0, 200_000),
          langs: input.langs ?? [],
          tags: input.tags ?? [],
          docAssetId: asset.id,
          docName: input.file.name.slice(0, 200),
          docFormat: doc.format,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning()
      const entry = row as KnowledgeEntryRow
      await this.#writeChunks(tx, entry, drafts, vectors)
      await this.#audit(tx, actor, {
        action: 'knowledge.document_uploaded',
        targetType: 'knowledge_entry',
        targetId: entry.id,
        targetLabel: entry.title,
        after: { chunks: drafts.length, format: doc.format },
      })
      return entry.id
    })
    return this.get(actor, id)
  }

  // ───────────────────────── 点位内容同步 ─────────────────────────

  /** 项目里有多语言内容的点位 → 应有的条目内容与来源哈希 */
  async #poiSources(tx: Transaction, projectId: string): Promise<Map<string, PoiSource>> {
    const result = await tx.execute(sql`
      select p.id as poi_id, p.name, p.aliases,
             coalesce(json_agg(json_build_object('lang', t.lang, 'title', t.title, 'summary', t.summary,
               'body', t.body, 'hash', t.content_hash) order by t.lang) filter (where t.id is not null), '[]') as texts
        from pois p
        join poi_texts t on t.poi_id = p.id and t.deleted_at is null
       where p.project_id = ${projectId} and p.deleted_at is null
       group by p.id`)
    const out = new Map<string, PoiSource>()
    for (const row of result.rows as {
      poi_id: string
      name: { zh?: string; en?: string }
      aliases: string[]
      texts: { lang: string; title: string; summary: string; body: string; hash: string }[]
    }[]) {
      const texts = row.texts.filter((t) => `${t.title}${t.summary}${t.body}`.trim())
      if (!texts.length) continue
      const title = (row.name.zh || row.name.en || texts[0]?.title || '点位').slice(0, 200)
      const chunks: ChunkDraft[] = []
      for (const t of texts) {
        const text = [t.summary, t.body].filter((s) => s.trim()).join('\n\n')
        const heading = t.title || title
        const parts = text.trim()
          ? chunkText(text, { format: 'txt' })
          : [{ heading: '', content: heading }]
        for (const part of parts)
          chunks.push({
            lang: t.lang,
            heading: part.heading ? `${heading} › ${part.heading}` : heading,
            content: part.content,
            indexText: `${title}\n${row.aliases.join(' ')}\n${heading}\n${part.heading}\n${part.content}`,
          })
      }
      out.set(row.poi_id, {
        poiId: row.poi_id,
        title,
        hash: sha256(
          json({ title, aliases: row.aliases, texts: texts.map((t) => [t.lang, t.hash]) }),
        ),
        chunks,
      })
    }
    return out
  }

  async #poiEntries(tx: Transaction, projectId: string) {
    return tx
      .select()
      .from(knowledgeEntries)
      .where(
        and(
          eq(knowledgeEntries.projectId, projectId),
          eq(knowledgeEntries.kind, 'poi'),
          sql`${knowledgeEntries.deletedAt} is null`,
        ),
      )
  }

  async syncStatus(actor: KnowledgeActor, projectId: string) {
    await this.#project(actor, projectId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const sources = await this.#poiSources(tx, projectId)
      const entries = await this.#poiEntries(tx, projectId)
      const byPoi = new Map(entries.map((e) => [e.sourcePoiId as string, e]))
      let synced = 0
      let stale = 0
      for (const s of sources.values()) {
        const e = byPoi.get(s.poiId)
        if (!e) continue
        if (e.sourceHash === s.hash) synced++
        else stale++
      }
      const last = entries.reduce<Date | null>(
        (m, e) => (!m || e.updatedAt > m ? e.updatedAt : m),
        null,
      )
      return {
        pois: sources.size,
        synced,
        stale,
        missing: sources.size - synced - stale,
        orphaned: entries.filter((e) => !sources.has(e.sourcePoiId as string)).length,
        lastSyncedAt: iso(last),
      }
    })
  }

  /** 按哈希比对同步；返回各类数量。silent 时不写审计（问答前的自动同步） */
  async sync(actor: KnowledgeActor, projectId: string, options: { silent?: boolean } = {}) {
    await this.#project(actor, projectId)
    const plan = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const sources = await this.#poiSources(tx, projectId)
      const entries = await this.#poiEntries(tx, projectId)
      return { sources, entries }
    })
    const byPoi = new Map(plan.entries.map((e) => [e.sourcePoiId as string, e]))
    const changed = [...plan.sources.values()].filter(
      (s) => byPoi.get(s.poiId)?.sourceHash !== s.hash,
    )
    const orphans = plan.entries.filter((e) => !plan.sources.has(e.sourcePoiId as string))
    const counts = {
      created: 0,
      updated: 0,
      removed: orphans.length,
      unchanged: plan.sources.size - changed.length,
    }
    if (!changed.length && !orphans.length) return counts
    const vectors = new Map<string, (number[] | null)[]>()
    for (const s of changed) vectors.set(s.poiId, await this.#embed(s.chunks))
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      for (const s of changed) {
        const existing = byPoi.get(s.poiId)
        const body = s.chunks
          .map((c) => `${c.heading}\n${c.content}`)
          .join('\n\n')
          .slice(0, 200_000)
        let entry: KnowledgeEntryRow
        if (existing) {
          const [row] = await tx
            .update(knowledgeEntries)
            .set({
              title: s.title,
              body,
              sourceHash: s.hash,
              revision: existing.revision + 1,
              version: existing.version + 1,
              updatedBy: actor.userId,
            })
            .where(eq(knowledgeEntries.id, existing.id))
            .returning()
          await tx.insert(knowledgeRevisions).values({
            tenantId: actor.tenantId,
            entryId: existing.id,
            revision: existing.revision,
            snapshot: {
              title: existing.title,
              question: existing.question,
              body: existing.body,
              langs: existing.langs,
              tags: existing.tags,
              status: existing.status,
              expiresAt: iso(existing.expiresAt),
            },
            createdBy: actor.userId,
          })
          entry = row as KnowledgeEntryRow
          counts.updated++
        } else {
          const [row] = await tx
            .insert(knowledgeEntries)
            .values({
              tenantId: actor.tenantId,
              projectId,
              kind: 'poi',
              title: s.title,
              body,
              sourcePoiId: s.poiId,
              sourceHash: s.hash,
              createdBy: actor.userId,
              updatedBy: actor.userId,
            })
            .returning()
          entry = row as KnowledgeEntryRow
          counts.created++
        }
        await this.#writeChunks(tx, entry, s.chunks, vectors.get(s.poiId) ?? [])
      }
      // 点位删了或内容清空：派生条目直接删掉（分块随外键删除）
      for (const o of orphans)
        await tx.delete(knowledgeEntries).where(eq(knowledgeEntries.id, o.id))
      if (!options.silent)
        await this.#audit(tx, actor, {
          action: 'knowledge.synced',
          targetType: 'project',
          targetId: projectId,
          after: counts,
        })
    })
    return counts
  }

  // ───────────────────────── 检索 ─────────────────────────

  async #keyword(
    tx: Transaction,
    projectId: string,
    terms: string[],
    lang: string | null,
    limit: number,
  ) {
    if (!terms.length) return [] as ScoredRow[]
    const result = await tx.execute(sql`
      with q as (select distinct jsonb_array_elements_text(${json(terms)}::jsonb) as term),
      active as (
        select c.id, c.tf, c.terms, c.token_count
          from knowledge_chunks c join knowledge_entries e on e.id = c.entry_id
         where c.project_id = ${projectId} and e.deleted_at is null and e.status = 'active'
           and (e.expires_at is null or e.expires_at > now())
           and (${lang}::text is null or cardinality(e.langs) = 0
                or exists (select 1 from unnest(e.langs) l where split_part(l, '-', 1) = ${lang}::text))
      ),
      stats as (select count(*)::float8 as n, greatest(coalesce(avg(token_count), 1), 1)::float8 as avgdl from active),
      df as (select q.term, count(a.id)::float8 as df from q join active a on a.terms @> array[q.term] group by q.term)
      select a.id,
             sum(ln(1 + (s.n - df.df + 0.5) / (df.df + 0.5))
                 * (a.tf ->> df.term)::float8 * (${BM25_K1}::float8 + 1)
                 / ((a.tf ->> df.term)::float8
                    + ${BM25_K1}::float8 * (1 - ${BM25_B}::float8 + ${BM25_B}::float8 * a.token_count / s.avgdl))) as score,
             array_agg(df.term order by df.term) as terms
        from active a cross join stats s join df on a.terms @> array[df.term]
       group by a.id
       order by score desc, a.id
       limit ${limit}`)
    return (result.rows as { id: string; score: number; terms: string[] }[]).map((r) => ({
      id: r.id,
      score: Number(r.score),
      terms: r.terms,
    }))
  }

  async #vector(tx: Transaction, projectId: string, q: string, lang: string | null, limit: number) {
    const provider = this.#embedding
    if (!provider) return [] as ScoredRow[]
    let vector: number[] | undefined
    try {
      ;[vector] = await provider.embed([q])
    } catch (error) {
      this.#log?.warn({ err: (error as Error).message }, '问句嵌入失败，只用关键词')
      return []
    }
    if (!vector) return []
    const literal = `[${vector.join(',')}]`
    const result = await tx.execute(sql`
      select c.id, 1 - (c.embedding <=> ${literal}::vector) as score
        from knowledge_chunks c join knowledge_entries e on e.id = c.entry_id
       where c.project_id = ${projectId} and e.deleted_at is null and e.status = 'active'
         and (e.expires_at is null or e.expires_at > now())
         and (${lang}::text is null or cardinality(e.langs) = 0
              or exists (select 1 from unnest(e.langs) l where split_part(l, '-', 1) = ${lang}::text))
         and c.embedding_model = ${provider.model} and c.embedding_dim = ${vector.length}
       order by c.embedding <=> ${literal}::vector
       limit ${limit}`)
    return (result.rows as { id: string; score: number }[]).map((r) => ({
      id: r.id,
      score: Number(r.score),
      terms: [],
    }))
  }

  async #hybrid(
    tenantId: string,
    projectId: string,
    q: string,
    options: { lang: string | null; limit: number },
  ): Promise<{ terms: string[]; hits: KnowledgeHit[] }> {
    const terms = [...new Set(searchTokens(q, { query: true }))]
    return withTenant(this.#db, tenantId, async (tx) => {
      const keyword = await this.#keyword(tx, projectId, terms, options.lang, 50)
      const vector = await this.#vector(tx, projectId, q, options.lang, 20)
      const fused = rrfFuse([keyword.map((k) => k.id), vector.map((v) => v.id)])
      const ids = [...fused.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, options.limit)
        .map(([id]) => id)
      if (!ids.length) return { terms: terms.filter((t) => !t.startsWith('py_')), hits: [] }
      const rows = (
        await tx.execute(sql`
          select c.id, c.entry_id, c.heading, c.content, e.kind, e.title, e.source_poi_id
            from knowledge_chunks c join knowledge_entries e on e.id = c.entry_id
           where c.id in (select jsonb_array_elements_text(${json(ids)}::jsonb)::uuid)`)
      ).rows as {
        id: string
        entry_id: string
        heading: string
        content: string
        kind: KnowledgeKind
        title: string
        source_poi_id: string | null
      }[]
      const byId = new Map(rows.map((r) => [r.id, r]))
      const kw = new Map(keyword.map((k) => [k.id, k]))
      const vec = new Map(vector.map((v) => [v.id, v]))
      const hits = ids.flatMap((id): KnowledgeHit[] => {
        const r = byId.get(id)
        if (!r) return []
        return [
          {
            entryId: r.entry_id,
            chunkId: r.id,
            kind: r.kind,
            title: r.title,
            ...(r.heading ? { heading: r.heading } : {}),
            segments: highlight(r.content, q),
            score: Math.round((fused.get(id) ?? 0) * 1e6) / 1e6,
            bm25: kw.has(id) ? Math.round((kw.get(id)?.score ?? 0) * 1000) / 1000 : null,
            vector: vec.has(id) ? Math.round((vec.get(id)?.score ?? 0) * 1000) / 1000 : null,
            poiId: r.source_poi_id,
            terms: (kw.get(id)?.terms ?? []).filter((t) => !t.startsWith('py_')),
          },
        ]
      })
      return { terms: terms.filter((t) => !t.startsWith('py_')), hits }
    })
  }

  async search(
    actor: KnowledgeActor,
    input: { projectId: string; q: string; lang?: string | undefined; limit: number },
  ) {
    await this.#project(actor, input.projectId)
    const lang = input.lang ? (input.lang.split('-')[0] ?? null) : null
    const result = await this.#hybrid(actor.tenantId, input.projectId, input.q, {
      lang,
      limit: input.limit,
    })
    return { ...result, embedding: this.embedding }
  }

  // ───────────────────────── 导览问答 ─────────────────────────

  async #guidePois(
    tx: Transaction,
    projectId: string,
    spaceId: string | null,
  ): Promise<GuidePoi[]> {
    const result = await tx.execute(sql`
      select p.id, p.name, p.aliases, p.icon_key, p.x, p.y, t.icon_key as type_icon, t.name as type_name,
             coalesce((select json_object_agg(split_part(x.lang, '-', 1), x.title)
                         from poi_texts x where x.poi_id = p.id and x.deleted_at is null and x.title <> ''), '{}') as titles,
             coalesce((select array_agg(a.alias) from poi_aliases a where a.poi_id = p.id and a.deleted_at is null), '{}') as extra
        from pois p left join poi_types t on t.id = p.type_id
       where p.project_id = ${projectId} and p.deleted_at is null and p.status = 'active' and p.placed
         and (${spaceId}::uuid is null or p.space_id = ${spaceId}::uuid)`)
    return (
      result.rows as {
        id: string
        name: { zh?: string; en?: string }
        aliases: string[]
        icon_key: string | null
        x: number
        y: number
        type_icon: string | null
        type_name: { zh?: string; en?: string } | null
        titles: Record<string, string>
        extra: string[]
      }[]
    ).map((r) => {
      const names: GuidePoi['names'] = {}
      for (const lang of ['zh', 'en', 'ja', 'ko'] as GuideLang[]) {
        const v =
          lang === 'zh'
            ? (r.name.zh ?? r.titles.zh)
            : lang === 'en'
              ? (r.name.en ?? r.titles.en)
              : r.titles[lang]
        if (v) names[lang] = v
      }
      return {
        id: r.id,
        names,
        aliases: [...new Set([...r.aliases, ...r.extra])],
        icons: [r.icon_key, r.type_icon].filter((i): i is string => Boolean(i)),
        typeNames: r.type_name ? Object.values(r.type_name).filter(Boolean) : [],
        x: r.x,
        y: r.y,
      }
    })
  }

  async ask(
    actor: KnowledgeActor,
    input: {
      projectId: string
      question: string
      slotId?: string | undefined
      lang?: GuideLang | undefined
    },
  ): Promise<
    GuideAnswerDto & {
      spaceId: string | null
      slot: {
        id: string
        name: string
        x: number | null
        y: number | null
        onNetwork: boolean
      } | null
      embedding: ReturnType<typeof embeddingInfo>
    }
  > {
    await this.#project(actor, input.projectId)
    // 点位内容改过就先同步（没变化时只是一次哈希比对）
    await this.sync(actor, input.projectId, { silent: true })
    const slot = input.slotId
      ? await withTenant(this.#db, actor.tenantId, async (tx) => {
          const [s] = await tx
            .select()
            .from(deviceSlots)
            .where(
              and(
                eq(deviceSlots.id, input.slotId as string),
                eq(deviceSlots.projectId, input.projectId),
                sql`${deviceSlots.deletedAt} is null`,
              ),
            )
          return s
        })
      : null
    if (input.slotId && !slot)
      throw contractError('DEVICE_SLOT_NOT_FOUND', { slotId: input.slotId })
    const spaceId = slot?.spaceId ?? null
    const pois = await withTenant(this.#db, actor.tenantId, (tx) =>
      this.#guidePois(tx, input.projectId, spaceId),
    )
    let network: Awaited<ReturnType<RouteNetworkEditor['routing']>> | null = null
    if (spaceId && this.#routes) {
      try {
        network = await this.#routes.routing(actor, spaceId)
      } catch {
        network = null
      }
    }
    const onNetwork = Boolean(slot && network?.graph.nodes.some((n) => n.slotId === slot.id))
    const answer = await answerQuestion(input.question, {
      pois,
      network: network
        ? {
            graph: network.graph,
            scale: network.scale,
            walkSpeed: network.settings.walkSpeed,
            accessibleSpeed: network.settings.accessibleSpeed,
            stairsPenalty: network.settings.stairsPenalty,
          }
        : null,
      here: slot ? { slotId: slot.id, name: slot.name, x: slot.x, y: slot.y } : null,
      lang: input.lang ?? null,
      search: async (q, o) => {
        const r = await this.#hybrid(actor.tenantId, input.projectId, q, {
          lang: o.lang,
          limit: o.limit,
        })
        return r.hits
      },
    })
    return {
      ...answer,
      spaceId,
      slot: slot ? { id: slot.id, name: slot.name, x: slot.x, y: slot.y, onNetwork } : null,
      embedding: this.embedding,
    }
  }
}
