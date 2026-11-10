/**
 * 介绍表导入（多语言与语音 §3）：上传 → 解析与分析（import-parse.ts）→ 点位匹配（编号 → 外部键 → 名称 → 别名 → 模糊）→
 * 差异（新增 / 更新 / 无变化 / 冲突 / 未匹配）→ 核对 → 应用（单事务 + Outbox）→ 撤销最近一次。
 * 解析在请求里同步完成（100 点位 × 4 语种的表在 1 秒内），见 M2 计划「实施偏离」。
 */
import type { ImportBatch, ImportColumn, ImportRow } from '@zhijing/contract'
import { IMPORT_MAX_BYTES } from '@zhijing/contract'
import {
  cleanImportName,
  confidenceBand,
  effectiveIconKey,
  foldHan,
  fuzzyScore,
  guessPoiTypeByName,
  type ImportField,
  MATCH_AUTO,
  MATCH_MIN,
  matchKey,
  uuidv7,
} from '@zhijing/core'
import {
  and,
  appendToOutbox,
  asc,
  assets,
  audioAssets,
  type Database,
  desc,
  eq,
  type ImportBatchRow,
  type ImportRowRow,
  importBatches,
  importRows,
  importTemplates,
  inArray,
  isNotNull,
  isNull,
  mediaAssets,
  type PoiTextRow,
  poiAliases,
  poiMedia,
  pois,
  poiTextRevisions,
  poiTexts,
  poiTypes,
  spaces,
  sql,
  type Transaction,
  withTenant,
} from '@zhijing/db'
import type { ObjectStorage } from '@zhijing/storage'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import { buildEvent } from '../../events.js'
import type { MediaLibrary } from '../media/library.pg.js'
import {
  openZipPackage,
  parseDocxForImport,
  parsePdfForImport,
  type ZipMediaEntry,
} from './import-doc.js'
import {
  type Analysis,
  analyze,
  ImportParseError,
  type ImportUnit,
  type ParsedSheet,
  parseWorkbook,
} from './import-parse.js'
import { storeAsset } from './store.js'
import {
  type ContentActor,
  type ContentService,
  hashesOf,
  normalizeFields,
  refreshPoiCache,
  sha256,
  writeText,
} from './texts.pg.js'

const fold = (t: string) => matchKey(t, foldHan)

/** 讲解音频只收 mp3 / opus（audio_assets 格式约束）；wav / m4a 等格式不支持，挂不上 */
export const NARRATION_AUDIO_FORMATS = new Set(['mp3', 'opus'])

export function isUnsupportedMedia(m: { kind: string; fileName: string }): boolean {
  if (m.kind !== 'audio') return false
  const ext = m.fileName.toLowerCase().split('.').pop() ?? ''
  return !NARRATION_AUDIO_FORMATS.has(ext)
}

/**
 * 整行把握分（D5；返工 R08「红必改」）：红只给必须人处理的行——歧义、未决冲突、缺名称、
 * 语种低档拿不准、文件内重复未决。未匹配的新行本身不是红：还没决定时给黄（68，建议看），
 * 人点了「新建」转黄上沿（82）、点了「跳过」视为已处理（90）；冲突一旦有了决定
 * （保留 / 覆盖 / 跳过 / 新建等）也不再封顶到红。
 * B01：名称齐全的未决新行语种中档（中文 0.75 常态）扣分后保黄带下沿 60，不落红。
 */
export function rowConfidence(
  u: Pick<ImportUnit, 'lang' | 'langConfidence' | 'fields' | 'names'>,
  m: Pick<Match, 'poiId' | 'method' | 'score' | 'ambiguous'>,
  d: { diff: string; resolution: string | null },
): number {
  let s: number
  if (!m.poiId) {
    if (m.ambiguous) s = 35
    else if (d.resolution === 'create') s = 82
    else if (d.resolution === 'skip') s = 90
    else s = 68
  } else if (m.method === 'fuzzy') s = Math.round(m.score * 100) - 5
  else s = 100
  const band = u.lang ? confidenceBand(u.langConfidence) : 'low'
  if (band === 'medium') s -= 12
  if (band === 'low') s -= 35
  const hasName = Boolean(u.fields.title || u.names.some(Boolean))
  // B01：名称齐全的未决新行，语种中档不落红——中文行语种置信常态就是 0.75（中档），
  // 68 − 12 = 56 会把整批新行压成「必须处理」并拦住导入；这类行扣完分保住黄带下沿，
  // 只有语种低档（33 档）才进红。歧义 / 冲突行不适用（下方冲突封顶照常压红）。
  if (!m.poiId && !m.ambiguous && band === 'medium' && hasName && d.diff !== 'conflict')
    s = Math.max(s, 60)
  // 未决冲突封顶到红；已决冲突（有 resolution）回到黄区，不拦导入
  if (d.diff === 'conflict') s = d.resolution ? Math.max(s, 70) : Math.min(s, 40)
  if (d.diff === 'unchanged') s = Math.max(s, 90)
  // 缺名称：未匹配又没标题（建点位都不知道叫什么）才必须人处理（选了跳过除外）；
  // 名称看整组的名字候选——外语单元自己没有标题列、但同组有中文名，不算缺名称；
  // 已匹配的行只有简介 / 讲解稿也是正常形态，不算缺名称
  if (!m.poiId && !hasName && d.resolution !== 'skip') s = Math.min(s, 30)
  if (
    !u.fields.title &&
    !u.fields.body &&
    !u.fields.summary &&
    !u.fields.script &&
    d.resolution !== 'skip'
  )
    s = Math.min(s, 30)
  return Math.max(0, Math.min(100, s))
}

/** 这一行是不是「未处理的红行」（R08）：红档、且不是已明确跳过的行 */
export function isUnresolvedRed(row: {
  raw: Record<string, string>
  diff: string | null
  resolution: string | null
}): boolean {
  if (row.resolution === 'skip') return false
  const stored = row.raw.confidence ? Number(row.raw.confidence) : Number.NaN
  if (Number.isFinite(stored)) return confidenceBand3(stored) === 'red'
  return row.diff === 'conflict' && !row.resolution
}

/** 把握分三档：绿直接过、黄建议看、红必须改 */
export function confidenceBand3(score: number): 'green' | 'yellow' | 'red' {
  return score >= 85 ? 'green' : score >= 60 ? 'yellow' : 'red'
}

type Override = {
  sheet: string
  index: number
  field: ImportField | null
  lang: string | null
  decidedBy: 'template' | 'user'
}

interface Match {
  poiId: string | null
  method: ImportRowRow['matchMethod']
  score: number
  candidates: { poiId: string; title: string; score: number }[]
  ambiguous: boolean
}

interface MediaManifestEntry extends ZipMediaEntry {
  matched: boolean
  /** B11：格式不支持（讲解音频 wav / m4a 等），清单不得标已配上、入库不挂 */
  unsupported?: boolean
}

/** 批次 mapping 里跨重算保留的键（媒体清单、来源形态、落位、已挂媒体） */
interface BatchExtras {
  sourceKind?: 'sheet' | 'document' | 'zip'
  mediaFiles?: MediaManifestEntry[]
  placements?: Record<string, { x: number; y: number }>
  attachedMedia?: { poiId: string; mediaId: string }[]
  /** 入库时挂上的讲解音频（audio_assets 行 id；撤销时一并撤，R06/R14） */
  attachedAudio?: { poiId: string; audioId: string }[]
  /** 本批顺手新建的类型 id（撤销时无点位引用了才删，R06） */
  createdTypeIds?: string[]
}

export class ContentImporter {
  readonly #db: Database
  readonly #storage: ObjectStorage
  readonly #content: ContentService
  readonly #media: MediaLibrary | undefined
  /** 入库后自动生成讲解（server 接线 VoiceService.generate 的 missing 模式）；返回排队条数 */
  onApplied:
    | ((actor: ContentActor, projectId: string, poiIds: string[]) => Promise<number>)
    | null = null

  constructor(deps: {
    db: Database
    storage: ObjectStorage
    content: ContentService
    media?: MediaLibrary
  }) {
    this.#db = deps.db
    this.#storage = deps.storage
    this.#content = deps.content
    this.#media = deps.media
  }

