/**
 * 检索用文本处理（ADR-007）：归一化、语种粗判、检索切词、拼音。
 *
 * 不依赖数据库分词器（zhparser / pg_jieba 不一定装得上，终端也没有）：服务端、后台、终端用同一套切词，
 * 结果存进 knowledge_chunks.terms（text[]，GIN 索引）与 tf（词频），BM25 在 SQL 里按这套词算。
 *
 * 切词规则（Kotlin 端照抄，见 README「Kotlin 移植」）：
 * 1. NFKC、转小写；标点与空白一律当分隔符。
 * 2. 汉字串：相邻两字一个词（二元，「开放时间」→ 开放 / 放时 / 时间）；只有一个字的串出单字。
 *    文档一侧每个二元词另出一个拼音词 `py_kaifang`；问句里的拉丁词出 `py_<词>`，这样「kaifang」能命中「开放」。
 *    问句里的汉字不出拼音词（「关的」与「馆的」同音，不该互相命中）。
 * 3. 假名串、韩文串同样按二元切（日文、韩文都不靠空格就能命中）。
 * 4. 拉丁字母与数字：按词，去掉英文复数尾 s（长度 > 3 时）。
 */
import { pinyin } from 'pinyin-pro'

const HAN = /[\u3400-\u9fff\uf900-\ufaff]/
const KANA = /[\u3040-\u30ff\u31f0-\u31ff]/
const HANGUL = /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/

export type Script = 'han' | 'kana' | 'hangul' | 'latin' | 'other'

export function scriptOf(ch: string): Script {
  if (HAN.test(ch)) return 'han'
  if (KANA.test(ch)) return 'kana'
  if (HANGUL.test(ch)) return 'hangul'
  if (/[a-z0-9]/.test(ch)) return 'latin'
  return 'other'
}

/** NFKC + 小写；标点换成空格，多个空白并成一个 */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

const charPinyin = new Map<string, string>()

/** 单个汉字的无声调拼音（ü 写作 v）；非汉字原样返回 */
export function pinyinOfChar(ch: string): string {
  if (!HAN.test(ch)) return ch
  let py = charPinyin.get(ch)
  if (py === undefined) {
    py = pinyin(ch, { toneType: 'none', type: 'string' }).replace(/ü/g, 'v')
    charPinyin.set(ch, py)
  }
  return py
}

/** 一段文字按书写系统切成连续的串（汉字串、假名串、韩文串、拉丁串） */
export function scriptRuns(text: string): { script: Script; value: string }[] {
  const runs: { script: Script; value: string }[] = []
  for (const ch of normalizeText(text)) {
    const s = scriptOf(ch)
    if (s === 'other') {
      if (runs.length && runs[runs.length - 1]?.script !== 'other')
        runs.push({ script: 'other', value: '' })
      continue
    }
    const last = runs[runs.length - 1]
    if (last && last.script === s) last.value += ch
    else runs.push({ script: s, value: ch })
  }
  return runs.filter((r) => r.script !== 'other' && r.value)
}

function stemLatin(word: string): string {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word
}

export interface TokenizeOptions {
  /** 问句一侧：拉丁词另出 py_<词>，用来对上文档里汉字二元的拼音词 */
  query?: boolean
}

/**
 * 检索切词：返回词序列（可重复，重复次数就是词频）。文档与问句用同一个函数，问句传 { query: true }。
 */
export function searchTokens(text: string, options: TokenizeOptions = {}): string[] {
  const out: string[] = []
  for (const run of scriptRuns(text)) {
    if (run.script === 'latin') {
      for (const w of run.value.split(' ')) {
        if (!w) continue
        const s = stemLatin(w)
        out.push(s)
        if (options.query && /^[a-z]{2,}$/.test(w)) out.push(`py_${w}`)
      }
      continue
    }
    const chars = [...run.value]
    if (chars.length === 1) {
      out.push(chars[0] as string)
      continue
    }
    for (let i = 0; i + 1 < chars.length; i++) {
      const a = chars[i] as string
      const b = chars[i + 1] as string
      out.push(a + b)
      // 拼音词只出在文档一侧（问句里的汉字不出拼音词，免得同音字互相命中）
      if (run.script === 'han' && !options.query)
        out.push(`py_${pinyinOfChar(a)}${pinyinOfChar(b)}`)
    }
  }
  return out
}

/** 词 → 出现次数 */
export function termFrequencies(tokens: readonly string[]): Map<string, number> {
  const tf = new Map<string, number>()
  for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1)
  return tf
}

export type GuideLang = 'zh' | 'en' | 'ja' | 'ko'

export const GUIDE_LANGS: readonly GuideLang[] = ['zh', 'en', 'ja', 'ko']

/**
 * 问句语种粗判（只分中英日韩）：有韩文 → ko；有假名 → ja；拉丁字母多于汉字 → en；其余 zh。
 * 日文句子里常有汉字，所以假名优先于汉字。
 */
export function guessLang(text: string): GuideLang {
  let han = 0
  let latin = 0
  for (const ch of text.normalize('NFKC').toLowerCase()) {
    const s = scriptOf(ch)
    if (s === 'hangul') return 'ko'
    if (s === 'kana') return 'ja'
    if (s === 'han') han++
    else if (s === 'latin') latin++
  }
  return latin > han ? 'en' : 'zh'
}

/** BCP-47 语言标签 → 问答四语种（zh-Hans / zh-Hant 都算 zh）；不认识返回 null */
export function guideLangOf(tag: string | null | undefined): GuideLang | null {
  if (!tag) return null
  const base = tag.toLowerCase().split('-')[0]
  return (GUIDE_LANGS as readonly string[]).includes(base ?? '') ? (base as GuideLang) : null
}

/**
 * 匹配单位：汉字 → 拼音音节（同音错别字也能对上），拉丁 → 整词，假名 / 韩文 → 单字。
 * 同时保留原字，用来区分「字也一样」与「只是同音」。
 */
export interface Unit {
  key: string
  raw: string
  script: Script
}

export function matchUnits(text: string): Unit[] {
  const units: Unit[] = []
  for (const run of scriptRuns(text)) {
    if (run.script === 'latin') {
      for (const w of run.value.split(' '))
        if (w) units.push({ key: stemLatin(w), raw: w, script: 'latin' })
      continue
    }
    for (const ch of run.value)
      units.push({ key: run.script === 'han' ? pinyinOfChar(ch) : ch, raw: ch, script: run.script })
  }
  return units
}

/** 编辑距离（Levenshtein），按字计 */
export function editDistance(a: string, b: string): number {
  const x = [...a]
  const y = [...b]
  const row = Array.from({ length: y.length + 1 }, (_, j) => j)
  for (let i = 1; i <= x.length; i++) {
    let prev = row[0] as number
    row[0] = i
    for (let j = 1; j <= y.length; j++) {
      const tmp = row[j] as number
      row[j] = Math.min(
        (row[j] as number) + 1,
        (row[j - 1] as number) + 1,
        prev + (x[i - 1] === y[j - 1] ? 0 : 1),
      )
      prev = tmp
    }
  }
  return row[y.length] as number
}
