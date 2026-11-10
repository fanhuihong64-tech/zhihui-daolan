/**
 * 文档与压缩包解析（批量导入 D1）：Word / PDF 有表格抽表格、没表格按「标题 + 段落」切分点位；
 * zip 里找表格/文档做正文、图片音视频按文件名配点位。输出与表格解析同形的 ParsedSheet，
 * 后续照常走 analyze（认列/认值/匹配/差异）。
 */
import JSZip from 'jszip'
import { ImportParseError, type ParsedSheet } from './import-parse.js'

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescapeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
    e[0] === '#'
      ? String.fromCodePoint(
          e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1)),
        )
      : (XML_ENTITIES[e] ?? m),
  )

const paraText = (para: string): string =>
  unescapeXml(
    (para.match(/<w:t(?: [^>]*)?>[^<]*<\/w:t>|<w:tab\/>|<w:br\/>/g) ?? [])
      .map((t) => (t === '<w:tab/>' ? '\t' : t === '<w:br/>' ? '\n' : t.replace(/<[^>]+>/g, '')))
      .join(''),
  ).trim()

const paraStyle = (para: string): string => /<w:pStyle w:val="([^"]+)"/.exec(para)?.[1] ?? ''

const isHeading = (para: string): boolean => /^(?:heading|标题)\s*\d/i.test(paraStyle(para))

/** 文档总标题（Title 样式）不是点位，单独认出来跳过 */
const isDocTitle = (para: string): boolean => /^title$/i.test(paraStyle(para))

interface DocBlock {
  title: string | null
  paragraphs: string[]
}

/** 「标题 + 段落」切分：标题段开新点位，其余段落归当前点位正文；没有标题时按空段分块、块首行作标题 */
function blocksToSheet(blocks: DocBlock[], sheetName: string): ParsedSheet {
  const rows: string[][] = [['名称', '介绍']]
  for (const b of blocks) {
    const title = (b.title ?? '').trim()
    const body = b.paragraphs.join('\n\n').trim()
    if (!title && !body) continue
    rows.push([title || body.slice(0, 24), title ? body : body.slice(24).trim() || body])
  }
  return { name: sheetName, rows }
}

function paragraphBlocks(
  paras: { text: string; heading: boolean; docTitle?: boolean }[],
): DocBlock[] {
  // 总标题（Title 样式）整段跳过，不当点位
  const usable = paras.filter((p) => !p.docTitle)
  const headed = usable.some((p) => p.heading)
  const blocks: DocBlock[] = []
  if (headed) {
    let cur: DocBlock | null = null
    for (const p of usable) {
      if (!p.text) continue
      if (p.heading) {
        cur = { title: p.text, paragraphs: [] }
        blocks.push(cur)
      } else {
        if (!cur) {
          cur = { title: null, paragraphs: [] }
          blocks.push(cur)
        }
        cur.paragraphs.push(p.text)
      }
    }
    // 开头一个只有标题、没有正文的块多半是没标 Title 样式的总标题，后面还有点位时跳过它
    const first = blocks[0]
    if (blocks.length > 1 && first?.title && first.paragraphs.length === 0) blocks.shift()
    return blocks
  }
  // 无标题样式：短行（≤ 40 字）+ 后续长段 = 一个点位；一整段的，首句作标题
  let cur: DocBlock | null = null
  for (const p of usable) {
    if (!p.text) continue
    const short = [...p.text].length <= 40 && !/[。！？.!?]$/.test(p.text)
    if (short || !cur) {
      cur = { title: p.text, paragraphs: [] }
      blocks.push(cur)
    } else cur.paragraphs.push(p.text)
  }
  return blocks
}

/** docx：表格（w:tbl）逐张成表；表格外的段落按标题+段落切分 */
export async function parseDocxForImport(bytes: Uint8Array): Promise<ParsedSheet[]> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new ImportParseError('docx 文件损坏，无法解压')
  }
  const file = zip.file('word/document.xml')
  if (!file) throw new ImportParseError('docx 里没有正文（word/document.xml）')
  const xml = await file.async('string')
  const sheets: ParsedSheet[] = []
  const outside: { text: string; heading: boolean; docTitle: boolean }[] = []
  // 按出现顺序切出表格与表格外段落
  const tokenRe = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g
  let tableNo = 0
  for (const m of xml.matchAll(tokenRe)) {
    const token = m[0]
    if (token.startsWith('<w:tbl>')) {
      const rows: string[][] = []
      for (const tr of token.match(/<w:tr(?:\s[^>]*)?>[\s\S]*?<\/w:tr>/g) ?? []) {
        const cells: string[] = []
        for (const tc of tr.match(/<w:tc(?:\s[^>]*)?>[\s\S]*?<\/w:tc>/g) ?? []) {
          const paras = (tc.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g) ?? []).map(paraText)
          cells.push(paras.filter(Boolean).join('\n'))
        }
        if (cells.some((c) => c)) rows.push(cells)
      }
      if (rows.length >= 2 && Math.max(...rows.map((r) => r.length)) >= 2) {
        tableNo += 1
        sheets.push({ name: tableNo === 1 ? '表格' : `表格${tableNo}`, rows })
      }
    } else {
      outside.push({
        text: paraText(token),
        heading: isHeading(token),
        docTitle: isDocTitle(token),
      })
    }
  }
  if (outside.some((p) => p.text)) sheets.push(blocksToSheet(paragraphBlocks(outside), '正文'))
  if (!sheets.length) throw new ImportParseError('Word 文档里没有认出表格或段落内容')
  return sheets
}

