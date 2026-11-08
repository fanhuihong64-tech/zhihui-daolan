/**
 * 文档切块：按标题与段落切，段落太长再按句子切。块之间不重叠（命中片段好解释，也不会重复计分）。
 *
 * - Markdown：`#` 到 `######` 是标题，块带上所在的标题路径（「参观须知 › 开放安排」）。
 * - 纯文本 / docx / pdf 抽出的文字：空行分段；一行很短且不以句号结尾、后面跟正文的，当作小标题。
 * - 目标块长 target 字（默认 400），上限 max 字（默认 800）；一段超过上限按句末标点再切。
 */

export interface ChunkOptions {
  target?: number
  max?: number
  /** markdown 按标题切；其余按段落 */
  format?: 'md' | 'txt'
}

export interface TextChunk {
  seq: number
  /** 所在标题路径，没有标题时为空串 */
  heading: string
  content: string
  /** 在全文中的起始字符位置（预览定位用） */
  offset: number
}

const SENTENCE_END = /([。！？!?；;]|\.(?=\s|$))/u

function splitSentences(text: string, max: number): string[] {
  const parts: string[] = []
  let buf = ''
  for (const piece of text.split(new RegExp(`(?<=${SENTENCE_END.source})`, 'u'))) {
    if (buf && (buf + piece).length > max) {
      parts.push(buf)
      buf = ''
    }
    buf += piece
    while (buf.length > max) {
      parts.push(buf.slice(0, max))
      buf = buf.slice(max)
    }
  }
  if (buf.trim()) parts.push(buf)
  return parts.map((p) => p.trim()).filter(Boolean)
}

interface Para {
  heading: string
  text: string
  offset: number
}

function paragraphs(text: string, format: 'md' | 'txt'): Para[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: Para[] = []
  const path: string[] = []
  let buf: string[] = []
  let bufOffset = 0
  let offset = 0
  const flush = () => {
    const t = buf.join('\n').trim()
    if (t) out.push({ heading: path.filter(Boolean).join(' › '), text: t, offset: bufOffset })
    buf = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string
    const lineOffset = offset
    offset += line.length + 1
    const md = format === 'md' ? /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line) : null
    const next = (lines[i + 1] ?? '').trim()
    const txtHeading =
      format === 'txt' &&
      !buf.length &&
      line.trim().length > 0 &&
      line.trim().length <= 20 &&
      !/[。！？.!?，,；;：:]$/.test(line.trim()) &&
      next.length > 20
    if (md || txtHeading) {
      flush()
      if (md) {
        const level = (md[1] as string).length
        path.length = level - 1
        path[level - 1] = (md[2] as string).trim()
      } else {
        path.length = 0
        path[0] = line.trim()
      }
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    if (!buf.length) bufOffset = lineOffset
    buf.push(format === 'md' ? line.replace(/^\s*([-*+]|\d+\.)\s+/, '· ') : line)
  }
  flush()
  return out
}

/** 把一篇文档切成块 */
export function chunkText(text: string, options: ChunkOptions = {}): TextChunk[] {
  const target = options.target ?? 400
  const max = Math.max(options.max ?? 800, target)
  const chunks: TextChunk[] = []
  let cur = null as Para | null
  const push = (p: Para) => {
    chunks.push({ seq: chunks.length, heading: p.heading, content: p.text, offset: p.offset })
  }
  for (const p of paragraphs(text, options.format ?? 'txt')) {
    if (p.text.length > max) {
      if (cur) push(cur)
      cur = null
      let off = p.offset
      for (const part of splitSentences(p.text, max)) {
        push({ heading: p.heading, text: part, offset: off })
        off += part.length
      }
      continue
    }
    if (cur && cur.heading === p.heading && cur.text.length + p.text.length + 1 <= target) {
      cur = { ...cur, text: `${cur.text}\n${p.text}` }
      continue
    }
    if (cur) push(cur)
    cur = p
  }
  if (cur) push(cur)
  return chunks
}
