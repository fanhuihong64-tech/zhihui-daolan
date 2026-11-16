/**
 * 自动简介（二期 2C 介绍简化）：从一段介绍里取开头一到两句，给列表、卡片与屏保用。
 *
 * 管理员只写介绍，简介不用另写。规则（后台预览、服务端内容包共用这一份）：
 * - 断句：。！？；!?; 与换行；拉丁句点只在后面是空白或结尾时算句末（3.14、e.g 不断开）
 * - 换行切出来、末尾没有句末标点的句子补一个（中日韩「。」，拉丁「.」），避免拼接后粘连
 * - 取开头 1–2 句：第一句不到上限一半时再带第二句，超过就不带
 * - 上限：中日韩 60 字，其他语言 140 字符；省略号算在上限内
 * - 超长先按句末收，再按空格收口（不劈断拉丁词），按字形簇切（不劈断表情）
 * - 空白折叠成一个空格；空文本返回空串
 */

const CJK_LIMIT = 60
const LATIN_LIMIT = 140
const CJK_LANG = /^(?:zh|ja|ko)(?:-|$)/i

interface SegmenterLike {
  segment(input: string): Iterable<{ segment: string }>
}

const Segmenter = (
  Intl as unknown as {
    Segmenter?: new (
      locales?: string | string[],
      options?: { granularity?: 'grapheme' | 'word' | 'sentence' },
    ) => SegmenterLike
  }
).Segmenter

const segmenter = Segmenter ? new Segmenter(undefined, { granularity: 'grapheme' }) : null

/** 按字形簇切（表情、带组合符号的字母不被拆开）；没有 Intl.Segmenter 时退回码点 */
function graphemes(text: string): string[] {
  if (!segmenter) return Array.from(text)
  const out: string[] = []
  for (const item of segmenter.segment(text)) out.push(item.segment)
  return out
}

function collapseWhitespace(text: string): string {
  return text.replace(/[ \t\u3000]+/g, ' ').trim()
}

function normalizeText(body: string | null | undefined): string {
  if (!body) return ''
  return body
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u3000]+/g, ' ')
    .trim()
}

/** 中日韩按字数，其余按字符数 */
function limitOf(text: string, lang: string | null | undefined): number {
  if (lang) return CJK_LANG.test(lang) ? CJK_LIMIT : LATIN_LIMIT
  const cjk = (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/gu) ?? []).length
  return cjk > 0 && cjk >= text.length / 4 ? CJK_LIMIT : LATIN_LIMIT
}

/** 断句：保留句末标点；连续省略号不拆开，换行即句末 */
function splitSentences(text: string): string[] {
  const parts = text.split(/(?<=[。！？；!?;])\s*|(?<=\.)(?=\s|$)|\n+/u)
  return parts.map(collapseWhitespace).filter(Boolean).map(ensureSentenceEnd)
}

const CJK_CHAR = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u
const SENTENCE_END = /[。！？；!?;.…]/
const CLOSING = /[”’」』）)\]】》]/u

/** 末尾是否已有句末标点（允许后面跟着引号/括号） */
function hasSentenceEnd(text: string): boolean {
  let i = text.length - 1
  while (i >= 0 && CLOSING.test(text[i] as string)) i--
  return i >= 0 && SENTENCE_END.test(text[i] as string)
}

/** 换行切出来的句子没有句末标点时补一个，避免「游客中心提供轮椅租借」粘连 */
function ensureSentenceEnd(text: string): string {
  if (!text || hasSentenceEnd(text)) return text
  return `${text}${CJK_CHAR.test(text) ? '。' : '.'}`
}

/** 中文、日文、韩文句子之间不加空格；拉丁句子之间留一个空格 */
function joiner(a: string, b: string): string {
  return CJK_CHAR.test(a) && CJK_CHAR.test(b) ? '' : ' '
}

function trimTail(text: string): string {
  return text.replace(/[\s，,、；;：:]+$/u, '').trimEnd()
}

/** 超长截断：优先落在句末或空格，加省略号；不劈断拉丁词与表情 */
function clip(text: string, limit: number): string {
  const glyphs = graphemes(text)
  if (glyphs.length <= limit) return trimTail(text)
  const window = glyphs.slice(0, limit - 1).join('')
  const cjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u.test(text)
  let cut = window
  if (!cjk) {
    const space = cut.lastIndexOf(' ')
    if (space > cut.length / 2) cut = cut.slice(0, space)
  }
  return `${trimTail(cut)}…`
}

export function autoSummary(body: string | null | undefined, lang?: string | null): string {
  const text = normalizeText(body)
  if (!text) return ''
  const limit = limitOf(text, lang)
  const sentences = splitSentences(text)
  const first = sentences[0]
  if (!first) return ''
  const firstLen = graphemes(first).length
  if (firstLen >= limit) return clip(first, limit)
  // 第一句已经够长（上限一半以上）就不再硬塞第二句
  if (firstLen >= limit / 2) return first
  const second = sentences[1]
  if (second) {
    const gap = joiner(first, second)
    const pair = `${first}${gap}${second}`
    if (graphemes(pair).length <= limit) return pair
    const room = limit - firstLen - gap.length
    if (room >= 8) return `${first}${gap}${clip(second, room)}`
  }
  return first
}
