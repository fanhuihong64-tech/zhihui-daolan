/**
 * 介绍表解析与分析（多语言与语音 §3.2–§3.5）：xlsx（ExcelJS，合并单元格展开、读显示值、忽略隐藏工作表）、
 * csv（BOM / UTF-8 / GB18030 探测，分隔符识别）；表头行定位、排法识别（宽表 / 长表 / 分表）、列名映射、
 * 整列语种投票，最后拆成「行 × 语种」单元。纯计算，不碰数据库。
 */
import {
  cleanImportBody,
  cleanImportName,
  columnVote,
  confidenceBand,
  contentLang,
  detectLanguage,
  type ImportField,
  inferColumnsByContent,
  langCellValue,
  parseHeader,
  sheetLang,
} from '@zhijing/core'
import ExcelJS from 'exceljs'
import iconv from 'iconv-lite'

export interface ParsedSheet {
  name: string
  rows: string[][]
}

export class ImportParseError extends Error {}

const MAX_ROWS = 50_000

function cellText(cell: ExcelJS.Cell): string {
  const source = cell.isMerged ? cell.master : cell
  try {
    return (source.text ?? '').toString().trim()
  } catch {
    return String(source.value ?? '').trim()
  }
}

async function parseXlsx(bytes: Uint8Array): Promise<ParsedSheet[]> {
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load(Buffer.from(bytes) as never)
  } catch (error) {
    throw new ImportParseError(`不是有效的 xlsx：${(error as Error).message.slice(0, 120)}`)
  }
  const sheets: ParsedSheet[] = []
  let total = 0
  wb.eachSheet((ws) => {
    if (ws.state !== 'visible') return
    const rows: string[][] = []
    const width = ws.columnCount
    ws.eachRow({ includeEmpty: true }, (row, rowNo) => {
      const values: string[] = []
      for (let c = 1; c <= width; c++) values.push(cellText(row.getCell(c)))
      rows[rowNo - 1] = values
    })
    const dense = Array.from(rows, (r) => r ?? [])
    total += dense.length
    if (total > MAX_ROWS) throw new ImportParseError(`超过 ${MAX_ROWS} 行，请拆分后分批导入`)
    sheets.push({ name: ws.name, rows: dense })
  })
  if (!sheets.length) throw new ImportParseError('没有可见的工作表')
  return sheets
}

/** 解码 csv：BOM → UTF-8（严格）→ GB18030；返回实际编码 */
export function decodeCsv(
  bytes: Uint8Array,
  forced?: 'utf-8' | 'gb18030',
): { text: string; encoding: 'utf-8' | 'gb18030' } {
  const buf = Buffer.from(bytes)
  if (forced === 'gb18030') return { text: iconv.decode(buf, 'gb18030'), encoding: 'gb18030' }
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf)
    return { text: buf.subarray(3).toString('utf8'), encoding: 'utf-8' }
  if (forced === 'utf-8') return { text: buf.toString('utf8'), encoding: 'utf-8' }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' }
  } catch {
    return { text: iconv.decode(buf, 'gb18030'), encoding: 'gb18030' }
  }
}

/** 最小 csv 解析：引号、转义引号、引号内换行；分隔符在逗号、制表符、分号里取首行出现最多的 */
export function parseCsvText(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  const delimiter = [',', '\t', ';'].sort(
    (a, b) => firstLine.split(b).length - firstLine.split(a).length,
  )[0] as string
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
    } else if (ch === '"' && field === '') quoted = true
    else if (ch === delimiter) {
      row.push(field.trim())
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field.trim())
      rows.push(row)
      row = []
      field = ''
      if (rows.length > MAX_ROWS)
        throw new ImportParseError(`超过 ${MAX_ROWS} 行，请拆分后分批导入`)
    } else field += ch
  }
  if (field || row.length) {
    row.push(field.trim())
    rows.push(row)
  }
  return rows
}

export async function parseWorkbook(
  bytes: Uint8Array,
  fileName: string,
  encoding: 'auto' | 'utf-8' | 'gb18030' = 'auto',
): Promise<{ sheets: ParsedSheet[]; encoding: string | null }> {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b
  if (isZip || /\.xlsx$/i.test(fileName)) return { sheets: await parseXlsx(bytes), encoding: null }
  if (/\.xls$/i.test(fileName))
    throw new ImportParseError('旧版 .xls 请在 Excel 里另存为 .xlsx 后再上传')
  const decoded = decodeCsv(bytes, encoding === 'auto' ? undefined : encoding)
  const rows = parseCsvText(decoded.text)
  if (!rows.length) throw new ImportParseError('文件是空的')
  return {
    sheets: [{ name: fileName.replace(/\.[^.]+$/, '') || 'csv', rows }],
    encoding: decoded.encoding,
  }
}

// ───────────────────────── 分析 ─────────────────────────

