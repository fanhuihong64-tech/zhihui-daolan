/**
 * BM25 关键词打分、命中片段高亮、两路结果融合（RRF）。
 *
 * 服务端在 SQL 里按同一组公式算（apps/api knowledge/search.ts），这里的内存索引给终端离线检索、
 * 问答引擎单测与后台试验台本地预览用。参数取常用值 k1 = 1.2、b = 0.75。
 */
import { scriptRuns, searchTokens, termFrequencies } from './text.js'

export const BM25_K1 = 1.2
export const BM25_B = 0.75

/** 单个词的 BM25 分量 */
export function bm25Term(input: {
  tf: number
  df: number
  docs: number
  docLength: number
  avgLength: number
}): number {
  const { tf, df, docs, docLength, avgLength } = input
  const idf = Math.log(1 + (docs - df + 0.5) / (df + 0.5))
  const norm = tf + BM25_K1 * (1 - BM25_B + (BM25_B * docLength) / Math.max(avgLength, 1))
  return (idf * tf * (BM25_K1 + 1)) / norm
}

export interface IndexedDoc<T> {
  id: string
  text: string
  data: T
}

export interface ScoredDoc<T> {
  id: string
  data: T
  score: number
  /** 命中的检索词（去重） */
  terms: string[]
}

/** 内存 BM25 索引（几千块以内够用；终端离线检索同此实现） */
export class Bm25Index<T> {
  readonly #docs: { id: string; data: T; tf: Map<string, number>; length: number }[] = []
  readonly #df = new Map<string, number>()
  #total = 0

  add(doc: IndexedDoc<T>) {
    const tokens = searchTokens(doc.text)
    const tf = termFrequencies(tokens)
    this.#docs.push({ id: doc.id, data: doc.data, tf, length: tokens.length })
    for (const t of tf.keys()) this.#df.set(t, (this.#df.get(t) ?? 0) + 1)
    this.#total += tokens.length
  }

  get size() {
    return this.#docs.length
  }

  search(query: string, limit = 10, filter?: (data: T) => boolean): ScoredDoc<T>[] {
    const terms = [...new Set(searchTokens(query, { query: true }))]
    if (!terms.length || !this.#docs.length) return []
    const avg = this.#total / this.#docs.length
    const out: ScoredDoc<T>[] = []
    for (const d of this.#docs) {
      if (filter && !filter(d.data)) continue
      let score = 0
      const hit: string[] = []
      for (const t of terms) {
        const tf = d.tf.get(t)
        if (!tf) continue
        hit.push(t)
        score += bm25Term({
          tf,
          df: this.#df.get(t) ?? 0,
          docs: this.#docs.length,
          docLength: d.length,
          avgLength: avg,
        })
      }
      if (score > 0) out.push({ id: d.id, data: d.data, score, terms: hit })
    }
    return out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit)
  }
}

/** 倒数排名融合（RRF，k = 60）：关键词与向量两路的名次合成一个分；向量为空时等于只按关键词排 */
export const RRF_K = 60

export function rrfFuse(lists: readonly (readonly string[])[], k = RRF_K): Map<string, number> {
  const score = new Map<string, number>()
  for (const list of lists)
    for (const [rank, id] of list.entries())
      score.set(id, (score.get(id) ?? 0) + 1 / (k + rank + 1))
  return score
}

export interface HighlightSegment {
  text: string
  hit: boolean
}

/**
 * 命中片段：在原文里找出问句检索词覆盖的字（汉字二元词按两个字算、拉丁按整词），
 * 取命中最密的一段（约 maxChars 字），返回分段（hit = 命中）。
 */
export function highlight(
  text: string,
  query: string | readonly string[],
  maxChars = 120,
): HighlightSegment[] {
  const terms = new Set(
    (typeof query === 'string' ? searchTokens(query, { query: true }) : query).filter(
      (t) => !t.startsWith('py_'),
    ),
  )
  const chars = [...text]
  const marks = new Array<boolean>(chars.length).fill(false)
  if (terms.size) {
    // 原文逐字归一化后与切词同规则比对：标点处断开
    const norm = chars.map((c) => c.normalize('NFKC').toLowerCase())
    const isWord = (c: string) => /[\p{L}\p{N}]/u.test(c)
    let i = 0
    while (i < chars.length) {
      const c = norm[i] as string
      if (/[a-z0-9]/.test(c)) {
        let j = i
        while (j < chars.length && /[a-z0-9]/.test(norm[j] as string)) j++
        const w = norm.slice(i, j).join('')
        const stem = w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w
        if (terms.has(w) || terms.has(stem)) for (let k = i; k < j; k++) marks[k] = true
        i = j
        continue
      }
      if (isWord(c) && i + 1 < chars.length && isWord(norm[i + 1] as string)) {
        if (terms.has(c + (norm[i + 1] as string))) marks[i] = marks[i + 1] = true
      } else if (isWord(c) && terms.has(c)) marks[i] = true
      i++
    }
  }
  // 选窗口：命中字最多的一段
  let start = 0
  if (chars.length > maxChars) {
    let best = -1
    let count = 0
    for (let k = 0; k < chars.length; k++) {
      if (marks[k]) count++
      if (k >= maxChars && marks[k - maxChars]) count--
      if (k >= maxChars - 1 && count > best) {
        best = count
        start = k - maxChars + 1
      }
    }
    // 从窗口里第一个命中字往前最多 20 字起，遇到句末标点就从下一句开头起
    const first = marks.indexOf(true, start)
    if (first >= 0) {
      const from = Math.max(0, first - 20)
      start = from
      for (let k = first; k > from; k--)
        if (/[。！？.!?\n]/.test(chars[k - 1] ?? '')) {
          start = k
          break
        }
    }
  }
  const end = Math.min(chars.length, start + maxChars)
  const segments: HighlightSegment[] = []
  if (start > 0) segments.push({ text: '…', hit: false })
  for (let k = start; k < end; k++) {
    const hit = Boolean(marks[k])
    const last = segments[segments.length - 1]
    if (last && last.hit === hit && last.text !== '…') last.text += chars[k]
    else segments.push({ text: chars[k] as string, hit })
  }
  if (end < chars.length) segments.push({ text: '…', hit: false })
  return segments
}

/** 分段拼回文字 */
export const segmentsText = (segments: readonly HighlightSegment[]) =>
  segments.map((s) => s.text).join('')

/** 只用于展示：问句切出的检索词（不含拼音辅助词），按出现顺序去重 */
export function displayTerms(query: string): string[] {
  return [...new Set(searchTokens(query).filter((t) => !t.startsWith('py_')))]
}

/** 文字是否含有可检索的内容 */
export const hasSearchableText = (text: string) => scriptRuns(text).length > 0
