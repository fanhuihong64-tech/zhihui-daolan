/**
 * 点位清单读表：xlsx / csv 都在浏览器里读，不上传、不落库。
 *
 * - xlsx 是 zip + XML：复用同目录 zip.ts 的读取（浏览器自带 DecompressionStream），
 *   这里只写够用的 worksheet / sharedStrings / workbook 解析，不引第三方表格库；
 * - csv 先按 UTF-8 读，读不通再按 GBK（Windows 中文版 WPS 常见），分隔符自动认 , \t ;；
 * - 认列靠表头同义词（见 HEADER_SYNONYMS），返回字段 → 列号，后面 import-model 再校验。
 */

export type SheetField =
  | 'name'
  | 'enName'
  | 'type'
  | 'lng'
  | 'lat'
  | 'x'
  | 'y'
  | 'floor'
  | 'alias'
  | 'code'
  | 'intro'

export type ColumnMap = Partial<Record<SheetField, number>>

export interface SheetTable {
  /** 文件里的工作表名；csv 用文件名 */
  sheetName: string
  /** 表头所在行（0 起，相对 rows） */
  headerRow: number
  header: string[]
  /** 表头以下的数据行；每行长度对齐到表头 */
  rows: string[][]
}

/** 表头同义词：归一化后精确匹配；加列只改这张表，不动解析逻辑 */
const HEADER_SYNONYMS: Record<SheetField, readonly string[]> = {
  name: [
    '名称',
    '点位',
    '点位名称',
    '名字',
    '地点',
    '地点名称',
    '景点',
    '景点名称',
    '中文名',
    '中文名称',
    '点位名',
    'name',
    'poi',
    'poiname',
    'title',
    'spot',
  ],
  enName: [
    '英文名',
    '英文名称',
    '英文',
    '英文名字',
    'english',
    'englishname',
    'nameen',
    'enname',
    'en',
    'nameen',
  ],
  type: ['类型', '分类', '类别', '点位类型', '类别名称', 'type', 'category', 'kind', 'class'],
  lng: ['经度', '东经', 'longitude', 'lng', 'lon', 'long'],
  lat: ['纬度', '北纬', 'latitude', 'lat'],
  x: ['x', 'x坐标', '横坐标', '像素x', '底图x', '图上x', 'pixelx', 'px'],
  y: ['y', 'y坐标', '纵坐标', '像素y', '底图y', '图上y', 'pixely', 'py'],
  floor: ['楼层', '层', '楼层号', '所在楼层', 'floor', 'level', 'storey'],
  alias: ['别名', '俗称', '又名', '曾用名', '其他名称', 'alias', 'aliases'],
  code: ['编号', '编码', '代码', '点位编号', 'code'],
  intro: ['简介', '介绍', '描述', '说明', 'intro', 'introduction', 'description', 'desc'],
}

const SYNONYM_INDEX = new Map<string, SheetField>()
for (const [field, words] of Object.entries(HEADER_SYNONYMS) as [SheetField, readonly string[]][]) {
  for (const word of words) {
    const key = normalizeHeader(word)
    if (!SYNONYM_INDEX.has(key)) SYNONYM_INDEX.set(key, field)
  }
}

/** 表头归一化：小写、去空白、去末尾括号里的单位、去必填星号 */
export function normalizeHeader(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/[\s\u00A0]+/g, '')
    .replace(/[*＊:：]/g, '')
    .replace(/[（(][^（()）]*[)）]$/g, '')
    .toLowerCase()
}

/** 一行表头 → 字段到列号；同一字段出现多次时取最左一列 */
export function mapHeaders(header: readonly string[]): ColumnMap {
  const map: ColumnMap = {}
  header.forEach((cell, index) => {
    const field = SYNONYM_INDEX.get(normalizeHeader(cell))
    if (field && map[field] === undefined) map[field] = index
  })
  return map
}

function isBlankRow(row: readonly string[]): boolean {
  return row.every((cell) => cell.trim() === '')
}

/** 在前 10 个非空行里找表头：认出的字段最多的一行；没有认出的就退回第一行 */
function findHeader(rows: readonly string[][]): number {
  let best = -1
  let bestScore = 0
  for (let i = 0; i < Math.min(rows.length, 10); i += 1) {
    const row = rows[i]
    if (!row || isBlankRow(row)) continue
    const score = Object.keys(mapHeaders(row)).length
    if (score > bestScore) {
      best = i
      bestScore = score
    }
  }
  if (best >= 0) return best
  for (let i = 0; i < rows.length; i += 1) if (!isBlankRow(rows[i] ?? [])) return i
  return 0
}