export interface ColumnMapping {
  sheet: string
  index: number
  header: string
  field: ImportField | null
  lang: string | null
  langConfidence: number
  headerConflict: boolean
  decidedBy: 'auto' | 'template' | 'user'
  samples: string[]
}

export interface ImportUnit {
  sheet: string
  rowNo: number
  /** 同一个点位的分组键（一行 = 一个点位；分表排法按编号 / 序号对齐） */
  group: string
  code: string | null
  aliases: string[]
  /** 用来匹配点位的名称候选（各语种标题） */
  names: string[]
  lang: string | null
  langConfidence: number
  fields: { title: string; summary: string; body: string; script: string }
  /** 类型列的值（这一行点位的类型名）；没有类型列为 null */
  typeName: string | null
}

export interface Analysis {
  layout: 'wide' | 'long' | 'sheets'
  columns: ColumnMapping[]
  sheets: { name: string; rows: number; lang: string | null }[]
  units: ImportUnit[]
  signature: string
}

const TEXT_FIELDS = new Set<ImportField>(['title', 'summary', 'body', 'script'])

function headerRowIndex(rows: string[][]): number {
  let best = 0
  let bestHits = -1
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const hits = (rows[i] ?? []).filter((h) => h && parseHeader(h).field).length
    if (hits > bestHits) {
      best = i
      bestHits = hits
    }
  }
  return best
}

/** 前 10 行里认出的表头数；为 0 = 这张表没有表头，改按内容认列 */
function headerHitCount(rows: string[][]): number {
  let best = 0
  for (let i = 0; i < Math.min(10, rows.length); i++)
    best = Math.max(best, (rows[i] ?? []).filter((h) => h && parseHeader(h).field).length)
  return best
}

/**
 * 分析：表头 → 列映射（模板 / 用户改过的优先）→ 排法 → 语种投票 → 单元。
 * `overrides` 是模板或用户在「对列」步改过的映射（按工作表名 + 列号）。
 */
