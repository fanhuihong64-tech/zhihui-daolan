/**
 * 语种标签与本地语种识别（多语言与语音 §2.1、§3.5）。全部在本地完成，不调用任何外部服务。
 * 第一步按 Unicode 书写系统计数；第二步中日韩规则（谚文、假名、简繁独有字）；第三步拉丁等字母文字用 franc
 * 三元组统计，并限定在项目启用的语种里比较；第四步整列投票（columnVote）。
 */
import { francAll } from 'franc'
import { SIMPLIFIED_ONLY, TRAD_TO_SIMP_PAIRS, TRADITIONAL_ONLY } from './hanzi-variants.js'

/** 受限的 BCP 47：主语言 2–3 位小写字母，可带书写系统（4 位）与地区（2 位字母或 3 位数字）子标签 */
export const LANG_TAG_PATTERN = /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$/

/** 规范化语种标签：大小写按 BCP 47 惯例；M0 的 zh 改写为 zh-Hans；zh-TW / zh-HK / zh-MO 视为 zh-Hant，zh-CN / zh-SG 视为 zh-Hans */
export function normalizeLangTag(raw: string): string | null {
  const trimmed = raw.trim().replace(/_/g, '-')
  if (!trimmed) return null
  let canonical: string
  try {
    canonical = Intl.getCanonicalLocales(trimmed)[0] ?? ''
  } catch {
    return null
  }
  const lower = canonical.toLowerCase()
  if (lower === 'zh' || lower === 'zh-cn' || lower === 'zh-sg' || lower.startsWith('zh-hans'))
    return 'zh-Hans'
  if (lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-mo' || lower.startsWith('zh-hant'))
    return 'zh-Hant'
  return LANG_TAG_PATTERN.test(canonical) ? canonical : null
}

/** 中文必须带书写系统；其他语种默认只用主语言子标签（en-US → en），由音色区域决定口音 */
export function contentLang(tag: string): string | null {
  const normalized = normalizeLangTag(tag)
  if (!normalized) return null
  if (normalized.startsWith('zh-')) return normalized
  return normalized.split('-')[0] ?? null
}

/** 常见语种：内容语种 → 自称、中文名、franc 代码（ISO 639-3）、默认音色区域 */
export const LANGUAGE_INFO: Record<
  string,
  { endonym: string; zhName: string; iso3: string; voiceLocale: string; script: string }
> = {
  'zh-Hans': {
    endonym: '简体中文',
    zhName: '简体中文',
    iso3: 'cmn',
    voiceLocale: 'zh-CN',
    script: 'Han',
  },
  'zh-Hant': {
    endonym: '繁體中文',
    zhName: '繁体中文',
    iso3: 'cmn',
    voiceLocale: 'zh-TW',
    script: 'Han',
  },
  en: { endonym: 'English', zhName: '英文', iso3: 'eng', voiceLocale: 'en-US', script: 'Latin' },
  ja: { endonym: '日本語', zhName: '日文', iso3: 'jpn', voiceLocale: 'ja-JP', script: 'Japanese' },
  ko: { endonym: '한국어', zhName: '韩文', iso3: 'kor', voiceLocale: 'ko-KR', script: 'Hangul' },
  fr: { endonym: 'Français', zhName: '法文', iso3: 'fra', voiceLocale: 'fr-FR', script: 'Latin' },
  de: { endonym: 'Deutsch', zhName: '德文', iso3: 'deu', voiceLocale: 'de-DE', script: 'Latin' },
  es: {
    endonym: 'Español',
    zhName: '西班牙文',
    iso3: 'spa',
    voiceLocale: 'es-ES',
    script: 'Latin',
  },
  pt: {
    endonym: 'Português',
    zhName: '葡萄牙文',
    iso3: 'por',
    voiceLocale: 'pt-BR',
    script: 'Latin',
  },
  it: {
    endonym: 'Italiano',
    zhName: '意大利文',
    iso3: 'ita',
    voiceLocale: 'it-IT',
    script: 'Latin',
  },
  ru: { endonym: 'Русский', zhName: '俄文', iso3: 'rus', voiceLocale: 'ru-RU', script: 'Cyrillic' },
  uk: {
    endonym: 'Українська',
    zhName: '乌克兰文',
    iso3: 'ukr',
    voiceLocale: 'uk-UA',
    script: 'Cyrillic',
  },
  ar: {
    endonym: 'العربية',
    zhName: '阿拉伯文',
    iso3: 'arb',
    voiceLocale: 'ar-SA',
    script: 'Arabic',
  },
  th: { endonym: 'ไทย', zhName: '泰文', iso3: 'tha', voiceLocale: 'th-TH', script: 'Thai' },
  vi: {
    endonym: 'Tiếng Việt',
    zhName: '越南文',
    iso3: 'vie',
    voiceLocale: 'vi-VN',
    script: 'Latin',
  },
}

/** 各语种默认音色（神经网络预置音色名，Azure 与 Edge 通用，按声音区域；可在项目语种里改） */
export const DEFAULT_VOICES: Record<string, string> = {
  'zh-CN': 'zh-CN-XiaoxiaoNeural',
  'zh-TW': 'zh-TW-HsiaoChenNeural',
  'en-US': 'en-US-JennyNeural',
  'ja-JP': 'ja-JP-NanamiNeural',
  'ko-KR': 'ko-KR-SunHiNeural',
  'fr-FR': 'fr-FR-DeniseNeural',
  'de-DE': 'de-DE-KatjaNeural',
  'es-ES': 'es-ES-ElviraNeural',
}

/** 语种的默认声音：项目语种里设了就用设的，否则按区域取 DEFAULT_VOICES */
export function defaultVoiceOf(lang: {
  lang: string
  voice: string | null
  voiceLocale: string | null
}) {
  const locale = lang.voiceLocale ?? LANGUAGE_INFO[lang.lang]?.voiceLocale ?? lang.lang
  return lang.voice ?? DEFAULT_VOICES[locale] ?? `${locale}-Neural`
}

export function languageLabel(lang: string): string {
  return LANGUAGE_INFO[lang]?.zhName ?? lang
}

export type Confidence = 'high' | 'medium' | 'low'

/** 置信度三档（初始值，样本集校准）：≥ 0.90 自动采用；0.60–0.90 采用但建议确认；< 0.60 必须人选 */
export function confidenceBand(score: number): Confidence {
  if (score >= 0.9) return 'high'
  if (score >= 0.6) return 'medium'
  return 'low'
}

export interface LangGuess {
  /** 识别出的内容语种；无法判断时为 null */
  lang: string | null
  /** 0–1 */
  confidence: number
  /** 判定依据（界面「为什么」用） */
  reason: 'empty' | 'hangul' | 'kana' | 'han' | 'han-short' | 'script' | 'ngram' | 'unknown'
}

const SCRIPT_RES = {
  han: /\p{Script=Han}/u,
  hiragana: /\p{Script=Hiragana}/u,
  katakana: /\p{Script=Katakana}/u,
  hangul: /\p{Script=Hangul}/u,
  latin: /\p{Script=Latin}/u,
  cyrillic: /\p{Script=Cyrillic}/u,
  arabic: /\p{Script=Arabic}/u,
  thai: /\p{Script=Thai}/u,
} as const
type ScriptName = keyof typeof SCRIPT_RES

const SIMP = new Set(SIMPLIFIED_ONLY)
const TRAD = new Set(TRADITIONAL_ONLY)

/** 去掉网址、邮箱、数字与标点后统计各书写系统字符数 */
export function scriptCounts(text: string): Record<ScriptName, number> & { total: number } {
  const counts = {
    han: 0,
    hiragana: 0,
    katakana: 0,
    hangul: 0,
    latin: 0,
    cyrillic: 0,
    arabic: 0,
    thai: 0,
    total: 0,
  }
  const cleaned = text.replace(/https?:\/\/\S+|\S+@\S+\.\S+/g, ' ')
  for (const ch of cleaned) {
    if (ch === 'ー' || ch === '・') continue // 长音符、中点为日中共用标点，不计
    for (const name of Object.keys(SCRIPT_RES) as ScriptName[]) {
      if (SCRIPT_RES[name].test(ch)) {
        counts[name] += 1
        counts.total += 1
        break
      }
    }
  }
  return counts
}

function hanVariant(text: string, enabled: readonly string[]): LangGuess {
  let simp = 0
  let trad = 0
  let han = 0
  for (const ch of text) {
    if (!SCRIPT_RES.han.test(ch)) continue
    han += 1
    if (SIMP.has(ch)) simp += 1
    else if (TRAD.has(ch)) trad += 1
  }
  const hasHans = enabled.includes('zh-Hans')
  const hasHant = enabled.includes('zh-Hant')
  const hasJa = enabled.includes('ja')
  // 短的纯汉字文本（如地名）可能是日文，置信度压低，交给整列投票
  const short = han < 8
  let lang: string
  let confidence: number
  if (simp === 0 && trad === 0) {
    lang = hasHans || !hasHant ? 'zh-Hans' : 'zh-Hant'
    confidence = hasHans && hasHant ? 0.55 : 0.85
  } else if (simp >= trad) {
    lang = 'zh-Hans'
    confidence = 0.75 + 0.25 * (simp / (simp + trad))
  } else {
    lang = 'zh-Hant'
    confidence = 0.75 + 0.25 * (trad / (simp + trad))
  }
  if (short) confidence = Math.min(confidence, hasJa ? 0.5 : 0.7)
  if (enabled.length && !enabled.includes(lang)) {
    // 项目没启用这种中文：仍报真实结果（界面会提示启用），置信度不变
  }
  return { lang, confidence: round(confidence), reason: short ? 'han-short' : 'han' }
}

function round(n: number) {
  return Math.round(n * 1000) / 1000
}

const ISO3_TO_LANG: Record<string, string> = Object.fromEntries(
  Object.entries(LANGUAGE_INFO)
    .filter(([lang]) => !lang.startsWith('zh-'))
    .map(([lang, info]) => [info.iso3, lang]),
)

/**
 * 识别一段文本的内容语种。`enabled` 为项目启用的语种（限定拉丁 / 西里尔文字的候选，提高准确率）；
 * 为空时在常用语种里比较。
 */
export function detectLanguage(text: string, enabled: readonly string[] = []): LangGuess {
  const counts = scriptCounts(text)
  if (counts.total === 0) return { lang: null, confidence: 0, reason: 'empty' }
  const letters = counts.total
  if (counts.hangul / letters >= 0.3) return { lang: 'ko', confidence: 0.99, reason: 'hangul' }
  const kana = counts.hiragana + counts.katakana
  if (kana > 0 && kana / (kana + counts.han) >= 0.05)
    return { lang: 'ja', confidence: kana >= 3 ? 0.98 : 0.85, reason: 'kana' }
  if (counts.han / letters >= 0.5) return hanVariant(text, enabled)
  if (counts.thai / letters >= 0.5) return { lang: 'th', confidence: 0.97, reason: 'script' }
  if (counts.arabic / letters >= 0.5) return { lang: 'ar', confidence: 0.9, reason: 'script' }

  // 字母文字：franc 三元组，只在启用语种（或常用语种）里比较
  const script = counts.cyrillic > counts.latin ? 'Cyrillic' : 'Latin'
  const pool = (enabled.length ? enabled : Object.keys(LANGUAGE_INFO)).filter(
    (lang) => LANGUAGE_INFO[lang]?.script === script,
  )
  if (pool.length === 1) {
    const only = pool[0] as string
    return {
      lang: only,
      confidence: round(Math.min(0.97, 0.7 + letters / 200)),
      reason: 'script',
    }
  }
  if (!pool.length) return { lang: null, confidence: 0, reason: 'unknown' }
  const only = pool.map((lang) => LANGUAGE_INFO[lang]?.iso3 as string)
  const ranked = francAll(text, { only, minLength: 3 })
  const [first, second] = ranked
  if (!first || first[0] === 'und') return { lang: null, confidence: 0, reason: 'unknown' }
  const gap = 1 - (second?.[1] ?? 0)
  // 文本越短越不可靠：按字母数打折（60 个字母以上不打折）
  const lengthFactor = Math.min(1, 0.45 + letters / 110)
  const confidence = Math.min(0.99, (0.55 + gap * 2.2) * lengthFactor)
  return { lang: ISO3_TO_LANG[first[0]] ?? null, confidence: round(confidence), reason: 'ngram' }
}

export interface ColumnVote {
  lang: string | null
  confidence: number
  /** 与整列结论冲突、且自身置信度高的单元格下标（某一格误填了别的语言） */
  outliers: number[]
}

/**
 * 整列投票：同一列通常是同一种语言。按文本长度加权投票；表头标注的语种权重最高，
 * 但与内容投票冲突时以内容为准（调用方提示「表头写的是英文，内容像法文」）。
 */
export function columnVote(
  cells: readonly string[],
  enabled: readonly string[] = [],
  headerLang?: string | null,
): ColumnVote & { guesses: LangGuess[]; headerConflict: boolean } {
  const guesses = cells.map((cell) => detectLanguage(cell, enabled))
  const weights = new Map<string, number>()
  let totalWeight = 0
  guesses.forEach((g, i) => {
    if (!g.lang) return
    const w = Math.min(400, [...(cells[i] ?? '')].length) * (0.3 + g.confidence)
    weights.set(g.lang, (weights.get(g.lang) ?? 0) + w)
    totalWeight += w
  })
  const ranked = [...weights.entries()].sort((a, b) => b[1] - a[1])
  const top = ranked[0]
  let lang = top?.[0] ?? null
  let confidence = top && totalWeight ? top[1] / totalWeight : 0
  // 只有短文本时整列置信度打折（如一列都是地名）
  const longCells = guesses.filter((g) => g.reason !== 'han-short' && g.lang).length
  if (longCells === 0 && confidence > 0) confidence *= 0.75
  let headerConflict = false
  if (headerLang) {
    if (!lang || confidence < 0.6) {
      lang = headerLang
      confidence = Math.max(confidence, 0.9)
    } else if (headerLang !== lang) {
      // 中文表头写「中文」而内容是繁体：以内容为准，不算冲突
      headerConflict = !(headerLang.startsWith('zh') && lang.startsWith('zh'))
      if (!headerConflict) confidence = Math.max(confidence, 0.9)
    } else confidence = Math.max(confidence, 0.97)
  }
  const outliers = guesses
    .map((g, i) => (g.lang && lang && g.lang !== lang && g.confidence >= 0.9 ? i : -1))
    .filter((i) => i >= 0)
  return { lang, confidence: round(confidence), outliers, guesses, headerConflict }
}

let foldMap: Map<string, string> | undefined
/** 简繁折叠（单字，繁 → 简）：点位匹配用 */
export function foldHan(ch: string): string {
  if (!foldMap) {
    foldMap = new Map()
    const chars = [...TRAD_TO_SIMP_PAIRS]
    for (let i = 0; i + 1 < chars.length; i += 2)
      foldMap.set(chars[i] as string, chars[i + 1] as string)
  }
  return foldMap.get(ch) ?? ch
}