/** pdf：抽文字层后按段落切分（扫描件没有文字层会报错提示） */
export async function parsePdfForImport(bytes: Uint8Array): Promise<ParsedSheet[]> {
  const { extractText, getDocumentProxy } = await import('unpdf')
  let text: string
  let pages: number
  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes))
    const r = await extractText(pdf, { mergePages: false })
    text = (r.text as string[]).join('\n')
    pages = r.totalPages
  } catch (error) {
    throw new ImportParseError(`pdf 解析失败：${(error as Error).message.slice(0, 120)}`)
  }
  const chars = text.replace(/\s/g, '').length
  if (chars < 20 * Math.max(1, pages))
    throw new ImportParseError(
      `PDF ${pages} 页只抽出 ${chars} 个字：文字无法提取（可能是扫描件或字体未嵌入），请先转成文字版再导入`,
    )
  const paras = text
    .split(/\n{2,}/)
    .flatMap((chunk) => chunk.split('\n'))
    .map((line) => ({ text: line.trim(), heading: false }))
    .filter((p) => p.text)
  if (!paras.length) throw new ImportParseError('PDF 里没有抽出文字')
  return [blocksToSheet(paragraphBlocks(paras), '正文')]
}

export interface ZipMediaEntry {
  fileName: string
  /** 按文件名认出的点位名（去掉扩展名与结尾的 -序号） */
  poiName: string
  seq: number
  kind: 'image' | 'video' | 'audio' | 'other'
  entryName: string
}

const MEDIA_KIND: Record<string, ZipMediaEntry['kind']> = {
  jpg: 'image',
  jpeg: 'image',
  png: 'image',
  webp: 'image',
  gif: 'image',
  bmp: 'image',
  mp4: 'video',
  mov: 'video',
  webm: 'video',
  mp3: 'audio',
  wav: 'audio',
  m4a: 'audio',
  opus: 'audio',
}

/**
 * 文件名 → 点位名 + 序号：「烈士陵园-1.jpg」→（烈士陵园， 1)；没有序号记 0。
 * 结尾的用途词（讲解 / 音频 / 封面 / 视频 / 解说 / 语音）不算点位名的一部分：
 * 「桂花园-讲解.mp3」→ 桂花园；「桂花园-讲解-1.mp3」「桂花园-1-封面.png」同理，循环剥到剥不动为止。
 */
export function mediaPoiName(fileName: string): { poiName: string; seq: number } {
  const base = (fileName.split(/[\\/]/).pop() ?? fileName).replace(/\.[^.]+$/, '')
  let name = base.trim()
  let seq = 0
  for (let i = 0; i < 4; i++) {
    const withSeq = /^(.*?)[-_ ](\d{1,3})$/.exec(name)
    if (withSeq?.[1]) {
      if (!seq) seq = Number(withSeq[2])
      name = withSeq[1].trim()
      continue
    }
    const withWord = /^(.*?)[-_ ](讲解|音频|封面|视频|解说|语音)$/.exec(name)
    if (withWord?.[1]) {
      name = withWord[1].trim()
      continue
    }
    break
  }
  return { poiName: name, seq }
}

export interface ZipPackage {
  media: ZipMediaEntry[]
  /** 取某个条目（主文档或媒体）的字节 */
  bytesOf(entryName: string): Promise<Uint8Array>
  /** 里面的主文档文件名（表格或文档），没有为 null */
  mainName: string | null
}

/** zip 压缩包：找主文档（xlsx/csv/docx/pdf）+ 收集媒体清单 */
export async function openZipPackage(bytes: Uint8Array): Promise<ZipPackage> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new ImportParseError('压缩包损坏，无法解压')
  }
  const names = Object.keys(zip.files).filter((n) => !zip.files[n]?.dir)
  const mainName =
    names.find((n) => /\.(xlsx|csv|docx|pdf)$/i.test(n) && !n.split('/').pop()?.startsWith('.')) ??
    null
  const media: ZipMediaEntry[] = []
  for (const name of names) {
    if (name === mainName) continue
    const ext = name.toLowerCase().split('.').pop() ?? ''
    const kind = MEDIA_KIND[ext]
    if (!kind) continue
    const fileName = name.split('/').pop() ?? name
    const { poiName, seq } = mediaPoiName(fileName)
    if (poiName) media.push({ fileName, poiName, seq, kind, entryName: name })
  }
  media.sort((a, b) => a.poiName.localeCompare(b.poiName) || a.seq - b.seq)
  return {
    media,
    mainName,
    bytesOf: async (entryName: string) => {
      const f = zip.file(entryName)
      if (!f) throw new ImportParseError(`压缩包里找不到 ${entryName}`)
      return f.async('uint8array')
    },
  }
}
