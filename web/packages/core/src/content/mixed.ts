/**
 * 混排拆分与语种目录（多语言与语音「项目语种与混排拆分」）。
 *
 * 一个点位的介绍常常是一长串：中文一段、英文一段、韩文一段，甚至同一行里混着几种语言。
 * splitMixedText 把它按语言拆开，全部是本地规则，不调用任何服务：
 * 1. 显式标记优先：【EN】、[English]、English:、한국어：、日本語: 之类，标记后面的文字归那个语种，直到下一个标记；
 * 2. 没有标记的部分按段落与句子切开，逐句用 detectLanguage（Unicode 书写系统 + 中日韩规则 + 拉丁三元组）判断；
 *    同一句里中文和拉丁 / 谚文 / 假名大段交替时，再按书写系统切成小段；
 * 3. 拉丁字母的短句（不到 60 个字母）三元组不可靠，再看常见虚词频率区分英 / 法 / 德 / 西 / 意 / 葡；
 * 4. 相邻同语种的句子合并；判不准（置信度 < 0.6）或项目没启用的语种标出来，交给人在预览里改归属。
 * 后台与服务端共用，不依赖 Node。
 */
import { detectLanguage, LANGUAGE_INFO } from './lang.js'

/** 语种目录（项目语种选择器用）：内容语种 → 中文名、自称。比 LANGUAGE_INFO 宽，后者只放能识别、有默认音色的 */
export const LANGUAGE_CATALOG: readonly { lang: string; zhName: string; endonym: string }[] = [
  ...Object.entries(LANGUAGE_INFO).map(([lang, i]) => ({
    lang,
    zhName: i.zhName,
    endonym: i.endonym,
  })),
  ...(
    [
      ['id', '印尼文', 'Bahasa Indonesia'],
      ['ms', '马来文', 'Bahasa Melayu'],
      ['tr', '土耳其文', 'Türkçe'],
      ['nl', '荷兰文', 'Nederlands'],
      ['pl', '波兰文', 'Polski'],
      ['cs', '捷克文', 'Čeština'],
      ['hu', '匈牙利文', 'Magyar'],
      ['ro', '罗马尼亚文', 'Română'],
      ['el', '希腊文', 'Ελληνικά'],
      ['sv', '瑞典文', 'Svenska'],
      ['no', '挪威文', 'Norsk'],
      ['da', '丹麦文', 'Dansk'],
      ['fi', '芬兰文', 'Suomi'],
      ['he', '希伯来文', 'עברית'],
      ['fa', '波斯文', 'فارسی'],
      ['hi', '印地文', 'हिन्दी'],
      ['bn', '孟加拉文', 'বাংলা'],
      ['ur', '乌尔都文', 'اردو'],
      ['ta', '泰米尔文', 'தமிழ்'],
      ['ne', '尼泊尔文', 'नेपाली'],
      ['si', '僧伽罗文', 'සිංහල'],
      ['my', '缅甸文', 'မြန်မာ'],
      ['km', '高棉文', 'ខ្មែរ'],
      ['lo', '老挝文', 'ລາວ'],
      ['mn', '蒙古文', 'Монгол'],
      ['kk', '哈萨克文', 'Қазақ'],
      ['uz', '乌兹别克文', 'Oʻzbek'],
      ['bo', '藏文', 'བོད་ཡིག'],
      ['ug', '维吾尔文', 'ئۇيغۇرچە'],
      ['fil', '菲律宾文', 'Filipino'],
      ['sw', '斯瓦希里文', 'Kiswahili'],
      ['bg', '保加利亚文', 'Български'],
      ['sr', '塞尔维亚文', 'Српски'],
      ['hr', '克罗地亚文', 'Hrvatski'],
      ['sk', '斯洛伐克文', 'Slovenčina'],
      ['lt', '立陶宛文', 'Lietuvių'],
      ['ka', '格鲁吉亚文', 'ქართული'],
      ['hy', '亚美尼亚文', 'Հայերեն'],
      ['az', '阿塞拜疆文', 'Azərbaycan'],
    ] as const
  ).map(([lang, zhName, endonym]) => ({ lang, zhName, endonym })),
]

/** 一键预设：按顺序累加（「+法德西俄」包含中英日韩） */
export const LANGUAGE_PRESETS: readonly { key: string; label: string; langs: readonly string[] }[] =
  [
    { key: 'cjk', label: '中英日韩', langs: ['zh-Hans', 'en', 'ja', 'ko'] },
    {
      key: 'cjk-plus',
      label: '中英日韩 + 法德西俄',
      langs: ['zh-Hans', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'ru'],
    },
    {
      key: 'cjk-hant',
      label: '中英日韩 + 繁体',
      langs: ['zh-Hans', 'zh-Hant', 'en', 'ja', 'ko'],
    },
  ]

