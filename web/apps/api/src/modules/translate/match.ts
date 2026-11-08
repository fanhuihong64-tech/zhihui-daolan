/**
 * 常用短语匹配（多语言与语音 §6.4 无模型降级）：把一句话对到短语库里最像的那条。
 * 不用任何模型：归一化（NFKC、小写、去标点与空白）后按字符二元组的 Dice 系数打分，短句被长句完整包含时加分；
 * 也认意图键本身（如 toilet、first aid）。中日韩没有空格，字符二元组比按词切更稳。
 */

export interface MatchCandidate {
  phraseId: string
  intent: string
  categoryId: string
  texts: ReadonlyArray<{ lang: string; text: string }>
}

export interface MatchHit {
  candidate: MatchCandidate
  /** 0..1；1 = 归一化后完全相同 */
  score: number
  /** 拿来比的那条文字与语种 */
  lang: string
  text: string
}

/** 命中阈值：≥ 它算「就是这条」，以下只作为「可能想说的」 */
export const MATCH_THRESHOLD = 0.6
/** 建议阈值：低于它的不列（免得列出八竿子打不着的） */
export const SUGGEST_THRESHOLD = 0.2

export function normalizeUtterance(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, '')
}

function grams(s: string) {
  const chars = [...s]
  const out = new Map<string, number>()
  const add = (g: string) => out.set(g, (out.get(g) ?? 0) + 1)
  if (chars.length < 2) for (const c of chars) add(c)
  else for (let i = 0; i < chars.length - 1; i++) add(`${chars[i]}${chars[i + 1]}`)
  return out
}

/** 两句话的相似度（已归一化的输入） */
export function similarity(a: string, b: string) {
  if (!a || !b) return 0
  if (a === b) return 1
  const ga = grams(a)
  const gb = grams(b)
  let both = 0
  let total = 0
  for (const n of ga.values()) total += n
  for (const n of gb.values()) total += n
  for (const [g, n] of ga) both += Math.min(n, gb.get(g) ?? 0)
  let score = total ? (2 * both) / total : 0
  // 「洗手间」完整出现在「请问洗手间在哪里」里：按长度比例加分，但永远到不了完全相同的 1
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if ([...short].length >= 2 && long.includes(short))
    score = Math.max(score, 0.5 + 0.45 * ([...short].length / [...long].length))
  return Math.min(score, 0.99)
}

/**
 * 在候选短语里找最像的。先只比说话方语种的文字；所有候选都没有这个语种时，退到比全部语种。
 * 返回按分数从高到低的列表（每条短语只出现一次，取它各条文字里的最高分）。
 */
export function rankPhrases(
  candidates: readonly MatchCandidate[],
  utterance: string,
  lang: string,
): MatchHit[] {
  const query = normalizeUtterance(utterance)
  if (!query) return []
  const hasLang = candidates.some((c) => c.texts.some((t) => t.lang === lang && t.text.trim()))
  const hits: MatchHit[] = []
  for (const candidate of candidates) {
    let best: MatchHit | null = null
    const intent = normalizeUtterance(candidate.intent.replace(/_/g, ' '))
    if (intent && intent === query) best = { candidate, score: 1, lang, text: candidate.intent }
    for (const t of candidate.texts) {
      if (best?.score === 1) break
      if (hasLang && t.lang !== lang) continue
      const score = similarity(query, normalizeUtterance(t.text))
      if (!best || score > best.score) best = { candidate, score, lang: t.lang, text: t.text }
    }
    if (best && best.score > 0) hits.push(best)
  }
  return hits.sort((a, b) => b.score - a.score)
}
