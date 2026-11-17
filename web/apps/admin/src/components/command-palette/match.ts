/**
 * 搜索框的本地匹配：名称、别名、关键词的子串匹配，加上中文首字母（韶山广场 → ssgc）。
 * 只做确定性的规则排序，不调外部服务，也不依赖拼音运行时库。
 */
import { pinyinInitial } from './pinyin.ts'

export interface MatchTarget {
  title: string
  aliases?: readonly string[]
  keywords?: readonly string[]
}

const PUNCT = /[\s\-_·.,，。、:：;；()（）[\]【】{}<>《》"'`~!@#$%^&*+=|\\/]/g

/** 全角转半角、小写、去标点与空白；中文之间不留空格 */
export function normalizeText(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(PUNCT, '')
}

/** 中文取拼音首字母，拉丁字母与数字原样保留；表里没有的字直接跳过 */
export function initialsOf(text: string): string {
  let out = ''
  for (const ch of normalizeText(text)) {
    if (/[a-z0-9]/.test(ch)) out += ch
    else out += pinyinInitial(ch) ?? ''
  }
  return out
}

/** 只有纯拉丁字母的查询才走拼音首字母；中文查询（成员、韶山）只做汉字子串 */
const LATIN_QUERY = /^[a-z]{2,}$/

/**
 * 0 表示不匹配；分数只用于排序：
 * 完全相同 > 前缀 > 包含 > 首字母相同 > 首字母前缀 > 首字母包含。
 */
export function scoreText(query: string, text: string): number {
  const q = normalizeText(query)
  const t = normalizeText(text)
  if (!q || !t) return 0
  if (t === q) return 100
  if (t.startsWith(q)) return 92
  if (t.includes(q)) return 84
  // 首字母只给纯字母查询用：中文查询再转首字母会把「成员」配到「餐饮」，
  // 单字母又太吵（s 能命中半个后台），所以至少两个字母
  if (!LATIN_QUERY.test(q)) return 0
  const qi = q
  if (qi.length < 2) return 0
  const ti = initialsOf(t)
  if (!ti) return 0
  if (ti === qi) return 76
  if (ti.startsWith(qi)) return 70
  return 0
}

/** 名称、别名、关键词里取最高分 */
export function scoreTarget(query: string, target: MatchTarget): number {
  if (!normalizeText(query)) return 0
  let best = scoreText(query, target.title)
  for (const alias of target.aliases ?? []) best = Math.max(best, scoreText(query, alias))
  for (const keyword of target.keywords ?? []) best = Math.max(best, scoreText(query, keyword))
  return best
}