function toTable(sheetName: string, raw: readonly string[][]): SheetTable {
  const headerRow = findHeader(raw)
  const width = Math.max(0, ...raw.map((row) => row.length))
  const header = Array.from({ length: width }, (_, i) => (raw[headerRow]?.[i] ?? '').trim())
  const rows = raw
    .slice(headerRow + 1)
    .filter((row) => !isBlankRow(row))
    .map((row) => Array.from({ length: width }, (_, i) => (row[i] ?? '').trim()))
  return { sheetName, headerRow, header, rows }
}

/* ── csv ─────────────────────────────────────────────────────── */

function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    try {
      return new TextDecoder('gbk').decode(bytes)
    } catch {
      return new TextDecoder('utf-8').decode(bytes)
    }
  }
}

/** 分隔符：首行引号外出现最多的那个（WPS 有时用制表符或分号） */
function sniffDelimiter(text: string): string {
  const line = text.slice(0, text.search(/\r?\n/) >= 0 ? text.search(/\r?\n/) : text.length)
  const counts = [',', '\t', ';'].map((delimiter) => {
    let count = 0
    let quoted = false
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]
      if (ch === '"') quoted = !quoted
      else if (!quoted && ch === delimiter) count += 1
    }
    return { delimiter, count }
  })
  counts.sort((a, b) => b.count - a.count)
  return counts[0]?.delimiter ?? ','
}

/** RFC 4180 风格的切行：引号内的换行与逗号不切，"" 表示一个引号 */
export function parseCsv(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, '').replace(/^sep=(.)\r?\n/i, '')
  const delimiter = sniffDelimiter(body)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i] as string
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          cell += '"'
          i += 1
        } else quoted = false
      } else cell += ch
      continue
    }
    if (ch === '"') {
      quoted = true
      continue
    }
    if (ch === delimiter) {
      row.push(cell)
      cell = ''
      continue
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && body[i + 1] === '\n') i += 1
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      continue
    }
    cell += ch
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

/* ── xlsx ────────────────────────────────────────────────────── */

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

export function decodeXmlText(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => ENTITIES[name] ?? '')
    .replace(/_x([0-9a-fA-F]{4})_/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
}

function attrsOf(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const name = match[1] as string
    attrs[name] = decodeXmlText(match[2] ?? match[3] ?? '')
  }
  return attrs
}

/** <si> / <is> 里的全部 <t> 拼起来（富文本会拆成多个 run） */
function textRuns(xml: string): string {
  let out = ''
  for (const match of xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g))
    out += decodeXmlText(match[1] ?? '')
  return out
}

function columnIndex(ref: string): number {
  const letters = /^([A-Za-z]+)/.exec(ref)?.[1]
  if (!letters) return -1
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return []
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) => textRuns(match[1] ?? ''))
}

export function parseWorksheet(xml: string, shared: readonly string[]): string[][] {
  const data = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] ?? ''
  const rows: string[][] = []
  for (const rowMatch of data.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowAttrs = attrsOf(rowMatch[1] ?? '')
    const rowIndex = rowAttrs.r ? Number(rowAttrs.r) - 1 : rows.length
    const cells: string[] = []
    let nextColumn = 0
    for (const cellMatch of (rowMatch[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const cellAttrs = attrsOf(cellMatch[1] ?? '')
      const column = cellAttrs.r ? columnIndex(cellAttrs.r) : nextColumn
      nextColumn = column + 1
      const body = cellMatch[2] ?? ''
      let value = ''
      if (cellAttrs.t === 's')
        value = shared[Number(/<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1])] ?? ''
      else if (cellAttrs.t === 'inlineStr') value = textRuns(body)
      else if (cellAttrs.t === 'b')
        value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1] === '1' ? '是' : '否'
      else {
        const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1]
        value = raw === undefined ? '' : decodeXmlText(raw)
      }
      if (column >= 0) cells[column] = value
    }
    rows[rowIndex] = cells
  }
  return rows
}

