/**
 * 中文文本工具：归一化、拼音（全拼 / 首字母）、编辑距离、短语模糊匹配。
 * 拼音来自 pinyin-pro（MIT），按字缓存；只取无声调形式，同音错别字（心建 → 新建）按拼音相等识别。
 */
import { pinyin } from 'pinyin-pro'

const CJK = /[\u3400-\u9fff]/

export function isCjk(ch: string): boolean {
  return CJK.test(ch)
}

/** 全角转半角、小写、去掉标点与空白（空白只在两段拉丁字母之间保留为分隔） */
export function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[，。！？、；：“”‘’"'`~!?,.;:()（）【】[\]{}<>《》…—\-_/\\|@#$%^&*+=]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(?<=[\u3400-\u9fff]) | (?=[\u3400-\u9fff])/g, '')
    .trim()
}

const charPinyin = new Map<string, string>()

/** 单字无声调拼音；非汉字原样返回 */
export function pinyinOf(ch: string): string {
  if (!isCjk(ch)) return ch
  let py = charPinyin.get(ch)
  if (py === undefined) {
    py = pinyin(ch, { toneType: 'none', type: 'string' }).replace(/ü/g, 'v')
    charPinyin.set(ch, py)
  }
  return py
}

export interface PhraseKey {
  text: string
  /** 每个字的拼音 */
  syllables: string[]
  /** 全拼连写，如 shaoshan */
  full: string
  /** 首字母，如 ss */
  initials: string
}

export function phraseKey(text: string): PhraseKey {
  const chars = [...text]
  const syllables = chars.map(pinyinOf)
  return {
    text,
    syllables,
    full: syllables.join(''),
    initials: syllables.map((s) => s[0] ?? '').join(''),
  }
}