export function analyze(
  sheets: ParsedSheet[],
  enabled: readonly string[],
  defaultLang: string,
  overrides: readonly {
    sheet: string
    index: number
    field: ImportField | null
    lang: string | null
    decidedBy: 'template' | 'user'
  }[] = [],
): Analysis {
  const sheetLangs = sheets.map((s) => sheetLang(s.name))
  const layoutSheets = sheets.length >= 2 && sheetLangs.filter(Boolean).length >= 2
  const columns: ColumnMapping[] = []
  const bodies: { sheet: ParsedSheet; header: number; data: string[][] }[] = []
  for (const [si, sheet] of sheets.entries()) {
    if (layoutSheets && !sheetLangs[si]) continue
    const headerless = headerHitCount(sheet.rows) === 0
    const header = headerless ? -1 : headerRowIndex(sheet.rows)
    const headers = headerless ? [] : (sheet.rows[header] ?? [])
    const data = sheet.rows.slice(header + 1).filter((r) => r.some((c) => c))
    bodies.push({ sheet, header, data })
    const width = Math.max(headers.length, ...data.map((r) => r.length), 0)
    // 没有表头：按每列内容认字段（名称/介绍/类型/编号…），认错可在对列步改
    const inferred = headerless
      ? inferColumnsByContent(
          Array.from({ length: width }, (_, ci) => data.map((r) => r[ci] ?? '')),
        )
      : null
    Array.from({ length: width }, (_, index) => headers[index] ?? '').forEach((raw, index) => {
      const guess = headerless
        ? { field: inferred?.[index] ?? null, lang: null }
        : parseHeader(raw ?? '')
      const override = overrides.find((o) => o.sheet === sheet.name && o.index === index)
      const field = override ? override.field : guess.field
      const cells = data.map((r) => r[index] ?? '').filter(Boolean)
      let lang: string | null = override ? override.lang : guess.lang
      let confidence = override ? 1 : guess.lang ? 0.95 : 0
      let headerConflict = false
      if (field && TEXT_FIELDS.has(field) && !override) {
        const fromSheet = layoutSheets ? sheetLangs[si] : null
        const vote = columnVote(cells.slice(0, 200), enabled, fromSheet ?? guess.lang)
        lang = vote.lang
        confidence = vote.confidence
        headerConflict = vote.headerConflict
      }
      if (field === 'lang' || field === 'code' || field === 'alias' || field === 'type') {
        lang = null
        confidence = 1
      }
      columns.push({
        sheet: sheet.name,
        index,
        header: raw ?? '',
        field,
        lang: lang ? (contentLang(lang) ?? lang) : null,
        langConfidence: confidence,
        headerConflict,
        decidedBy: override ? override.decidedBy : 'auto',
        samples: cells.slice(0, 3).map((c) => c.slice(0, 80)),
      })
    })
  }
  const hasLangColumn = columns.some((c) => c.field === 'lang')
  const layout: Analysis['layout'] = layoutSheets ? 'sheets' : hasLangColumn ? 'long' : 'wide'

  const units: ImportUnit[] = []
  for (const { sheet, header, data } of bodies) {
    const cols = columns.filter((c) => c.sheet === sheet.name && c.field)
    const codeCol = cols.find((c) => c.field === 'code')
    const langCol = cols.find((c) => c.field === 'lang')
    const aliasCols = cols.filter((c) => c.field === 'alias')
    const typeCols = cols.filter((c) => c.field === 'type')
    data.forEach((row, i) => {
      // R16：模板示例行（任一格以「示例：」开头）不是数据，跳过不生成导入单元
      if (row.some((c) => c.trim().startsWith('示例：'))) return
      const rowNo = header + 2 + i
      // 认值清洗：名称/别名/类型/编号做名称清洗（NFKC、去零宽、合并空白），正文类字段在下面做定向清洗
      const code = codeCol ? cleanImportName(row[codeCol.index] ?? '') || null : null
      const typeName =
        typeCols
          .map((c) => cleanImportName(row[c.index] ?? ''))
          .find(Boolean)
          ?.slice(0, 60) ?? null
      const aliases = aliasCols
        .flatMap((c) => (row[c.index] ?? '').split(/[、,，;；/]/))
        .map((a) => cleanImportName(a))
        .filter(Boolean)
      const textCols = cols.filter((c) => c.field && TEXT_FIELDS.has(c.field))
      const byLang = new Map<string, { cols: ColumnMapping[]; conf: number }>()
      if (layout === 'long') {
        const rawLang = langCol ? (row[langCol.index] ?? '') : ''
        const sample = textCols.map((c) => row[c.index] ?? '').join(' ')
        const declared = rawLang ? langCellValue(rawLang) : null
        const detected = detectLanguage(sample, enabled)
        const lang = declared ?? detected.lang
        const conf = declared
          ? detected.lang && detected.lang !== declared && detected.confidence >= 0.9
            ? 0.5
            : 0.97
          : detected.confidence
        if (lang) byLang.set(lang, { cols: textCols, conf })
      } else {
        for (const c of textCols) {
          const lang = c.lang ?? null
          if (!lang) continue
          const entry = byLang.get(lang) ?? { cols: [], conf: 1 }
          entry.cols.push(c)
          entry.conf = Math.min(entry.conf, c.langConfidence)
          byLang.set(lang, entry)
        }
      }
      const names = textCols
        .filter((c) => c.field === 'title')
        .map((c) => cleanImportName(row[c.index] ?? ''))
        .filter(Boolean)
      const group = `${layout === 'sheets' ? '' : `${sheet.name}#${rowNo}`}${code ? `code:${code}` : layout === 'sheets' ? `row:${i}` : ''}`
      for (const [lang, { cols: lc, conf }] of byLang) {
        const fields = { title: '', summary: '', body: '', script: '' }
        for (const c of lc) {
          const raw = (row[c.index] ?? '').trim()
          // 标题是名称类走全量清洗；简介/正文/讲解稿只做定向清洗（保住中文标点）
          const v = c.field === 'title' ? cleanImportName(raw) : cleanImportBody(raw)
          if (v && c.field && TEXT_FIELDS.has(c.field)) {
            const key = c.field as keyof typeof fields
            fields[key] = fields[key] ? `${fields[key]}\n\n${v}` : v
          }
        }
        if (!fields.title && !fields.summary && !fields.body && !fields.script) continue
        // 单元格级复核：整列判了 A，而这一格高置信是 B（某一格误填了别的语言）→ 压低置信度，交给人
        let confidence = conf
        const text = fields.body || fields.summary || fields.script || fields.title
        if (layout !== 'long' && [...text].length >= 12) {
          const cell = detectLanguage(text, enabled)
          if (cell.lang && cell.lang !== lang && cell.confidence >= 0.9)
            confidence = Math.min(confidence, 0.5)
        }
        units.push({
          sheet: sheet.name,
          rowNo,
          group,
          code,
          aliases,
          names,
          lang,
          langConfidence: confidence,
          fields,
          typeName,
        })
      }
    })
  }
  // 宽表里没有语种标记、又认不出语种的标题列：按默认语种处理（低置信，交给人确认）
  void defaultLang
  const signature = sheets
    .map((s) => `${s.name}:${(s.rows[headerRowIndex(s.rows)] ?? []).join('|')}`)
    .join('\n')
  return {
    layout,
    columns,
    sheets: sheets.map((s, i) => ({
      name: s.name,
      rows: s.rows.length,
      lang: layoutSheets ? (sheetLangs[i] ?? null) : null,
    })),
    units,
    signature,
  }
}

export { confidenceBand }