function resolveSheetPaths(files: Map<string, Uint8Array>) {
  const workbook = files.get('xl/workbook.xml')
  const rels = files.get('xl/_rels/workbook.xml.rels')
  const names = workbook
    ? [...workbookText(workbook).matchAll(/<sheet\b[^>]*>/g)].map((m) => attrsOf(m[0]).name ?? '')
    : []
  const targets = new Map<string, string>()
  if (rels) {
    for (const match of workbookText(rels).matchAll(/<Relationship\b[^>]*>/g)) {
      const attrs = attrsOf(match[0])
      if (attrs.Id && attrs.Target) targets.set(attrs.Id, attrs.Target)
    }
  }
  const entries: { name: string; path: string }[] = []
  if (workbook) {
    let i = 0
    for (const match of workbookText(workbook).matchAll(/<sheet\b[^>]*>/g)) {
      const attrs = attrsOf(match[0])
      const rid = attrs['r:id'] ?? attrs.id
      const target = rid ? targets.get(rid) : undefined
      const path = target
        ? target.startsWith('/')
          ? target.slice(1)
          : `xl/${target.replace(/^\.\//, '')}`
        : undefined
      entries.push({ name: attrs.name || `工作表${i + 1}`, path: path ?? '' })
      i += 1
    }
  }
  if (!entries.length) {
    const fallback = [...files.keys()]
      .filter((path) => /^xl\/worksheets\/sheet\d+\.xml$/.test(path))
      .sort()
    for (const path of fallback)
      entries.push({ name: path.split('/').pop()?.replace('.xml', '') ?? '', path })
  }
  return entries.filter((entry) => entry.path && files.has(entry.path))
}

function workbookText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes)
}

export interface Workbook {
  sheets: SheetTable[]
  /** 读表时跳过的空工作表数（只有表头也算空） */
  emptySheets: number
}

function tableFromSheet(name: string, rows: string[][]): SheetTable | null {
  const table = toTable(name, rows)
  if (!table.header.some((cell) => cell.trim())) return null
  return table
}

export async function readXlsx(name: string, bytes: Uint8Array): Promise<Workbook> {
  const { readZip } = await import('./zip.ts')
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer
  const entries = await readZip(buffer)
  const files = new Map(entries.map((entry) => [entry.name, entry.bytes]))
  const sharedFile = files.get('xl/sharedStrings.xml')
  const shared = parseSharedStrings(sharedFile ? workbookText(sharedFile) : undefined)
  const sheetPaths = resolveSheetPaths(files)
  if (!sheetPaths.length && !files.has('xl/workbook.xml')) {
    // 极少见的裸 sheet（没有 workbook）：也尽量读
    const only = [...files.keys()].find((path) => /^xl\/worksheets\/.*\.xml$/.test(path))
    if (only) sheetPaths.push({ name, path: only })
  }
  if (!sheetPaths.length) throw new Error('这个表格里没有工作表')
  const sheets: SheetTable[] = []
  let emptySheets = 0
  for (const entry of sheetPaths) {
    const xml = workbookText(files.get(entry.path) as Uint8Array)
    const table = tableFromSheet(entry.name, parseWorksheet(xml, shared))
    if (table && table.rows.length) sheets.push(table)
    else emptySheets += 1
  }
  return { sheets, emptySheets }
}

export function readCsv(name: string, bytes: Uint8Array): Workbook {
  const text = decodeText(bytes)
  const rows = parseCsv(text)
  const table = tableFromSheet(name, rows)
  return { sheets: table ? [table] : [], emptySheets: table ? 0 : 1 }
}

/** 扩展名判断：只看文件名，MIME 在 Windows / WPS 上不可靠 */
export function sheetKindOf(name: string): 'xlsx' | 'csv' | null {
  const lower = name.toLowerCase()
  if (lower.endsWith('.xlsx')) return 'xlsx'
  if (lower.endsWith('.csv')) return 'csv'
  return null
}

export async function readSheetBytes(name: string, bytes: Uint8Array): Promise<Workbook> {
  const kind = sheetKindOf(name)
  if (kind === 'xlsx') return readXlsx(name, bytes)
  if (kind === 'csv') return readCsv(name, bytes)
  throw new Error('只认 .xlsx 和 .csv')
}

export async function readSheetFile(file: File): Promise<Workbook> {
  if (file.size > 20 * 1024 * 1024) throw new Error('文件超过 20 MB')
  return readSheetBytes(file.name, new Uint8Array(await file.arrayBuffer()))
}