/** 在目录里按中文名、自称、代码搜索（不区分大小写） */
export function searchLanguages(query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return [...LANGUAGE_CATALOG]
  const exact = LANGUAGE_CATALOG.filter((l) => l.lang.toLowerCase() === q)
  return [
    ...exact,
    ...LANGUAGE_CATALOG.filter(
      (l) => !exact.includes(l) && (l.zhName.includes(q) || l.endonym.toLowerCase().includes(q)),
    ),
  ]
}

// ───────────────────────── 混排拆分 ─────────────────────────

/** 语种标记的写法 → 内容语种。键为小写、去空白 */
const MARKERS: Record<string, string> = {}
const addMarkers = (lang: string, words: readonly string[]) => {
  for (const w of words) MARKERS[w.toLowerCase().replace(/\s+/g, '')] = lang
}
addMarkers('zh-Hans', [
  'zh',
  'cn',
  'zh-cn',
  'zh-hans',
  '中文',
  '简体',
  '简体中文',
  '汉语',
  'chinese',
])
addMarkers('zh-Hant', ['zh-tw', 'zh-hk', 'zh-hant', '繁体', '繁體', '繁体中文', '繁體中文'])
addMarkers('en', ['en', 'eng', 'english', '英文', '英语'])
addMarkers('ja', ['ja', 'jp', 'jpn', 'japanese', '日本語', '日文', '日语'])
addMarkers('ko', ['ko', 'kr', 'kor', 'korean', '한국어', '韩文', '韩语', '韓國語'])
addMarkers('fr', ['fr', 'french', 'français', 'francais', '法文', '法语'])
addMarkers('de', ['de', 'german', 'deutsch', '德文', '德语'])
addMarkers('es', ['es', 'spanish', 'español', 'espanol', '西班牙文', '西班牙语'])
addMarkers('ru', ['ru', 'russian', 'русский', '俄文', '俄语'])
addMarkers('pt', ['pt', 'portuguese', 'português', '葡萄牙文', '葡萄牙语'])
addMarkers('it', ['it', 'italian', 'italiano', '意大利文', '意大利语'])
addMarkers('th', ['th', 'thai', 'ไทย', '泰文', '泰语'])
addMarkers('vi', ['vi', 'vietnamese', 'tiếngviệt', '越南文', '越南语'])
addMarkers('ar', ['ar', 'arabic', 'العربية', '阿拉伯文', '阿拉伯语'])

/** 二字母代码（en、fr……）本身就是常见英文词片段，只在括号里才算标记；词形标记括号与冒号都行 */
const BRACKET_MARKER = /[【[〔(（]\s*([^\]】〕)）\n]{1,16}?)\s*[\]】〕)）]\s*[:：]?/gu
const COLON_MARKER = /(^|\n)[ \t]*([\p{L}-]{2,16})[ \t]*[:：][ \t]*/gu

function markerLang(raw: string, bracketed: boolean): string | null {
  const key = raw.toLowerCase().replace(/\s+/g, '')
  const lang = MARKERS[key]
  if (!lang) return null
  // 冒号写法只认词形（English:），不认两三个字母的代码，免得把「It:」「De:」当成标记
  if (!bracketed && /^[a-z]{2,3}(-[a-z]+)?$/.test(key)) return null
  return lang
}

export interface MixedSegment {
  /** 归属语种；null = 判断不了，需要人选 */
  lang: string | null
  text: string
  /** 0–1；来自标记的为 1 */
  confidence: number
  /** marker 标记；auto 自动识别 */
  by: 'marker' | 'auto'
  /** 需要人看一眼：判不准、或识别出的语种项目没启用 */
  needsReview: boolean
}

export interface MixedSplit {
  segments: MixedSegment[]
  /** 按语种合并后的文字（段落间空一行），只含有归属的段 */
  byLang: Record<string, string>
}

interface Piece {
  lang: string | null
  text: string
  by: 'marker' | 'auto'
}