/** Damerau–Levenshtein（相邻换位算一次编辑），按字计 */
export function editDistance(a: string, b: string): number {
  const x = [...a]
  const y = [...b]
  const d: number[][] = Array.from({ length: x.length + 1 }, (_, i) =>
    Array.from({ length: y.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  )
  for (let i = 1; i <= x.length; i += 1) {
    for (let j = 1; j <= y.length; j += 1) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1
      const row = d[i] as number[]
      const prev = d[i - 1] as number[]
      row[j] = Math.min(
        (prev[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (prev[j - 1] as number) + cost,
      )
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) {
        row[j] = Math.min(row[j] as number, ((d[i - 2] as number[])[j - 2] as number) + 1)
      }
    }
  }
  return (d[x.length] as number[])[y.length] as number
}

/** 在文本中的一次命中 */
export interface Hit {
  start: number
  end: number
  score: number
  /** exact / pinyin / initials / homophone / typo / partial */
  how: 'exact' | 'pinyin' | 'initials' | 'homophone' | 'typo' | 'partial'
}

/** 文本里的拉丁字母段（用户直接打拼音或编号时） */
export function latinRuns(text: string): { start: number; end: number; value: string }[] {
  const chars = [...text]
  const runs: { start: number; end: number; value: string }[] = []
  let i = 0
  while (i < chars.length) {
    if (/[a-z0-9]/.test(chars[i] as string)) {
      const start = i
      while (i < chars.length && /[a-z0-9]/.test(chars[i] as string)) i += 1
      runs.push({ start, end: i, value: chars.slice(start, i).join('') })
    } else i += 1
  }
  return runs
}

export interface MatchOptions {
  /** 允许"部分命中"（文本只出现了名字的一段，如"韶山"之于"韶山市旅游区"）；实体用，词典词不用 */
  partial?: boolean
  /** 允许首字母命中（实体与较长的词典词） */
  initials?: boolean
}

/**
 * 在文本中找短语：精确 → 拼音全拼 → 首字母 → 同音字 → 一字之差（≥3 字）→ 部分命中。
 * 每种方式给一个基础分，返回所有可能的命中（调用方再做不重叠选择）。
 */
export function findPhrase(text: string, phrase: PhraseKey, options: MatchOptions = {}): Hit[] {
  const hits: Hit[] = []
  const chars = [...text]
  const p = [...phrase.text]
  const n = p.length
  if (n === 0) return hits

  // 1. 精确
  let from = text.indexOf(phrase.text)
  while (from !== -1) {
    const start = [...text.slice(0, from)].length
    hits.push({ start, end: start + n, score: 1, how: 'exact' })
    from = text.indexOf(phrase.text, from + 1)
  }
  if (hits.length) return hits

  const cjkPhrase = p.every(isCjk)

  // 2/3. 拉丁字母段：全拼、首字母
  for (const run of latinRuns(text)) {
    if (!cjkPhrase) continue
    if (run.value === phrase.full && run.value.length >= 2) {
      hits.push({ start: run.start, end: run.end, score: 0.95, how: 'pinyin' })
    } else if (
      options.initials !== false &&
      n >= 2 &&
      run.value === phrase.initials &&
      (options.initials || n >= 3)
    ) {
      hits.push({ start: run.start, end: run.end, score: 0.88, how: 'initials' })
    } else if (
      run.value.length > phrase.full.length &&
      phrase.full.length >= 4 &&
      run.value.includes(phrase.full)
    ) {
      // 一串拼音里包含好几个词（xinjiandianwei → 新建 + 点位）
      const at = run.value.indexOf(phrase.full)
      hits.push({
        start: run.start + at,
        end: run.start + at + phrase.full.length,
        score: 0.88,
        how: 'pinyin',
      })
    } else if (
      n >= 2 &&
      run.value.length > n &&
      run.value.includes(phrase.initials) &&
      (options.initials || n >= 3 || run.value.length <= 6)
    ) {
      // 首字母串里包含好几个词（xjdw → 新建 + 点位）
      const at = run.value.indexOf(phrase.initials)
      hits.push({ start: run.start + at, end: run.start + at + n, score: 0.8, how: 'initials' })
    } else if (options.partial && run.value.length >= 4 && phrase.full.startsWith(run.value)) {
      hits.push({ start: run.start, end: run.end, score: 0.78, how: 'pinyin' })
    } else if (options.partial && run.value.length >= 2 && phrase.initials.startsWith(run.value)) {
      hits.push({ start: run.start, end: run.end, score: 0.7, how: 'initials' })
    }
  }

  if (!cjkPhrase || n < 2) return hits

  // 4/5. 同长窗口：同音（拼音全等）或一字之差（≥3 字）
  for (let s = 0; s + n <= chars.length; s += 1) {
    const window = chars.slice(s, s + n)
    if (!window.every(isCjk)) continue
    const w = window.join('')
    const same = window.every((c, i) => pinyinOf(c) === phrase.syllables[i])
    if (same) hits.push({ start: s, end: s + n, score: 0.9, how: 'homophone' })
    else if (n >= 3 && editDistance(w, phrase.text) === 1)
      hits.push({ start: s, end: s + n, score: 0.76, how: 'typo' })
  }
  // 少打或多打一个字（≥4 字的短语）
  if (n >= 4) {
    for (const len of [n - 1, n + 1]) {
      for (let s = 0; s + len <= chars.length; s += 1) {
        const window = chars.slice(s, s + len)
        if (!window.every(isCjk)) continue
        if (editDistance(window.join(''), phrase.text) === 1)
          hits.push({ start: s, end: s + len, score: 0.72, how: 'typo' })
      }
    }
  }

  // 6. 部分命中：文本里出现了名字中连续的一段（≥2 字）
  if (options.partial && !hits.length) {
    let best: Hit | undefined
    for (let s = 0; s < chars.length; s += 1) {
      for (let len = Math.min(n - 1, chars.length - s); len >= 2; len -= 1) {
        const seg = chars.slice(s, s + len).join('')
        if (!seg.split('').every(isCjk) && !/^[a-z0-9]+$/.test(seg)) continue
        if (phrase.text.includes(seg)) {
          // 从名字开头起的一段（简称"韶山"）比中间一段更可信
          const atStart = phrase.text.startsWith(seg) ? 0.08 : 0
          const score = 0.58 + 0.3 * (len / n) + atStart
          if (!best || score > best.score) best = { start: s, end: s + len, score, how: 'partial' }
          break
        }
      }
    }
    if (best) hits.push(best)
  }
  return hits
}
