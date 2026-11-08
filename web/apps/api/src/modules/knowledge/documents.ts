/**
 * 知识库文档抽文字：txt / md（按 BOM 与 UTF-8 合法性判断编码，GBK 兜底）、docx（解 word/document.xml，
 * 段落与标题样式保留成 Markdown 标题）、pdf（unpdf / pdf.js 文字层；扫描件没有文字层，提示先识别）。
 */
import iconv from 'iconv-lite'
import JSZip from 'jszip'

export type DocFormat = 'txt' | 'md' | 'docx' | 'pdf'

export class DocumentError extends Error {}

export function formatOf(name: string, bytes: Uint8Array): DocFormat {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf'
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    if (ext === 'docx') return 'docx'
    throw new DocumentError('压缩包格式只支持 docx')
  }
  if (ext === 'md' || ext === 'markdown') return 'md'
  if (ext === 'txt' || ext === 'text' || ext === '') return 'txt'
  if (ext === 'doc') throw new DocumentError('旧版 .doc 不支持，请另存为 .docx')
  if (ext === 'pdf' || ext === 'docx') throw new DocumentError(`文件内容不是 ${ext}`)
  throw new DocumentError(`不支持 .${ext}，请用 txt、md、docx 或 pdf`)
}

function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return iconv.decode(Buffer.from(bytes), 'gb18030')
  }
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescapeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
    e[0] === '#'
      ? String.fromCodePoint(
          e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1)),
        )
      : (XML_ENTITIES[e] ?? m),
  )

async function docxText(bytes: Uint8Array): Promise<string> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new DocumentError('docx 文件损坏，无法解压')
  }
  const file = zip.file('word/document.xml')
  if (!file) throw new DocumentError('docx 里没有正文（word/document.xml）')
  const xml = await file.async('string')
  const lines: string[] = []
  for (const para of xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []) {
    const style = /<w:pStyle w:val="([^"]+)"/.exec(para)?.[1] ?? ''
    const text = unescapeXml(
      (para.match(/<w:t(?: [^>]*)?>[^<]*<\/w:t>|<w:tab\/>|<w:br\/>/g) ?? [])
        .map((t) => (t === '<w:tab/>' ? '\t' : t === '<w:br/>' ? '\n' : t.replace(/<[^>]+>/g, '')))
        .join(''),
    ).trim()
    // 标题样式（Heading1 / 标题 1 / Title）→ Markdown 标题，切块时当章节
    const level =
      /^(?:heading|标题)\s*(\d)$/i.exec(style)?.[1] ?? (/^title$/i.test(style) ? '1' : null)
    if (!text) lines.push('')
    else if (level) lines.push('', `${'#'.repeat(Math.min(6, Number(level)))} ${text}`, '')
    else lines.push(text, '')
  }
  return lines.join('\n')
}

async function pdfText(bytes: Uint8Array): Promise<{ text: string; pages: number }> {
  const { extractText, getDocumentProxy } = await import('unpdf')
  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes))
    const { text, totalPages } = await extractText(pdf, { mergePages: false })
    return { text: (text as string[]).join('\n\n'), pages: totalPages }
  } catch (error) {
    throw new DocumentError(`pdf 解析失败：${(error as Error).message.slice(0, 120)}`)
  }
}

export interface ExtractedDocument {
  format: DocFormat
  /** 抽出的文字；docx 带 Markdown 标题，切块时按 md 处理 */
  text: string
  chunkFormat: 'md' | 'txt'
  warnings: string[]
}

export async function extractDocument(name: string, bytes: Uint8Array): Promise<ExtractedDocument> {
  const format = formatOf(name, bytes)
  const warnings: string[] = []
  let text: string
  let chunkFormat: 'md' | 'txt' = 'txt'
  if (format === 'pdf') {
    const r = await pdfText(bytes)
    text = r.text
    const chars = text.replace(/\s/g, '').length
    if (chars < 20 * Math.max(1, r.pages))
      warnings.push(`${r.pages} 页只抽出 ${chars} 个字：可能是扫描件，请先做文字识别再上传`)
  } else if (format === 'docx') {
    text = await docxText(bytes)
    chunkFormat = 'md'
  } else {
    text = decodeText(bytes)
    if (format === 'md') chunkFormat = 'md'
  }
  text = text.replaceAll(String.fromCharCode(0), '').replace(/\r\n?/g, '\n')
  if (!text.trim()) throw new DocumentError('文档里没有文字')
  return { format, text, chunkFormat, warnings }
}