  async #langs(actor: ContentActor, projectId: string) {
    const project = await this.#content.project(actor, projectId)
    const rows = await this.#content.languagesOf(actor.tenantId, projectId, project.languages)
    return {
      enabled: rows.filter((r) => r.enabled).map((r) => r.lang),
      defaultLang: rows.find((r) => r.isDefault)?.lang ?? 'zh-Hans',
    }
  }

  async #batch(actor: ContentActor, id: string): Promise<ImportBatchRow> {
    const [row] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx.select().from(importBatches).where(eq(importBatches.id, id)),
    )
    if (!row) throw contractError('IMPORT_NOT_FOUND')
    await this.#content.project(actor, row.projectId)
    return row
  }

  async #readFile(actor: ContentActor, batch: ImportBatchRow) {
    if (!batch.fileAssetId)
      throw contractError('IMPORT_FILE_INVALID', { detail: '原文件已不可用，请重新上传' })
    const [asset] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(assets)
        .where(eq(assets.id, batch.fileAssetId as string)),
    )
    const object = asset ? await this.#storage.get(asset.storageKey) : null
    if (!object)
      throw contractError('IMPORT_FILE_INVALID', { detail: '原文件已不可用，请重新上传' })
    return object.body as Uint8Array
  }

  async #parse(bytes: Uint8Array, fileName: string, encoding: 'auto' | 'utf-8' | 'gb18030') {
    try {
      return await parseWorkbook(bytes, fileName, encoding)
    } catch (error) {
      if (error instanceof ImportParseError)
        throw contractError('IMPORT_FILE_INVALID', { detail: error.message })
      throw contractError('IMPORT_FILE_INVALID', { detail: (error as Error).message.slice(0, 200) })
    }
  }

  async #wrap<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      if (error instanceof ImportParseError)
        throw contractError('IMPORT_FILE_INVALID', { detail: error.message })
      throw error
    }
  }

  /** 压缩包里的主文档按扩展名解析（与外层上传同一套） */
  async #parseInner(
    bytes: Uint8Array,
    name: string,
    encoding: 'auto' | 'utf-8' | 'gb18030',
  ): Promise<{ sheets: ParsedSheet[]; encoding: string | null }> {
    if (/\.docx$/i.test(name)) return { sheets: await parseDocxForImport(bytes), encoding: null }
    if (/\.pdf$/i.test(name)) return { sheets: await parsePdfForImport(bytes), encoding: null }
    return this.#parse(bytes, name, encoding)
  }

  async upload(
    actor: ContentActor,
    input: { projectId: string; file: File; encoding: 'auto' | 'utf-8' | 'gb18030' },
  ): Promise<ImportBatch> {
    const { enabled, defaultLang } = await this.#langs(actor, input.projectId)
    if (input.file.size > IMPORT_MAX_BYTES)
      throw contractError('IMPORT_FILE_INVALID', { detail: '超过 20 MB，请拆分后分批导入' })
    const bytes = new Uint8Array(await input.file.arrayBuffer())
    const fileName = input.file.name || 'import.xlsx'
    // 来源形态分流：PDF / Word 走文档解析；zip 找里面的主文档 + 媒体清单；其余照旧表格解析
    const isPdf =
      (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) ||
      /\.pdf$/i.test(fileName)
    let sheets: ParsedSheet[]
    let parsedEncoding: string | null = null
    let sourceKind: BatchExtras['sourceKind'] = 'sheet'
    let mediaManifest: MediaManifestEntry[] = []
    if (isPdf) {
      sheets = await this.#wrap(() => parsePdfForImport(bytes))
      sourceKind = 'document'
    } else if (/\.docx$/i.test(fileName)) {
      sheets = await this.#wrap(() => parseDocxForImport(bytes))
      sourceKind = 'document'
    } else if (/\.zip$/i.test(fileName)) {
      const pkg = await this.#wrap(() => openZipPackage(bytes))
      if (!pkg.mainName)
        throw contractError('IMPORT_FILE_INVALID', {
          detail:
            '压缩包里没有表格或文档（xlsx / csv / docx / pdf），只有媒体文件时请先导入点位内容',
        })
      const inner = await pkg.bytesOf(pkg.mainName)
      const parsed = await this.#wrap(() =>
        this.#parseInner(inner, pkg.mainName as string, input.encoding),
      )
      sheets = parsed.sheets
      parsedEncoding = parsed.encoding
      mediaManifest = pkg.media.map((m) => ({
        ...m,
        matched: false,
        unsupported: isUnsupportedMedia(m),
      }))
      sourceKind = 'zip'
    } else {
      const parsed = await this.#parse(bytes, fileName, input.encoding)
      sheets = parsed.sheets
      parsedEncoding = parsed.encoding
    }
    const parsed = { sheets, encoding: parsedEncoding }
    let analysis = analyze(parsed.sheets, enabled, defaultLang)
    if (!analysis.units.length && !analysis.columns.some((c) => c.field))
      throw contractError('IMPORT_FILE_INVALID', {
        detail: '没有认出任何列（编号、名称、简介、正文、讲解稿……）',
      })
    const signature = sha256(analysis.signature)
    const [template] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(importTemplates)
        .where(
          and(
            eq(importTemplates.projectId, input.projectId),
            eq(importTemplates.signature, signature),
          ),
        ),
    )
    if (template) {
      const overrides = ((template.mapping.columns as Override[] | undefined) ?? []).map((c) => ({
        ...c,
        decidedBy: 'template' as const,
      }))
      analysis = analyze(parsed.sheets, enabled, defaultLang, overrides)
    }
    const isXlsx = bytes[0] === 0x50 && bytes[1] === 0x4b && sourceKind === 'sheet'
    const stored = /\.docx$/i.test(fileName)
      ? {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          ext: '.docx',
        }
      : /\.pdf$/i.test(fileName) || isPdf
        ? { type: 'application/pdf', ext: '.pdf' }
        : /\.zip$/i.test(fileName)
          ? { type: 'application/zip', ext: '.zip' }
          : isXlsx
            ? {
                type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                ext: '.xlsx',
              }
            : { type: 'text/csv', ext: '.csv' }
    const file = await storeAsset(
      this.#db,
      this.#storage,
      actor.tenantId,
      bytes,
      stored.type,
      stored.ext,
      fileName,
    )
    const id = uuidv7()
    await withTenant(this.#db, actor.tenantId, (tx) =>
      tx.insert(importBatches).values({
        id,
        tenantId: actor.tenantId,
        projectId: input.projectId,
        fileAssetId: file.id,
        fileName: fileName.slice(0, 200),
        encoding: parsed.encoding,
        layout: analysis.layout,
        createdBy: actor.userId,
      }),
    )
    await this.#compute(
      actor,
      id,
      input.projectId,
      analysis,
      enabled,
      signature,
      Boolean(template),
      {
        sourceKind,
        mediaFiles: mediaManifest,
      },
    )
    return this.get(actor, id)
  }

  /** 按分析结果重建导入单元：匹配点位、算差异、写 import_rows，更新批次的映射与计数 */
  async #compute(
    actor: ContentActor,
    batchId: string,
    projectId: string,
    analysis: Analysis,
    enabled: readonly string[],
    signature: string,
    templateApplied: boolean,
    extras?: BatchExtras,
  ) {
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      await tx.delete(importRows).where(eq(importRows.batchId, batchId))
      const index = await this.buildIndex(tx, projectId)
      // 每个分组（点位）匹配一次：名称取该组全部语种的标题
      const groups = new Map<string, ImportUnit[]>()
      for (const u of analysis.units) groups.set(u.group, [...(groups.get(u.group) ?? []), u])
      const matches = new Map<string, Match>()
      for (const [group, units] of groups) matches.set(group, this.#match(index, units))
      // R05 文件内重复：未匹配（且非歧义）的分组之间再按名称折叠比一次——同名多组里
      // 第一组照常未匹配，其余组标 duplicate_in_file 冲突，等人选（新建另一个 / 跳过），默认只建一个
      const unmatchedNameGroups = new Map<string, string[]>()
      for (const [group, units] of groups) {
        const m = matches.get(group) as Match
        if (m.poiId || m.ambiguous) continue
        const key = fold(units.flatMap((u) => u.names)[0] ?? units[0]?.fields.title ?? '')
        if (!key) continue
        unmatchedNameGroups.set(key, [...(unmatchedNameGroups.get(key) ?? []), group])
      }
      const duplicateUnmatched = new Set<string>()
      for (const gs of unmatchedNameGroups.values())
        if (gs.length > 1) for (const g of gs.slice(1)) duplicateUnmatched.add(g)
      // 文件内同一点位同一语种出现多次
      const seen = new Map<string, number>()
      const keyOf = (u: ImportUnit, m: Match) => (m.poiId && u.lang ? `${m.poiId}|${u.lang}` : null)
      for (const u of analysis.units) {
        const k = keyOf(u, matches.get(u.group) as Match)
        if (k) seen.set(k, (seen.get(k) ?? 0) + 1)
      }
      // B04 重复组元数据（写进 raw，rows() 透出 duplicate 字段，resolve / apply 据此处置）：
      // matched = 同点位同语种多行（组键 poiId|lang）；unmatched = 同名多组（组键 unmatched|折叠名）。
      // 主行 = 组内最先出现的行（行号最小）。
      interface DupInfo {
        group: string
        kind: 'matched' | 'unmatched'
        name: string
        rowNos: number[]
        primaryRowNo: number
      }
      const dupInfoByUnit = new Map<ImportUnit, DupInfo>()
      const matchedSets = new Map<string, ImportUnit[]>()
      for (const u of analysis.units) {
        const k = keyOf(u, matches.get(u.group) as Match)
        if (k) matchedSets.set(k, [...(matchedSets.get(k) ?? []), u])
      }
      for (const [k, us] of matchedSets) {
        if (us.length < 2) continue
        const rowNos = [...new Set(us.map((u) => u.rowNo))].sort((a, b) => a - b)
        for (const u of us)
          dupInfoByUnit.set(u, {
            group: k,
            kind: 'matched',
            name: u.names[0] ?? u.fields.title ?? '',
            rowNos,
            primaryRowNo: rowNos[0] as number,
          })
      }
      for (const [key, gs] of unmatchedNameGroups) {
        if (gs.length < 2) continue
        const groupUnits = gs.map((g) => groups.get(g) as ImportUnit[])
        const rowNos = [
          ...new Set(groupUnits.map((us) => Math.min(...us.map((u) => u.rowNo)))),
        ].sort((a, b) => a - b)
        const name = groupUnits[0]?.[0]?.names[0] ?? groupUnits[0]?.[0]?.fields.title ?? ''
        for (const us of groupUnits)
          for (const u of us)
            dupInfoByUnit.set(u, {
              group: `unmatched|${key}`,
              kind: 'unmatched',
              name,
              rowNos,
              primaryRowNo: rowNos[0] as number,
            })
      }
      const values: (typeof importRows.$inferInsert)[] = []
      for (const u of analysis.units) {
        const m = matches.get(u.group) as Match
        const k = keyOf(u, m)
        const dup = k ? (seen.get(k) ?? 0) > 1 : false
        const dupInfo = dupInfoByUnit.get(u)
        const existing =
          m.poiId && u.lang ? (index.texts.get(`${m.poiId}|${u.lang}`) ?? null) : null
        const d = this.#diff(
          u,
          m,
          existing,
          index.importedTexts,
          dup,
          duplicateUnmatched.has(u.group),
        )
        const confidence = rowConfidence(u, m, d)
        values.push({
          tenantId: actor.tenantId,
          batchId,
          sheet: u.sheet,
          rowNo: u.rowNo,
          raw: {
            group: u.group,
            key: u.code ?? u.names[0] ?? '',
            code: u.code ?? '',
            aliases: u.aliases.join('、'),
            names: u.names.join('\u001f'),
            ...u.fields,
            type: u.typeName ?? '',
            confidence: String(confidence),
            band: confidenceBand3(confidence),
            conflictReason: d.conflictReason ?? '',
            ...(dupInfo
              ? {
                  dupGroup: dupInfo.group,
                  dupKind: dupInfo.kind,
                  dupName: dupInfo.name,
                  dupRows: dupInfo.rowNos.join(','),
                  dupPrimary: String(dupInfo.primaryRowNo),
                }
              : {}),
          },
          lang: u.lang,
          langConfidence: u.langConfidence,
          langDecidedBy: 'auto',
          matchPoiId: m.poiId,
          matchMethod: m.poiId ? m.method : null,
          matchScore: m.score,
          candidates: m.candidates,
          diff: d.diff,
          resolution: d.resolution,
        })
      }
      for (let i = 0; i < values.length; i += 500)
        await tx.insert(importRows).values(values.slice(i, i + 500))
      const counts = await this.#stats(tx, batchId)
      const langCounts = new Map<string, number>()
      for (const u of analysis.units)
        if (u.lang) langCounts.set(u.lang, (langCounts.get(u.lang) ?? 0) + 1)
      // 跨重算保留的批次附加信息（来源形态、媒体清单、落位、已挂媒体）：新上传给了就用新的
      const [current] = await tx
        .select({ mapping: importBatches.mapping })
        .from(importBatches)
        .where(eq(importBatches.id, batchId))
      const kept = (current?.mapping ?? {}) as BatchExtras
      const mediaFiles = (extras?.mediaFiles ?? kept.mediaFiles ?? []).map((m) => ({
        ...m,
        unsupported: m.unsupported ?? isUnsupportedMedia(m),
        // 媒体配对：文件名认出的点位名与本批任一行名称或既有点位名称折叠后相同
        matched:
          index.names.has(fold(m.poiName)) ||
          analysis.units.some((u) => u.names.some((n) => fold(n) === fold(m.poiName))),
      }))
      await tx
        .update(importBatches)
        .set({
          status: 'ready',
          layout: analysis.layout,
          mapping: {
            columns: analysis.columns,
            sheets: analysis.sheets,
            signature,
            templateApplied,
            detectedLangs: [...langCounts].map(([lang, cells]) => ({
              lang,
              cells,
              enabled: enabled.includes(lang),
            })),
            sourceKind: extras?.sourceKind ?? kept.sourceKind ?? 'sheet',
            mediaFiles,
            ...(kept.placements ? { placements: kept.placements } : {}),
            ...(kept.attachedMedia ? { attachedMedia: kept.attachedMedia } : {}),
            ...(kept.attachedAudio ? { attachedAudio: kept.attachedAudio } : {}),
            ...(kept.createdTypeIds ? { createdTypeIds: kept.createdTypeIds } : {}),
          },
          stats: counts,
        })
        .where(eq(importBatches.id, batchId))
    })
  }

  async buildIndex(tx: Transaction, projectId: string) {
    const poiRows = await tx
      .select({
        id: pois.id,
        code: pois.code,
        importKey: pois.importKey,
        name: pois.name,
        aliases: pois.aliases,
      })
      .from(pois)
      .where(and(eq(pois.projectId, projectId), isNull(pois.deletedAt)))
    const textRows = await tx
      .select()
      .from(poiTexts)
      .where(and(eq(poiTexts.projectId, projectId), isNull(poiTexts.deletedAt)))
    const aliasRows = await tx
      .select({ poiId: poiAliases.poiId, alias: poiAliases.alias })
      .from(poiAliases)
      .where(and(eq(poiAliases.projectId, projectId), isNull(poiAliases.deletedAt)))
    const imported = textRows.length
      ? await tx
          .selectDistinct({ id: poiTextRevisions.poiTextId })
          .from(poiTextRevisions)
          .where(
            and(
              inArray(
                poiTextRevisions.poiTextId,
                textRows.map((t) => t.id),
              ),
              isNotNull(poiTextRevisions.importBatchId),
            ),
          )
      : []
    const add = (map: Map<string, Set<string>>, key: string, id: string) => {
      if (!key) return
      map.set(key, (map.get(key) ?? new Set()).add(id))
    }
    // 删点位只软删 pois 行，poi_texts / poi_aliases 会残留孤儿行；索引只收活点位的
    // 文本与别名，否则已删点位的同名标题会把新点位顶成歧义、候选还会指向已删点位
    const live = new Set(poiRows.map((p) => p.id))
    const liveTextRows = textRows.filter((t) => live.has(t.poiId))
    const codes = new Map<string, Set<string>>()
    const keys = new Map<string, Set<string>>()
    const names = new Map<string, Set<string>>()
    const aliases = new Map<string, Set<string>>()
    const titles = new Map<string, string>()
    const fuzzy: { key: string; poiId: string }[] = []
    for (const p of poiRows) {
      if (p.code) add(codes, p.code.trim().toLowerCase(), p.id)
      if (p.importKey) add(keys, p.importKey.trim().toLowerCase(), p.id)
      titles.set(p.id, p.name.zh)
      for (const n of Object.values(p.name)) if (n) add(names, fold(n), p.id)
      for (const a of p.aliases) add(aliases, fold(a), p.id)
    }
    for (const t of liveTextRows) if (t.title) add(names, fold(t.title), t.poiId)
    for (const a of aliasRows) if (live.has(a.poiId)) add(aliases, fold(a.alias), a.poiId)
    for (const [key, ids] of names) for (const id of ids) fuzzy.push({ key, poiId: id })
    return {
      codes,
      keys,
      names,
      aliases,
      titles,
      fuzzy,
      texts: new Map(liveTextRows.map((t) => [`${t.poiId}|${t.lang}`, t])),
      importedTexts: new Set(imported.map((r) => r.id)),
    }
  }

  #match(index: Awaited<ReturnType<ContentImporter['buildIndex']>>, units: ImportUnit[]): Match {
    const one = (set: Set<string> | undefined, method: Match['method']): Match | null => {
      if (!set?.size) return null
      if (set.size === 1)
        return { poiId: [...set][0] as string, method, score: 1, candidates: [], ambiguous: false }
      return {
        poiId: null,
        method,
        score: 1,
        candidates: [...set].map((id) => ({
          poiId: id,
          title: index.titles.get(id) ?? '',
          score: 1,
        })),
        ambiguous: true,
      }
    }
    const code = units
      .find((u) => u.code)
      ?.code?.trim()
      .toLowerCase()
    if (code) {
      const hit = one(index.codes.get(code), 'code') ?? one(index.keys.get(code), 'import_key')
      if (hit) return hit
    }
    const names = [
      ...new Set(
        units
          .flatMap((u) => u.names)
          .map(fold)
          .filter(Boolean),
      ),
    ]
    for (const n of names) {
      const hit = one(index.names.get(n), 'name')
      if (hit) return hit
    }
    const aliasKeys = [...new Set([...names, ...units.flatMap((u) => u.aliases).map(fold)])]
    for (const n of aliasKeys) {
      const hit = one(index.aliases.get(n), 'alias')
      if (hit) return hit
    }
    // 模糊：每个点位取最高分，前 5 个候选
    const best = new Map<string, number>()
    for (const n of names)
      for (const f of index.fuzzy) {
        const s = fuzzyScore(n, f.key)
        if (s > (best.get(f.poiId) ?? 0)) best.set(f.poiId, s)
      }
    const ranked = [...best].sort((a, b) => b[1] - a[1]).slice(0, 5)
    const candidates = ranked
      .filter(([, s]) => s >= MATCH_MIN)
      .map(([poiId, score]) => ({ poiId, title: index.titles.get(poiId) ?? '', score }))
    const top = candidates[0]
    if (top && top.score >= MATCH_AUTO && (candidates[1]?.score ?? 0) < MATCH_AUTO)
      return { poiId: top.poiId, method: 'fuzzy', score: top.score, candidates, ambiguous: false }
    if (top) return { poiId: null, method: 'fuzzy', score: top.score, candidates, ambiguous: true }
    return { poiId: null, method: null, score: 0, candidates: [], ambiguous: false }
  }

  #diff(
    u: { fields: ImportUnit['fields']; lang: string | null },
    m: Pick<Match, 'poiId' | 'ambiguous'>,
    existing: PoiTextRow | null,
    imported: ReadonlySet<string>,
    duplicate: boolean,
    unmatchedDuplicate = false,
  ): {
    diff: NonNullable<ImportRowRow['diff']>
    resolution: ImportRowRow['resolution']
    conflictReason: string | null
  } {
    if (!m.poiId) {
      if (m.ambiguous)
        return { diff: 'conflict', resolution: null, conflictReason: 'ambiguous_match' }
      // R05：文件内同名未匹配的后续组——冲突未决，等人选（默认只有第一组能新建）
      if (unmatchedDuplicate)
        return { diff: 'conflict', resolution: null, conflictReason: 'duplicate_in_file' }
      return { diff: 'unmatched', resolution: null, conflictReason: null }
    }
    // B04：同一点位同一语种出现多次——全部未决（红），等人选定用哪一行；
    // 不再默认最后一行覆盖（旧口径 lastDuplicate 给 apply、其余 skip 是静默覆盖）
    if (duplicate)
      return { diff: 'conflict', resolution: null, conflictReason: 'duplicate_in_file' }
    if (!existing) return { diff: 'new', resolution: 'apply', conflictReason: null }
    const { contentHash } = hashesOf(normalizeFields({ ...existing, ...nonEmpty(u.fields) }))
    if (contentHash === existing.contentHash)
      return { diff: 'unchanged', resolution: null, conflictReason: null }
    if (existing.status === 'locked')
      return { diff: 'conflict', resolution: 'keep', conflictReason: 'locked' }
    // 介绍表是客户自己写的文字：已审内容照常更新（导入即已审），只有锁定与导入后又手工改过的进冲突
    if (existing.source === 'manual' && imported.has(existing.id))
      return { diff: 'conflict', resolution: 'keep', conflictReason: 'edited_after_import' }
    return { diff: 'update', resolution: 'apply', conflictReason: null }
  }

  async #stats(tx: Transaction, batchId: string) {
    const rows = await tx
      .select({
        diff: importRows.diff,
        lang: importRows.lang,
        conf: importRows.langConfidence,
        by: importRows.langDecidedBy,
      })
      .from(importRows)
      .where(eq(importRows.batchId, batchId))
    const stats = {
      new: 0,
      update: 0,
      unchanged: 0,
      conflict: 0,
      unmatched: 0,
      lowLang: 0,
      rows: rows.length,
    }
    for (const r of rows) {
      if (r.diff) stats[r.diff as 'new'] += 1
      if (r.by === 'auto' && (!r.lang || confidenceBand(r.conf ?? 0) === 'low')) stats.lowLang += 1
    }
    return stats
  }

  #view(row: ImportBatchRow, canUndo: boolean): ImportBatch {
    const mapping = row.mapping as {
      columns?: ImportColumn[]
      sheets?: ImportBatch['sheets']
      detectedLangs?: ImportBatch['detectedLangs']
      templateApplied?: boolean
    } & BatchExtras
    return {
      id: row.id,
      projectId: row.projectId,
      fileName: row.fileName,
      encoding: row.encoding,
      layout: row.layout as ImportBatch['layout'],
      status: row.status as ImportBatch['status'],
      error: row.error,
      columns: (mapping.columns ?? []).map((c) => ({
        ...c,
        band: confidenceBand(c.langConfidence),
      })),
      sheets: mapping.sheets ?? [],
      detectedLangs: mapping.detectedLangs ?? [],
      templateApplied: mapping.templateApplied ?? false,
      sourceKind: mapping.sourceKind ?? 'sheet',
      mediaFiles: (mapping.mediaFiles ?? []).map((m) => ({
        fileName: m.fileName,
        poiName: m.poiName,
        matched: m.matched,
        unsupported: m.unsupported ?? isUnsupportedMedia(m),
      })),
      stats: {
        new: 0,
        update: 0,
        unchanged: 0,
        conflict: 0,
        unmatched: 0,
        lowLang: 0,
        rows: 0,
        ...(row.stats as object),
      },
      createdAt: row.createdAt.toISOString(),
      appliedAt: row.appliedAt?.toISOString() ?? null,
      undoneAt: row.undoneAt?.toISOString() ?? null,
      canUndo,
    }
  }

  async #latestApplied(tx: Transaction, projectId: string) {
    const [row] = await tx
      .select({ id: importBatches.id })
      .from(importBatches)
      .where(and(eq(importBatches.projectId, projectId), eq(importBatches.status, 'applied')))
      .orderBy(desc(importBatches.appliedAt))
      .limit(1)
    return row?.id ?? null
  }

  async get(actor: ContentActor, id: string): Promise<ImportBatch> {
    const row = await this.#batch(actor, id)
    const latest = await withTenant(this.#db, actor.tenantId, (tx) =>
      this.#latestApplied(tx, row.projectId),
    )
    return this.#view(row, row.status === 'applied' && latest === row.id)
  }

  async latest(actor: ContentActor, projectId: string) {
    await this.#content.project(actor, projectId)
    const [row] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select({ id: importBatches.id })
        .from(importBatches)
        .where(eq(importBatches.projectId, projectId))
        .orderBy(desc(importBatches.id))
        .limit(1),
    )
    return row ? this.get(actor, row.id) : null
  }

  async remap(
    actor: ContentActor,
    input: {
      id: string
      columns: { sheet: string; index: number; field: ImportField | null; lang: string | null }[]
      encoding?: 'utf-8' | 'gb18030' | undefined
    },
  ) {
    const batch = await this.#batch(actor, input.id)
    if (batch.status !== 'ready') throw contractError('IMPORT_NOT_READY', { status: batch.status })
    const { enabled, defaultLang } = await this.#langs(actor, batch.projectId)
    const bytes = await this.#readFile(actor, batch)
    const parsed = await this.#parse(
      bytes,
      batch.fileName,
      input.encoding ?? (batch.encoding as 'utf-8' | 'gb18030' | null) ?? 'auto',
    )
    const previous = ((batch.mapping.columns as ImportColumn[] | undefined) ?? []).filter(
      (c) => c.decidedBy !== 'auto',
    )
    const overrides: Override[] = [
      ...previous
        .filter((c) => !input.columns.some((n) => n.sheet === c.sheet && n.index === c.index))
        .map((c) => ({
          sheet: c.sheet,
          index: c.index,
          field: c.field,
          lang: c.lang,
          decidedBy: c.decidedBy as 'template' | 'user',
        })),
      ...input.columns.map((c) => ({ ...c, decidedBy: 'user' as const })),
    ]
    const analysis = analyze(parsed.sheets, enabled, defaultLang, overrides)
    if (parsed.encoding)
      await withTenant(this.#db, actor.tenantId, (tx) =>
        tx
          .update(importBatches)
          .set({ encoding: parsed.encoding })
          .where(eq(importBatches.id, batch.id)),
      )
    await this.#compute(
      actor,
      batch.id,
      batch.projectId,
      analysis,
      enabled,
      sha256(analysis.signature),
      Boolean(batch.mapping.templateApplied),
    )
    return this.get(actor, batch.id)
  }

  async rows(
    actor: ContentActor,
    input: {
      id: string
      diff?: ImportRow['diff'] | undefined
      needsDecision?: boolean | undefined
    },
  ): Promise<ImportRow[]> {
    const batch = await this.#batch(actor, input.id)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(importRows)
        .where(
          and(
            eq(importRows.batchId, batch.id),
            input.diff ? eq(importRows.diff, input.diff) : undefined,
          ),
        )
        .orderBy(asc(importRows.sheet), asc(importRows.rowNo), asc(importRows.lang))
      const poiIds = [
        ...new Set(rows.map((r) => r.matchPoiId).filter((x): x is string => Boolean(x))),
      ]
      const texts = poiIds.length
        ? await tx
            .select()
            .from(poiTexts)
            .where(and(inArray(poiTexts.poiId, poiIds), isNull(poiTexts.deletedAt)))
        : []
      const byKey = new Map(texts.map((t) => [`${t.poiId}|${t.lang}`, t]))
      const names = poiIds.length
        ? new Map(
            (
              await tx
                .select({ id: pois.id, name: pois.name })
                .from(pois)
                .where(inArray(pois.id, poiIds))
            ).map((p) => [p.id, p.name.zh]),
          )
        : new Map<string, string>()
      const extras = batch.mapping as BatchExtras
      const placements = extras.placements ?? {}
      const manifest = extras.mediaFiles ?? []
      return rows
        .map((r): ImportRow => {
          const band = r.lang ? confidenceBand(r.langConfidence ?? 0) : 'low'
          const existing =
            r.matchPoiId && r.lang ? byKey.get(`${r.matchPoiId}|${r.lang}`) : undefined
          const raw = r.raw
          const storedConfidence = raw.confidence ? Number(raw.confidence) : Number.NaN
          const confidence = Number.isFinite(storedConfidence)
            ? storedConfidence
            : rowConfidence(
                {
                  lang: r.lang,
                  langConfidence: r.langConfidence ?? 0,
                  names: (raw.names ?? '').split('\u001f').filter(Boolean),
                  fields: {
                    title: raw.title ?? '',
                    summary: '',
                    body: raw.body ?? '',
                    script: '',
                  },
                },
                {
                  poiId: r.matchPoiId,
                  method: r.matchMethod,
                  score: r.matchScore ?? 0,
                  ambiguous: raw.conflictReason === 'ambiguous_match',
                },
                { diff: r.diff ?? 'unmatched', resolution: r.resolution },
              )
          return {
            id: r.id,
            sheet: r.sheet,
            rowNo: r.rowNo,
            key: raw.key ?? '',
            lang: r.lang,
            langConfidence: r.langConfidence,
            langBand: r.langDecidedBy === 'user' ? 'high' : band,
            langDecidedBy: r.langDecidedBy as 'auto' | 'user',
            match: r.matchPoiId
              ? {
                  poiId: r.matchPoiId,
                  title: names.get(r.matchPoiId) ?? '',
                  method: (r.matchMethod ?? 'user') as NonNullable<ImportRow['match']>['method'],
                  score: r.matchScore ?? 1,
                }
              : null,
            candidates: r.candidates ?? [],
            diff: (r.diff ?? 'unmatched') as ImportRow['diff'],
            conflictReason: (raw.conflictReason || null) as ImportRow['conflictReason'],
            resolution: r.resolution as ImportRow['resolution'],
            before: existing
              ? {
                  title: existing.title,
                  summary: existing.summary,
                  body: existing.body,
                  script: existing.script,
                }
              : null,
            after: {
              title: raw.title ?? '',
              summary: raw.summary ?? '',
              body: raw.body ?? '',
              script: raw.script ?? '',
            },
            confidence,
            band: (raw.band as ImportRow['band']) ?? confidenceBand3(confidence),
            typeName: raw.type || null,
            pixel: placements[raw.group ?? ''] ?? null,
            mediaFiles: manifest
              .filter(
                (m) =>
                  fold(m.poiName) === fold(raw.key ?? '') ||
                  (raw.names ?? '').split('\u001f').some((n) => fold(n) === fold(m.poiName)),
              )
              .map((m) => m.fileName),
            duplicate: raw.dupKind
              ? {
                  kind: raw.dupKind as 'matched' | 'unmatched',
                  name: raw.dupName ?? '',
                  rowNos: (raw.dupRows ?? '')
                    .split(',')
                    .filter(Boolean)
                    .map((n) => Number(n)),
                  primaryRowNo: Number(raw.dupPrimary ?? r.rowNo),
                  isPrimary: Number(raw.dupPrimary ?? r.rowNo) === r.rowNo,
                }
              : null,
          }
        })
        .filter((r) =>
          input.needsDecision
            ? r.diff === 'conflict' ||
              r.diff === 'unmatched' ||
              (r.langDecidedBy === 'auto' && r.langBand === 'low')
            : true,
        )
    })
  }

  async resolve(
    actor: ContentActor,
    input: {
      id: string
      items: {
        rowId: string
        resolution?: ImportRow['resolution'] | undefined
        poiId?: string | undefined
        lang?: string | undefined
        title?: string | undefined
        typeName?: string | undefined
      }[]
    },
  ) {
    const batch = await this.#batch(actor, input.id)
    if (batch.status !== 'ready') throw contractError('IMPORT_NOT_READY', { status: batch.status })
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const index = await this.buildIndex(tx, batch.projectId)
      const ids = input.items.map((i) => i.rowId)
      const rows = ids.length
        ? await tx
            .select()
            .from(importRows)
            .where(and(eq(importRows.batchId, batch.id), inArray(importRows.id, ids)))
        : []
      const byId = new Map(rows.map((r) => [r.id, r]))
      // B04：重复行处置要看同组其他行（合并指向主行、选行后同组自动跳过），整批行一并读出
      const allRows = await tx.select().from(importRows).where(eq(importRows.batchId, batch.id))
      const allById = new Map(allRows.map((r) => [r.id, r]))
      const siblingSkip = new Set<string>()
      for (const item of input.items) {
        const row = byId.get(item.rowId)
        if (!row) continue
        const lang = item.lang ?? row.lang
        let poiId = row.matchPoiId
        let method = row.matchMethod
        if (item.poiId) {
          if (!index.titles.has(item.poiId))
            throw contractError('POI_NOT_FOUND', { poiId: item.poiId })
          poiId = item.poiId
          method = 'user'
        }
        const patch: Partial<typeof importRows.$inferInsert> = {}
        // R09 行内改名 / 改类型：清洗后写回 raw，按新名重新匹配并重算差异（持久化，apply 按新值入库）
        if (item.title !== undefined || item.typeName !== undefined) {
          const editedRaw: Record<string, string> = { ...row.raw }
          let names = (row.raw.names ?? '').split('\u001f').filter(Boolean)
          if (item.title !== undefined) {
            const cleaned = cleanImportName(item.title)
            editedRaw.title = cleaned
            // C04 判据：管理员在核对步显式改名才允许改既有点位名；raw.renamed 标记与
            // 「行名恰好是某点位的别名/近名」区分——apply 见此标记才写 title
            editedRaw.renamed = '1'
            names = [cleaned, ...names.filter((n) => n !== (row.raw.title ?? ''))].filter(Boolean)
            editedRaw.names = names.join('\u001f')
          }
          if (item.typeName !== undefined) editedRaw.type = cleanImportName(item.typeName)
          const unit: ImportUnit = {
            sheet: row.sheet,
            rowNo: row.rowNo,
            group: row.raw.group ?? row.id,
            code: row.raw.code || null,
            aliases: (row.raw.aliases ?? '').split('、').filter(Boolean),
            names,
            lang: row.lang,
            langConfidence: row.langConfidence ?? 0,
            fields: {
              title: editedRaw.title ?? '',
              summary: row.raw.summary ?? '',
              body: row.raw.body ?? '',
              script: row.raw.script ?? '',
            },
            typeName: editedRaw.type || null,
          }
          const m = this.#match(index, [unit])
          const existing =
            m.poiId && row.lang ? (index.texts.get(`${m.poiId}|${row.lang}`) ?? null) : null
          const d = this.#diff(
            { fields: unit.fields, lang: row.lang },
            m,
            existing,
            index.importedTexts,
            false,
            false,
          )
          Object.assign(patch, {
            matchPoiId: m.poiId,
            matchMethod: m.method,
            matchScore: m.score,
            candidates: m.candidates,
            diff: d.diff,
            resolution: d.resolution,
            raw: { ...editedRaw, conflictReason: d.conflictReason ?? '' },
          })
          poiId = m.poiId
          method = m.method
        }
        if (item.lang)
          Object.assign(patch, { lang: item.lang, langDecidedBy: 'user', langConfidence: 1 })
        if (item.poiId || item.lang) {
          const existing = poiId && lang ? (index.texts.get(`${poiId}|${lang}`) ?? null) : null
          const fields = {
            title: row.raw.title ?? '',
            summary: row.raw.summary ?? '',
            body: row.raw.body ?? '',
            script: row.raw.script ?? '',
          }
          const d = this.#diff(
            { fields, lang },
            { poiId, ambiguous: false },
            existing,
            index.importedTexts,
            false,
            false,
          )
          Object.assign(patch, {
            matchPoiId: poiId,
            matchMethod: poiId ? method : null,
            diff: d.diff,
            resolution: d.resolution,
            raw: {
              ...((patch.raw as Record<string, string> | undefined) ?? row.raw),
              conflictReason: d.conflictReason ?? '',
            },
          })
        }
        if (item.resolution !== undefined) patch.resolution = item.resolution
        // B04 重复行处置（合并 / 选行）：赶在把握分重算之前定下 resolution / diff / raw
        if (item.resolution === 'merge') {
          // 未匹配重复的非主行：并入主行所在分组（apply 时只建主行点位，本行内容写进主行点位）
          const primary =
            row.raw.dupKind === 'unmatched' && row.raw.dupPrimary
              ? allRows.find(
                  (r) =>
                    r.raw.dupGroup === row.raw.dupGroup && r.rowNo === Number(row.raw.dupPrimary),
                )
              : undefined
          if (primary && primary.id !== row.id) {
            patch.resolution = 'merge'
            patch.raw = {
              ...((patch.raw as Record<string, string> | undefined) ?? row.raw),
              mergedInto: primary.raw.group ?? primary.id,
            }
          } else {
            // 不是未匹配重复的非主行，合并无从谈起：忽略这次决定，保持原 resolution
            patch.resolution = row.resolution
          }
        } else if (item.resolution !== undefined && row.raw.mergedInto) {
          // 改成别的处置：清掉旧的合并指向
          const baseRaw = { ...((patch.raw as Record<string, string> | undefined) ?? row.raw) }
          delete baseRaw.mergedInto
          patch.raw = baseRaw
        }
        if (
          row.raw.dupKind === 'matched' &&
          (item.resolution === 'apply' || item.resolution === 'overwrite')
        ) {
          // 已匹配重复选行：本行按非重复重算差异；同组其余行在主循环后自动跳过
          const fields = {
            title: row.raw.title ?? '',
            summary: row.raw.summary ?? '',
            body: row.raw.body ?? '',
            script: row.raw.script ?? '',
          }
          const existing = poiId && lang ? (index.texts.get(`${poiId}|${lang}`) ?? null) : null
          const d = this.#diff(
            { fields, lang },
            { poiId, ambiguous: false },
            existing,
            index.importedTexts,
            false,
          )
          patch.diff = d.diff
          patch.resolution = d.diff === 'conflict' ? d.resolution : item.resolution
          for (const sib of allRows)
            if (sib.raw.dupGroup === row.raw.dupGroup && sib.id !== row.id) siblingSkip.add(sib.id)
        }
        // R08：决定变了，把握分跟着重算并写回 raw（rows() 优先读存量分）——
        // 选了新建 / 候选 / 跳过之后，未匹配行与已决冲突行要脱离红档，不再拦导入
        if (
          item.resolution !== undefined ||
          item.poiId ||
          item.lang ||
          item.title !== undefined ||
          item.typeName !== undefined
        ) {
          const effDiff = (patch.diff as string | undefined) ?? row.diff ?? 'unmatched'
          const effResolution = patch.resolution !== undefined ? patch.resolution : row.resolution
          const effPoiId =
            patch.matchPoiId !== undefined ? (patch.matchPoiId as string | null) : row.matchPoiId
          const baseRaw = (patch.raw as Record<string, string> | undefined) ?? row.raw
          const confidence = rowConfidence(
            {
              lang: (patch.lang as string | undefined) ?? row.lang,
              langConfidence:
                (patch.langConfidence as number | undefined) ?? row.langConfidence ?? 0,
              names: (baseRaw.names ?? '').split('\u001f').filter(Boolean),
              fields: {
                title: baseRaw.title ?? '',
                summary: baseRaw.summary ?? '',
                body: baseRaw.body ?? '',
                script: baseRaw.script ?? '',
              },
            },
            {
              poiId: effPoiId,
              method: (patch.matchMethod as Match['method'] | undefined) ?? row.matchMethod,
              score: row.matchScore ?? 0,
              ambiguous:
                effDiff === 'conflict' &&
                baseRaw.conflictReason === 'ambiguous_match' &&
                !item.poiId,
            },
            { diff: effDiff, resolution: effResolution },
          )
          patch.raw = {
            ...baseRaw,
            confidence: String(confidence),
            band: confidenceBand3(confidence),
          }
        }
        await tx.update(importRows).set(patch).where(eq(importRows.id, row.id))
      }
      // B04：已匹配重复选定一行后，同组其余行自动跳过（本轮显式给过决定的行不覆盖）
      for (const sibId of siblingSkip) {
        if (ids.includes(sibId)) continue
        const sib = allById.get(sibId)
        if (!sib || sib.resolution === 'skip') continue
        const confidence = rowConfidence(
          {
            lang: sib.lang,
            langConfidence: sib.langConfidence ?? 0,
            names: (sib.raw.names ?? '').split('\u001f').filter(Boolean),
            fields: {
              title: sib.raw.title ?? '',
              summary: sib.raw.summary ?? '',
              body: sib.raw.body ?? '',
              script: sib.raw.script ?? '',
            },
          },
          {
            poiId: sib.matchPoiId,
            method: sib.matchMethod,
            score: sib.matchScore ?? 0,
            ambiguous: false,
          },
          { diff: sib.diff ?? 'conflict', resolution: 'skip' },
        )
        await tx
          .update(importRows)
          .set({
            resolution: 'skip',
            raw: {
              ...sib.raw,
              confidence: String(confidence),
              band: confidenceBand3(confidence),
            },
          })
          .where(eq(importRows.id, sib.id))
      }
      await tx
        .update(importBatches)
        .set({ stats: await this.#stats(tx, batch.id) })
        .where(eq(importBatches.id, batch.id))
    })
    return this.get(actor, batch.id)
  }

  async apply(actor: ContentActor, input: { id: string; spaceId?: string | undefined }) {
    const batch = await this.#batch(actor, input.id)
    if (batch.status !== 'ready') throw contractError('IMPORT_NOT_READY', { status: batch.status })
    // 本批顺手新建的类型 id（撤销要用，R06）：在事务外收集，事务后写进批次 mapping
    const createdTypeIds: string[] = []
    const result = await withTenant(this.#db, actor.tenantId, async (tx) => {
      // 同一项目的导入串行应用
      await tx
        .select({ id: importBatches.id })
        .from(importBatches)
        .where(eq(importBatches.id, batch.id))
        .for('update')
      const rows = await tx
        .select()
        .from(importRows)
        .where(eq(importRows.batchId, batch.id))
        .orderBy(asc(importRows.rowNo))
      // R08 红必改：还有未处理的红行（歧义 / 未决冲突 / 缺名称 / 语种拿不准 / 文件内重复未决）不许入库
      const redRows = rows.filter((r) =>
        isUnresolvedRed({ raw: r.raw, diff: r.diff, resolution: r.resolution }),
      )
      if (redRows.length)
        throw contractError('IMPORT_HAS_UNRESOLVED_RED', { redRows: redRows.length })
      const out = {
        created: 0,
        updated: 0,
        unchanged: 0,
        skipped: 0,
        newPois: 0,
        staleAudio: 0,
        summariesDerived: 0,
        typesCreated: 0,
      }
      const extras = (batch.mapping ?? {}) as BatchExtras
      const placements = extras.placements ?? {}
      // 类型解析：类型列的值按名找项目类型，没有就顺手建（打字即建）；新建点位用
      const typeRows = await tx
        .select({ id: poiTypes.id, name: poiTypes.name, iconKey: poiTypes.iconKey })
        .from(poiTypes)
        .where(and(eq(poiTypes.projectId, batch.projectId), isNull(poiTypes.deletedAt)))
      const typeByName = new Map(typeRows.map((t) => [fold((t.name as { zh: string }).zh), t]))
      const resolveType = async (name: string) => {
        const hit = typeByName.get(fold(name))
        if (hit) return hit
        const [maxSort] = await tx
          .select({ m: sql<number>`coalesce(max(${poiTypes.sort}), 0)::int` })
          .from(poiTypes)
          .where(eq(poiTypes.projectId, batch.projectId))
        const [inserted] = await tx
          .insert(poiTypes)
          .values({
            tenantId: actor.tenantId,
            projectId: batch.projectId,
            name: { zh: name },
            iconKey: effectiveIconKey(null, name),
            sort: (maxSort?.m ?? 0) + 10,
          })
          .returning({ id: poiTypes.id, name: poiTypes.name, iconKey: poiTypes.iconKey })
        const row = inserted as { id: string; name: { zh: string }; iconKey: string | null }
        typeByName.set(fold(name), row)
        typeRows.push(row)
        out.typesCreated += 1
        createdTypeIds.push(row.id)
        // R32：导入顺手建的类型也要写审计（复用 poi_type.created，after.source 注明来自导入）
        await appendAudit(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: 'poi_type.created',
          targetType: 'poi_type',
          targetId: row.id,
          targetLabel: name,
          after: { name: { zh: name }, iconKey: row.iconKey, source: 'import', batchId: batch.id },
          ...(actor.traceId ? { traceId: actor.traceId } : {}),
        })
        return row
      }
      // 未匹配 + 选了新建：每个分组建一个待落位点位
      const creating = rows.filter((r) => r.resolution === 'create' && !r.matchPoiId)
      const newPoi = new Map<string, string>()
      // 点位名（C04 补洞兜底用）：本批新建的在建时记下，命中的既有点位在写行前预查
      const poiNameById = new Map<string, string>()
      if (creating.length) {
        let spaceId = input.spaceId
        if (spaceId) {
          const [s] = await tx
            .select({ id: spaces.id })
            .from(spaces)
            .where(
              and(
                eq(spaces.id, spaceId),
                eq(spaces.projectId, batch.projectId),
                isNull(spaces.deletedAt),
              ),
            )
          if (!s) throw contractError('SPACE_NOT_FOUND', { spaceId })
        } else {
          const [s] = await tx
            .select({ id: spaces.id })
            .from(spaces)
            .where(and(eq(spaces.projectId, batch.projectId), isNull(spaces.deletedAt)))
            .orderBy(asc(spaces.sort))
            .limit(1)
          if (!s) throw contractError('SPACE_NOT_FOUND', { spaceId: batch.projectId })
          spaceId = s.id
        }
        const groups = new Map<string, ImportRowRow[]>()
        for (const r of creating)
          groups.set(r.raw.group ?? r.id, [...(groups.get(r.raw.group ?? r.id) ?? []), r])
        for (const [group, members] of groups) {
          const zh = members.find((m) => m.lang === 'zh-Hans')?.raw.title
          const title = (
            zh ||
            members.map((m) => m.raw.title).find(Boolean) ||
            members[0]?.raw.key ||
            '未命名点位'
          )
            // 名称类字段统一全半角（NFKC），正文不动
            .normalize('NFKC')
            .trim()
          const code = members[0]?.raw.code || null
          const id = uuidv7()
          const [taken] = code
            ? await tx
                .select({ id: pois.id })
                .from(pois)
                .where(and(eq(pois.spaceId, spaceId), eq(pois.code, code), isNull(pois.deletedAt)))
            : []
          // 类型：有类型列按名定（没有顺手建、算已确认）；没有就按名称猜、标待确认
          const typeName = members.map((m) => m.raw.type).find(Boolean) ?? ''
          let typeId: string | null = null
          let typeUnconfirmed = false
          if (typeName) {
            typeId = (await resolveType(typeName.normalize('NFKC').trim())).id
          } else {
            const guess = guessPoiTypeByName(
              title,
              typeRows.map((t) => ({
                id: t.id,
                name: (t.name as { zh: string }).zh,
                iconKey: t.iconKey,
              })),
            )
            if (guess) {
              typeId = guess.typeId
              typeUnconfirmed = !guess.certain
            }
          }
          // 预览步在底图上定过位置的，按位置落位；没定的仍是待落位
          const pixel = placements[group]
          await tx.insert(pois).values({
            id,
            tenantId: actor.tenantId,
            projectId: batch.projectId,
            spaceId,
            name: { zh: title.slice(0, 2000) },
            x: pixel?.x ?? 0,
            y: pixel?.y ?? 0,
            placed: Boolean(pixel),
            typeId,
            typeUnconfirmed,
            code: taken ? null : code,
          })
          const aliasList = (members[0]?.raw.aliases ?? '').split('、').filter(Boolean)
          for (const alias of aliasList)
            await tx
              .insert(poiAliases)
              .values({
                tenantId: actor.tenantId,
                projectId: batch.projectId,
                poiId: id,
                alias,
                aliasNorm: fold(alias),
              })
              .onConflictDoNothing()
          newPoi.set(group, id)
          poiNameById.set(id, title)
          out.newPois += 1
        }
      }
      // C04 补洞预查：命中既有点位的点位名与既有文本标题。别名/模糊行抑制标题写入的
      // 前提是「有既有标题可保留」；点位压根没有该语种文本（如刚建的点位）时没有标题
      // 可留，新建文本会落成 title=''——写行时改用点位名补上（见循环内 title 计算）。
      const matchedIds = [
        ...new Set(rows.map((r) => r.matchPoiId).filter((v): v is string => v != null)),
      ]
      const existingTextTitle = new Map<string, string>()
      if (matchedIds.length) {
        const nameRows = await tx
          .select({ id: pois.id, name: pois.name })
          .from(pois)
          .where(and(inArray(pois.id, matchedIds), isNull(pois.deletedAt)))
        for (const p of nameRows) poiNameById.set(p.id, (p.name as { zh: string }).zh ?? '')
        const textTitleRows = await tx
          .select({ poiId: poiTexts.poiId, lang: poiTexts.lang, title: poiTexts.title })
          .from(poiTexts)
          .where(and(inArray(poiTexts.poiId, matchedIds), isNull(poiTexts.deletedAt)))
        for (const t of textTitleRows) existingTextTitle.set(`${t.poiId}|${t.lang}`, t.title)
      }
      const touched = new Set<string>()
      for (const r of rows) {
        const poiId =
          r.matchPoiId ??
          (r.resolution === 'create'
            ? newPoi.get(r.raw.group ?? r.id)
            : // B04 合并：并入主行分组新建的点位（主行没建点位时本行自然跳过）
              r.resolution === 'merge' && r.raw.mergedInto
              ? newPoi.get(r.raw.mergedInto)
              : undefined)
        const lowLang =
          r.langDecidedBy === 'auto' && (!r.lang || confidenceBand(r.langConfidence ?? 0) === 'low')
        const go =
          r.resolution === 'apply' ||
          r.resolution === 'overwrite' ||
          r.resolution === 'create' ||
          r.resolution === 'merge'
        if (r.diff === 'unchanged') {
          out.unchanged += 1
          continue
        }
        if (!go || !poiId || !r.lang || lowLang) {
          out.skipped += 1
          continue
        }
        // C04：别名/模糊命中的行只更新介绍类内容，不许把表里的行名写成既有点位的标题
        // （标题变了 pois.name 会跟着变，下轮同名导入随即变歧义）。显式改名（resolve 里
        // 管理员改过名称、raw.renamed='1'）与精确命中/新建照旧写 title。
        const keepExistingTitle =
          r.matchPoiId != null &&
          (r.matchMethod === 'alias' || r.matchMethod === 'fuzzy') &&
          r.raw.renamed !== '1'
        // C04 补洞：没有可保留的既有标题（该语种还没文本，或既有标题本就是空串——
        // 多半是本缺陷早前落下的空标题行）且行标题也定不下来时，用点位名作标题；
        // 点位名本身不动。已有非空标题的更新路径不受影响。
        let title = keepExistingTitle ? '' : (r.raw.title ?? '')
        if (!title && !existingTextTitle.get(`${poiId}|${r.lang}`))
          title = poiNameById.get(poiId) ?? ''
        const fields = nonEmpty({
          // 不写标题时给空串，nonEmpty 会剔除（writeText 合并时保留既有标题）
          title,
          summary: r.raw.summary ?? '',
          body: r.raw.body ?? '',
          script: r.raw.script ?? '',
        })
        const written = await writeText(tx, {
          tenantId: actor.tenantId,
          projectId: batch.projectId,
          poiId,
          lang: r.lang,
          fields,
          // 导入的是客户自己写的人工文本：直接已审、可发布；只有机器译稿要审
          status: 'approved',
          source: 'import',
          sourceRef: batch.id,
          detectedLang: r.lang,
          detectConfidence: r.langConfidence,
          importBatchId: batch.id,
          userId: actor.userId,
        })
        if (written.created) out.created += 1
        else if (written.changed) out.updated += 1
        else out.unchanged += 1
        // 同批多行写同一（点位，语种）时，后行要看得见先行刚建的文本标题（C04 补洞口径）
        if (written.created) existingTextTitle.set(`${poiId}|${r.lang}`, written.row.title)
        // 简介是写入时由正文自动摘的（raw 里没给、正文非空、且确实写动了）
        if (
          (written.created || written.changed) &&
          !(r.raw.summary ?? '').trim() &&
          (r.raw.body ?? '').trim()
        )
          out.summariesDerived += 1
        if (written.scriptChanged && !written.created) {
          const [a] = await tx
            .select({ id: audioAssets.id })
            .from(audioAssets)
            .where(and(eq(audioAssets.poiTextId, written.row.id), eq(audioAssets.isCurrent, true)))
            .limit(1)
          if (a) out.staleAudio += 1
        }
        await tx
          .update(importRows)
          .set({
            appliedPoiId: poiId,
            appliedTextId: written.row.id,
            ...(!r.matchPoiId && r.resolution === 'create' ? { matchMethod: 'new' as const } : {}),
          })
          .where(eq(importRows.id, r.id))
        touched.add(poiId)
      }
      await refreshPoiCache(tx, [...touched])
      await tx
        .update(importBatches)
        .set({ status: 'applied', appliedAt: new Date(), appliedBy: actor.userId })
        .where(eq(importBatches.id, batch.id))
      // 记住列映射（同样表头下次直接套用）
      const mapping = batch.mapping as { signature?: string; columns?: ImportColumn[] }
      if (mapping.signature)
        await tx
          .insert(importTemplates)
          .values({
            tenantId: actor.tenantId,
            projectId: batch.projectId,
            signature: mapping.signature,
            mapping: {
              columns: (mapping.columns ?? []).map((c) => ({
                sheet: c.sheet,
                index: c.index,
                field: c.field,
                lang: c.lang,
              })),
            },
          })
          .onConflictDoUpdate({
            target: [importTemplates.projectId, importTemplates.signature],
            set: {
              mapping: {
                columns: (mapping.columns ?? []).map((c) => ({
                  sheet: c.sheet,
                  index: c.index,
                  field: c.field,
                  lang: c.lang,
                })),
              },
              usedCount: sql`${importTemplates.usedCount} + 1`,
            },
          })
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'content.import_applied',
        targetType: 'project',
        targetId: batch.projectId,
        targetLabel: batch.fileName,
        after: { batchId: batch.id, ...out },
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      await appendToOutbox(tx, [
        buildEvent('content.import.applied', {
          tenantId: actor.tenantId,
          traceId: actor.traceId,
          payload: {
            batchId: batch.id,
            projectId: batch.projectId,
            created: out.created,
            updated: out.updated,
            newPois: out.newPois,
            undone: false,
            actorUserId: actor.userId,
          },
        }),
      ])
      return { out, touched: [...touched] }
    })
    // 压缩包媒体按文件名挂点位（图片/视频走媒体库同一条线；音频挂为讲解音频，见 #attachNarrationAudio）
    let mediaAttached = 0
    let mediaUnsupported = 0
    const attachedMedia: { poiId: string; mediaId: string }[] = []
    const attachedAudio: { poiId: string; audioId: string }[] = []
    const manifest = ((batch.mapping ?? {}) as BatchExtras).mediaFiles ?? []
    if (
      this.#media &&
      manifest.some((m) => m.kind === 'image' || m.kind === 'video' || m.kind === 'audio')
    ) {
      try {
        const bytes = await this.#readFile(actor, batch)
        const pkg = await openZipPackage(bytes)
        const byEntry = new Map(pkg.media.map((m) => [m.entryName, m]))
        const poiRows = result.touched.length
          ? await withTenant(this.#db, actor.tenantId, (tx) =>
              tx
                .select({ id: pois.id, name: pois.name })
                .from(pois)
                .where(inArray(pois.id, result.touched)),
            )
          : []
        const poiByName = new Map(poiRows.map((p) => [fold((p.name as { zh: string }).zh), p.id]))
        // 已有图片的点位：导入图只进图集，不抢已有封面
        const covered = new Set(
          result.touched.length
            ? await withTenant(this.#db, actor.tenantId, async (tx) => {
                const rows = await tx
                  .select({ poiId: poiMedia.poiId })
                  .from(poiMedia)
                  .innerJoin(mediaAssets, eq(poiMedia.mediaId, mediaAssets.id))
                  .where(
                    and(inArray(poiMedia.poiId, result.touched), eq(mediaAssets.kind, 'image')),
                  )
                return rows.map((r) => r.poiId)
              })
            : [],
        )
        for (const entry of manifest) {
          if (entry.kind !== 'image' && entry.kind !== 'video' && entry.kind !== 'audio') continue
          const poiId = poiByName.get(fold(entry.poiName))
          const zipEntry = byEntry.get(entry.entryName)
          if (!poiId || !zipEntry) continue
          if (entry.kind === 'audio' && isUnsupportedMedia(entry)) {
            // B11：格式不支持（wav / m4a 等）不挂，如实计数——清单阶段已标 unsupported，不静默丢弃
            mediaUnsupported += 1
            continue
          }
          const data = await pkg.bytesOf(entry.entryName)
          if (entry.kind === 'audio') {
            // R14：音频不进 poi_media（角色只有封面/图集/视频），挂成该点位默认语种文本的讲解音频
            const audioId = await this.#attachNarrationAudio(actor, batch.projectId, poiId, {
              fileName: entry.fileName,
              bytes: data,
            })
            if (audioId) {
              attachedAudio.push({ poiId, audioId })
              mediaAttached += 1
            }
            continue
          }
          const uploaded = await this.#media.upload(actor, {
            projectId: batch.projectId,
            file: new File([data as Uint8Array<ArrayBuffer>], entry.fileName),
            title: entry.poiName,
          })
          let role: 'cover' | 'gallery' | 'video' = 'video'
          if (entry.kind === 'image') {
            role = covered.has(poiId) ? 'gallery' : 'cover'
            covered.add(poiId)
          }
          await this.#media.attach(actor, { poiId, mediaId: uploaded.id, role })
          attachedMedia.push({ poiId, mediaId: uploaded.id })
          mediaAttached += 1
        }
      } catch {
        // 媒体挂接失败不回滚已入库的内容（批次结果里如实报 mediaAttached）
        mediaAttached = attachedMedia.length + attachedAudio.length
      }
    }
    if (attachedMedia.length || attachedAudio.length || createdTypeIds.length) {
      // 以库里最新 mapping 为底合并，避免盖掉落位等其他附加信息
      const fresh = await this.#batch(actor, batch.id)
      const mapping = {
        ...((fresh.mapping ?? {}) as Record<string, unknown>),
        ...(attachedMedia.length ? { attachedMedia } : {}),
        ...(attachedAudio.length ? { attachedAudio } : {}),
        ...(createdTypeIds.length ? { createdTypeIds } : {}),
      }
      await withTenant(this.#db, actor.tenantId, (tx) =>
        tx.update(importBatches).set({ mapping }).where(eq(importBatches.id, batch.id)),
      )
    }
    // 入库后自动生成讲解：缺音频的点位排队合成（未配置语音时钩子返回 0，不报错）
    let voiceQueued = 0
    if (this.onApplied && result.touched.length) {
      try {
        voiceQueued = await this.onApplied(actor, batch.projectId, result.touched)
      } catch {
        voiceQueued = 0
      }
    }
    // R15 入库后自动翻译：按项目启用语种、给本批点位补齐缺失语种译稿。
    // 只用已接入的免费 / 本地引擎（ContentService 的 MT 提供方）；没有引擎时不报错，
    // 在结果里写明原因（translationNote），译稿条数如实为 0。
    let translationsQueued = 0
    let translationNote: string | null = null
    if (result.touched.length) {
      try {
        const { enabled, defaultLang } = await this.#langs(actor, batch.projectId)
        const targets = enabled.filter((l) => l !== defaultLang)
        if (!targets.length) {
          translationNote = '项目只启用了一种语言，无需翻译'
        } else if (!this.#content.mtStatus().configured) {
          translationNote = `未接入免费或本地翻译引擎，${targets.join('、')} 译稿未自动生成（${this.#content.mtStatus().reason}）`
        } else {
          for (const target of targets) {
            const r = await this.#content.machineTranslate(
              actor,
              batch.projectId,
              target,
              result.touched,
            )
            translationsQueued += r.drafted
          }
          translationNote =
            translationsQueued > 0
              ? `已为 ${targets.join('、')} 生成 ${translationsQueued} 条机器译稿（待审）`
              : '各语种译稿已齐全或已审定，无需新译'
        }
      } catch (error) {
        translationsQueued = 0
        translationNote = `自动翻译未完成：${(error as Error).message.slice(0, 120)}`
      }
    }
    return {
      ...result.out,
      voiceQueued,
      mediaAttached,
      mediaUnsupported,
      translationsQueued,
      translationNote,
    }
  }

  /**
   * R14 压缩包音频 → 讲解音频：存文件后，在该点位默认语种（没有就第一条）文本上建一条
   * origin=human 的现成音频（ready + isCurrent，发布打包照常带上）。格式只收 mp3 / opus
   * （audio_assets 的格式约束）；wav / m4a 等在 apply 循环里先按 B11 计数未挂、不到这里，
   * 这里再兜底返回 null。
   */
  async #attachNarrationAudio(
    actor: ContentActor,
    projectId: string,
    poiId: string,
    file: { fileName: string; bytes: Uint8Array },
  ): Promise<string | null> {
    const ext = file.fileName.toLowerCase().split('.').pop() ?? ''
    const format = ext === 'mp3' ? 'mp3' : ext === 'opus' ? 'opus' : null
    if (!format) return null
    const { defaultLang } = await this.#langs(actor, projectId)
    const texts = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(poiTexts)
        .where(and(eq(poiTexts.poiId, poiId), isNull(poiTexts.deletedAt))),
    )
    const text = texts.find((t) => t.lang === defaultLang) ?? texts[0]
    if (!text) return null
    const stored = await storeAsset(
      this.#db,
      this.#storage,
      actor.tenantId,
      file.bytes,
      format === 'mp3' ? 'audio/mpeg' : 'audio/opus',
      `.${format}`,
      file.fileName,
    )
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      await tx
        .update(audioAssets)
        .set({ isCurrent: false })
        .where(
          and(
            eq(audioAssets.poiTextId, text.id),
            eq(audioAssets.format, format),
            eq(audioAssets.isCurrent, true),
          ),
        )
      await tx
        .insert(audioAssets)
        .values({
          tenantId: actor.tenantId,
          projectId,
          poiTextId: text.id,
          lang: text.lang,
          origin: 'human',
          provider: 'import-upload',
          voice: 'uploaded',
          voiceLocale: text.lang,
          lexiconHash: sha256(''),
          ssmlHash: text.scriptHash,
          synthHash: stored.sha256,
          format,
          assetId: stored.id,
          status: 'ready',
          isCurrent: true,
        })
        .onConflictDoUpdate({
          target: [
            audioAssets.tenantId,
            audioAssets.poiTextId,
            audioAssets.synthHash,
            audioAssets.format,
          ],
          set: { isCurrent: true, status: 'ready', assetId: stored.id, deletedAt: null },
        })
      const [row] = await tx
        .select({ id: audioAssets.id })
        .from(audioAssets)
        .where(
          and(
            eq(audioAssets.poiTextId, text.id),
            eq(audioAssets.synthHash, stored.sha256),
            eq(audioAssets.format, format),
            isNull(audioAssets.deletedAt),
          ),
        )
      return row?.id ?? null
    })
  }

  /** 预览步落位：按行给新建点位定底图坐标（存批次 mapping.placements，按分组键） */
  async place(
    actor: ContentActor,
    input: { id: string; items: { rowId: string; pixel: { x: number; y: number } | null }[] },
  ): Promise<ImportBatch> {
    const batch = await this.#batch(actor, input.id)
    if (batch.status !== 'ready') throw contractError('IMPORT_NOT_READY', { status: batch.status })
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const rows = await tx
        .select({ id: importRows.id, raw: importRows.raw })
        .from(importRows)
        .where(eq(importRows.batchId, batch.id))
      const groupOf = new Map(rows.map((r) => [r.id, r.raw.group ?? r.id]))
      const mapping = { ...((batch.mapping ?? {}) as Record<string, unknown>) }
      const placements = {
        ...((mapping.placements as Record<string, { x: number; y: number }>) ?? {}),
      }
      for (const item of input.items) {
        const group = groupOf.get(item.rowId)
        if (!group) continue
        if (item.pixel) placements[group] = item.pixel
        else delete placements[group]
      }
      mapping.placements = placements
      await tx.update(importBatches).set({ mapping }).where(eq(importBatches.id, batch.id))
    })
    return this.get(actor, input.id)
  }

  /** 标准模板（xlsx）：默认不含坐标，位置在预览步底图上定或导入后落位 */
  async template(actor: ContentActor, projectId: string) {
    await this.#content.project(actor, projectId)
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('点位介绍')
    ws.addRow(['编号', '名称', '英文名称', '别名', '类型', '简介', '介绍', '英文介绍', '讲解稿'])
    // R16：示例行不进数据表（原样上传模板会把示例当数据导入）——放第二张「说明」表，
    // 类型用预置类型名；解析侧也跳过以「示例：」开头的行，双保险
    const note = wb.addWorksheet('说明')
    note.addRow(['编号', '名称', '英文名称', '别名', '类型', '简介', '介绍', '英文介绍', '讲解稿'])
    note.addRow([
      '示例：A01',
      '示例：游客中心',
      'Visitor Center',
      '服务中心、大厅',
      '景点',
      '一句话简介（可空，空着自动从介绍里摘）',
      '完整介绍（一段话即可，讲解语音默认朗读它）',
      'English introduction',
      '可空：填了讲解就念它，没填念介绍',
    ])
    note.addRow(['这一页是示例，不会被导入；在「点位介绍」页按表头逐行填正式内容即可。'])
    const buf = await wb.xlsx.writeBuffer()
    return {
      fileName: '点位导入模板.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      base64: Buffer.from(buf as ArrayBuffer).toString('base64'),
    }
  }

  async undo(actor: ContentActor, id: string) {
    const batch = await this.#batch(actor, id)
    // R07：先校验能不能撤（状态 + 是不是最近一批），校验不过什么都不动——
    // 旧顺序先摘媒体再校验，被拒时媒体已经被摘掉、留下半截
    const canUndo = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const latest = await this.#latestApplied(tx, batch.projectId)
      return batch.status === 'applied' && latest === batch.id
    })
    if (!canUndo) throw contractError('IMPORT_UNDO_UNAVAILABLE')
    const extras = (batch.mapping ?? {}) as BatchExtras
    // 本批挂上的压缩包媒体摘掉（媒体本体留在素材库，摘的只是点位挂接）
    const attached = extras.attachedMedia ?? []
    if (this.#media) {
      for (const a of attached) {
        try {
          await this.#media.detach(actor, { poiId: a.poiId, mediaId: a.mediaId })
        } catch {
          // 点位或媒体已不在了，跳过
        }
      }
    }
    // 本批挂上的讲解音频一并撤（软删音频行，R06/R14）
    const attachedAudio = extras.attachedAudio ?? []
    if (attachedAudio.length) {
      await withTenant(this.#db, actor.tenantId, (tx) =>
        tx
          .update(audioAssets)
          .set({ deletedAt: new Date(), isCurrent: false })
          .where(
            inArray(
              audioAssets.id,
              attachedAudio.map((a) => a.audioId),
            ),
          ),
      )
    }
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const latest = await this.#latestApplied(tx, batch.projectId)
      if (batch.status !== 'applied' || latest !== batch.id)
        throw contractError('IMPORT_UNDO_UNAVAILABLE')
      const revisions = await tx
        .select({ rev: poiTextRevisions, text: poiTexts })
        .from(poiTextRevisions)
        .innerJoin(poiTexts, eq(poiTexts.id, poiTextRevisions.poiTextId))
        .where(eq(poiTextRevisions.importBatchId, batch.id))
      const out = {
        restored: 0,
        removed: 0,
        removedPois: 0,
        removedTypes: 0,
        kept: [] as { poiId: string; lang: string; title: string }[],
      }
      const touched = new Set<string>()
      const removedTextIds: string[] = []
      for (const { rev, text } of revisions) {
        if (text.deletedAt) continue
        if (text.contentHash !== rev.snapshot.afterHash) {
          out.kept.push({ poiId: text.poiId, lang: text.lang, title: text.title })
          continue
        }
        if (rev.snapshot.created) {
          await tx
            .update(poiTexts)
            .set({ deletedAt: new Date(), version: text.version + 1 })
            .where(eq(poiTexts.id, text.id))
          out.removed += 1
          removedTextIds.push(text.id)
        } else {
          await writeText(tx, {
            tenantId: actor.tenantId,
            projectId: text.projectId,
            poiId: text.poiId,
            lang: text.lang,
            fields: {
              title: rev.snapshot.title,
              summary: rev.snapshot.summary,
              body: rev.snapshot.body,
              script: rev.snapshot.script,
            },
            status: rev.snapshot.status as PoiTextRow['status'],
            source: rev.snapshot.source as PoiTextRow['source'],
            userId: actor.userId,
            existing: text,
          })
          out.restored += 1
        }
        touched.add(text.poiId)
      }
      // R06：被删文本上由本批自动排队生成的讲解音频一并撤（软删音频行）；
      // 被还原文本的音频由既有的过期哈希机制标 stale，不在这里删
      if (removedTextIds.length) {
        await tx
          .update(audioAssets)
          .set({ deletedAt: new Date(), isCurrent: false })
          .where(and(inArray(audioAssets.poiTextId, removedTextIds), isNull(audioAssets.deletedAt)))
      }
      // R06：这次导入新建的点位（不论落没落位）：内容都撤掉了就一并软删除；
      // 计数按实际删掉的行数算，不再无条件 +1
      const created = await tx
        .selectDistinct({ poiId: importRows.appliedPoiId })
        .from(importRows)
        .where(and(eq(importRows.batchId, batch.id), eq(importRows.matchMethod, 'new')))
      for (const { poiId } of created) {
        if (!poiId) continue
        const [left] = await tx
          .select({ id: poiTexts.id })
          .from(poiTexts)
          .where(and(eq(poiTexts.poiId, poiId), isNull(poiTexts.deletedAt)))
          .limit(1)
        if (!left) {
          const deleted = await tx
            .update(pois)
            .set({ deletedAt: new Date() })
            .where(and(eq(pois.id, poiId), isNull(pois.deletedAt)))
            .returning({ id: pois.id })
          if (deleted.length) {
            // C08：点位删了别名不能留孤儿（文本已由上面的修订回滚处理）
            await tx
              .update(poiAliases)
              .set({ deletedAt: new Date() })
              .where(and(eq(poiAliases.poiId, poiId), isNull(poiAliases.deletedAt)))
            out.removedPois += 1
            touched.delete(poiId)
          }
        }
      }
      // R06：本批顺手新建的类型，已经没有点位在用了就一并软删除（有引用留着）
      for (const typeId of extras.createdTypeIds ?? []) {
        const [used] = await tx
          .select({ id: pois.id })
          .from(pois)
          .where(and(eq(pois.typeId, typeId), isNull(pois.deletedAt)))
          .limit(1)
        if (used) continue
        const deleted = await tx
          .update(poiTypes)
          .set({ deletedAt: new Date() })
          .where(and(eq(poiTypes.id, typeId), isNull(poiTypes.deletedAt)))
          .returning({ id: poiTypes.id })
        if (deleted.length) out.removedTypes += 1
      }
      await refreshPoiCache(tx, [...touched])
      await tx
        .update(importBatches)
        .set({ status: 'undone', undoneAt: new Date() })
        .where(eq(importBatches.id, batch.id))
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'content.import_undone',
        targetType: 'project',
        targetId: batch.projectId,
        targetLabel: batch.fileName,
        after: {
          batchId: batch.id,
          restored: out.restored,
          removed: out.removed,
          removedPois: out.removedPois,
          removedTypes: out.removedTypes,
          kept: out.kept.length,
        },
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      await appendToOutbox(tx, [
        buildEvent('content.import.applied', {
          tenantId: actor.tenantId,
          traceId: actor.traceId,
          payload: {
            batchId: batch.id,
            projectId: batch.projectId,
            created: 0,
            updated: out.restored,
            newPois: 0,
            undone: true,
            actorUserId: actor.userId,
          },
        }),
      ])
      return out
    })
  }
}

/** 导入只覆盖表里有值的字段（空单元格不清空已有内容） */
function nonEmpty(fields: { title: string; summary: string; body: string; script: string }) {
  const out: Partial<typeof fields> = {}
  for (const [k, v] of Object.entries(fields) as [keyof typeof fields, string][]) if (v) out[k] = v
  return out
}