/** 先按显式标记切块：返回 [标记语种 | null, 文字] */
function splitByMarkers(text: string): Piece[] {
  const hits: { at: number; end: number; lang: string }[] = []
  for (const m of text.matchAll(BRACKET_MARKER)) {
    const lang = markerLang(m[1] ?? '', true)
    if (lang) hits.push({ at: m.index, end: m.index + m[0].length, lang })
  }
  for (const m of text.matchAll(COLON_MARKER)) {
    const lang = markerLang(m[2] ?? '', false)
    const at = m.index + (m[1]?.length ?? 0)
    if (lang && !hits.some((h) => at >= h.at && at < h.end))
      hits.push({ at, end: m.index + m[0].length, lang })
  }
  hits.sort((a, b) => a.at - b.at)
  const out: Piece[] = []
  let cursor = 0
  let current: string | null = null
  for (const h of hits) {
    const chunk = text.slice(cursor, h.at)
    if (chunk.trim()) out.push({ lang: current, text: chunk, by: current ? 'marker' : 'auto' })
    current = h.lang
    cursor = h.end
  }
  const tail = text.slice(cursor)
  if (tail.trim()) out.push({ lang: current, text: tail, by: current ? 'marker' : 'auto' })
  return out
}

/** 句子切分：中日韩句号、拉丁句号后跟空白、换行。保留标点 */
function sentences(text: string): string[] {
  const out: string[] = []
  for (const para of text.split(/\n+/)) {
    const parts = para.match(/[^。！？!?.]+(?:[。！？!?]+|\.(?=\s|$)|$)/gu) ?? [para]
    let pending = ''
    for (const p of parts) {
      pending += p
      // 拉丁缩写（St. / No. 3）后的句号不切：下一段以小写或数字开头就并回去
      if (/\.$/.test(p.trim()) && /\b[A-Z][a-z]?\.$|\bNo\.$/.test(p.trim())) continue
      if (pending.trim()) out.push(pending.trim())
      pending = ''
    }
    if (pending.trim()) out.push(pending.trim())
  }
  return out
}

const isCjkChar = (ch: string) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)
const isHangulChar = (ch: string) => /\p{Script=Hangul}/u.test(ch)
const isLetter = (ch: string) => /\p{L}/u.test(ch)
type Family = 'cjk' | 'hangul' | 'alpha'
const familyOf = (ch: string): Family | null =>
  isCjkChar(ch) ? 'cjk' : isHangulChar(ch) ? 'hangul' : isLetter(ch) ? 'alpha' : null

/**
 * 同一句里不同书写系统大段交替时切开（「韶山广场 Shaoshan Square 소산광장」）。
 * 短的夹杂（中文里的一个英文名、括号里的拼音）不切：少于 4 个字母的段并进前一段。
 */
function splitByScript(sentence: string): string[] {
  const runs: { family: Family | null; text: string }[] = []
  for (const ch of sentence) {
    const f = familyOf(ch)
    const last = runs[runs.length - 1]
    if (last && (f === null || f === last.family || last.family === null)) {
      last.text += ch
      if (last.family === null) last.family = f
    } else runs.push({ family: f, text: ch })
  }
  const letters = (s: string) => [...s].filter(isLetter).length
  const merged: { family: Family | null; text: string }[] = []
  for (const r of runs) {
    const prev = merged[merged.length - 1]
    const minLetters = r.family === 'alpha' ? 8 : 3
    if (prev && (letters(r.text) < minLetters || prev.family === r.family)) prev.text += r.text
    else merged.push({ ...r })
  }
  // 开头那段太短（并不进前一段）就并进后一段
  if (merged.length > 1 && letters(merged[0]?.text ?? '') < 3) {
    const [head, next] = merged
    if (head && next) {
      next.text = head.text + next.text
      merged.shift()
    }
  }
  return merged.map((r) => r.text.trim()).filter(Boolean)
}

/** 常见虚词：拉丁短句（三元组不可靠时）按命中数区分 */
const FUNCTION_WORDS: Record<string, readonly string[]> = {
  en: ['the', 'and', 'is', 'of', 'to', 'in', 'a', 'this', 'it', 'was', 'with', 'for', 'are', 'on'],
  fr: ['le', 'la', 'les', 'et', 'est', 'des', 'du', 'un', 'une', 'en', 'dans', 'qui', 'pour', 'au'],
  de: ['der', 'die', 'das', 'und', 'ist', 'ein', 'eine', 'den', 'mit', 'von', 'zu', 'im', 'sich'],
  es: ['el', 'la', 'los', 'las', 'y', 'es', 'del', 'un', 'una', 'en', 'con', 'por', 'que', 'se'],
  it: ['il', 'la', 'di', 'e', 'è', 'che', 'un', 'una', 'del', 'della', 'per', 'con', 'sono'],
  pt: ['o', 'a', 'os', 'as', 'e', 'é', 'do', 'da', 'um', 'uma', 'em', 'com', 'para', 'que'],
}

function functionWordGuess(text: string, pool: readonly string[]) {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? []
  const scores = pool
    .filter((lang) => FUNCTION_WORDS[lang])
    .map((lang) => {
      const set = new Set(FUNCTION_WORDS[lang])
      return { lang, hits: words.filter((w) => set.has(w)).length }
    })
    .sort((a, b) => b.hits - a.hits)
  const [first, second] = scores
  if (!first || first.hits === 0) return null
  const margin = first.hits - (second?.hits ?? 0)
  return { lang: first.lang, confidence: margin >= 2 ? 0.8 : margin === 1 ? 0.62 : 0.4 }
}

function guess(text: string, enabled: readonly string[]) {
  const g = detectLanguage(text, enabled)
  const letters = [...text].filter((ch) => /\p{Script=Latin}/u.test(ch)).length
  if (letters >= 3 && letters < 60 && (g.reason === 'ngram' || g.lang === null)) {
    const pool = (enabled.length ? enabled : Object.keys(FUNCTION_WORDS)).filter(
      (l) => FUNCTION_WORDS[l],
    )
    const fw = functionWordGuess(text, pool)
    if (fw && (fw.confidence > g.confidence || g.lang === null)) return fw
  }
  return { lang: g.lang, confidence: g.confidence }
}

/**
 * 把一段混排的介绍按语言拆开。`enabled` 为项目启用的语种：拉丁语系只在其中比较；
 * 识别出启用范围以外的语种也照报，标记为需要确认。
 */
export function splitMixedText(text: string, enabled: readonly string[] = []): MixedSplit {
  const normalized = text.normalize('NFC').replace(/\r\n?/g, '\n')
  const raw: MixedSegment[] = []
  for (const piece of splitByMarkers(normalized)) {
    if (piece.lang) {
      raw.push({
        lang: piece.lang,
        text: piece.text.trim(),
        confidence: 1,
        by: 'marker',
        needsReview: enabled.length > 0 && !enabled.includes(piece.lang),
      })
      continue
    }
    for (const s of sentences(piece.text)) {
      for (const part of splitByScript(s)) {
        const g = guess(part, enabled)
        raw.push({
          lang: g.lang,
          text: part,
          confidence: g.confidence,
          by: 'auto',
          needsReview:
            g.lang === null ||
            g.confidence < 0.6 ||
            (enabled.length > 0 && !enabled.includes(g.lang)),
        })
      }
    }
  }
  // 低置信的短段夹在同语种两段之间：归那个语种（「……。Ok。……」）
  for (let i = 1; i < raw.length - 1; i++) {
    const a = raw[i - 1]
    const b = raw[i]
    const c = raw[i + 1]
    if (!a || !b || !c) continue
    if (b.by === 'auto' && b.needsReview && a.lang && a.lang === c.lang && b.text.length < 40) {
      b.lang = a.lang
      b.confidence = Math.min(a.confidence, c.confidence, 0.7)
      b.needsReview = false
    }
  }
  // 相邻同语种合并：原文换行处保留为段落
  const segments: MixedSegment[] = []
  for (const seg of raw) {
    const prev = segments[segments.length - 1]
    if (
      prev &&
      prev.lang === seg.lang &&
      prev.by === seg.by &&
      !prev.needsReview &&
      !seg.needsReview
    ) {
      const joiner = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(prev.text)
        ? ''
        : ' '
      prev.text = `${prev.text}${joiner}${seg.text}`
      prev.confidence = Math.min(prev.confidence, seg.confidence)
    } else segments.push({ ...seg })
  }
  return { segments, byLang: groupByLang(segments) }
}

/** 预览里改了归属之后重新按语种合并 */
export function groupByLang(segments: readonly Pick<MixedSegment, 'lang' | 'text'>[]) {
  const out: Record<string, string> = {}
  for (const s of segments) {
    if (!s.lang || !s.text.trim()) continue
    out[s.lang] = out[s.lang] ? `${out[s.lang]}\n\n${s.text.trim()}` : s.text.trim()
  }
  return out
}

/** 语种中文名：先查目录，再用浏览器 / Node 自带的 Intl 名称，最后原样返回代码 */
export function languageNameZh(lang: string): string {
  const hit = LANGUAGE_CATALOG.find((l) => l.lang === lang)
  if (hit) return hit.zhName
  try {
    return new Intl.DisplayNames(['zh-Hans'], { type: 'language' }).of(lang) ?? lang
  } catch {
    return lang
  }
}
