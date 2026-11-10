/**
 * 多语言内容的纯函数（多语言与语音 §2.2、§3.3、§3.4、§7.2、§7.3）：内容规范化、列名映射、点位匹配规范化、
 * 模糊相似度、术语占位保护、朗读时长估算、内容质检规则。后台、服务端共用，不依赖 Node。
 */
import { normalizeLangTag } from './lang.js'

/** 内容规范化：NFC、统一换行、去首尾空白、连续空行压成一个。不做全半角转换（会改变内容） */
export function normalizeContent(text: string | null | undefined): string {
  if (!text) return ''
  return text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\u3000]+$/u, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 内容哈希的输入：四个字段规范化后以 U+001F 连接（服务端与迁移 SQL 用同一规则取 SHA-256） */
export function contentHashInput(t: {
  title?: string | null
  summary?: string | null
  body?: string | null
  script?: string | null
}): string {
  return [t.title, t.summary, t.body, t.script].map(normalizeContent).join('\u001f')
}

/** 朗读稿：讲解稿为空时取正文 */
export function scriptSource(t: { body?: string | null; script?: string | null }): string {
  const script = normalizeContent(t.script)
  return script || normalizeContent(t.body)
}

// ───────────────────────── 导入认值清洗 ─────────────────────────

/** 去零宽与控制字符（保留换行/制表：名称清洗会把它们折成空格，正文要保住段落） */
function stripZeroWidthAndControls(text: string): string {
  let out = ''
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number
    const bad =
      cp <= 0x08 ||
      cp === 0x0b ||
      cp === 0x0c ||
      (cp >= 0x0e && cp <= 0x1f) ||
      (cp >= 0x7f && cp <= 0x9f) ||
      (cp >= 0x200b && cp <= 0x200f) ||
      (cp >= 0x202a && cp <= 0x202e) ||
      cp === 0x2060 ||
      cp === 0xfeff
    if (!bad) out += ch
  }
  return out
}

/**
 * 名称类清洗（导入的名称、别名、类型）：NFKC（全角字母数字转半角、兼容字转统一字）、
 * 去零宽与控制字符、空白合并成一个空格、去首尾空白；部首区（U+2E80–U+2FDF）再逐字
 * 查 RADICAL_UNIFIED 表转统一汉字——部首补充区多数字没有 NFKC 分解，光靠 NFKC 转不动
 * （如 ⻓廊 不转成长廊，匹配/别名索引都会对不上）；表中没有的 ⺀、⺚ 保留原字。
 */
export function cleanImportName(text: string | null | undefined): string {
  if (!text) return ''
  const cleaned = stripZeroWidthAndControls(text.normalize('NFKC')).replace(/\s+/g, ' ').trim()
  let out = ''
  for (const ch of cleaned) {
    const cp = ch.codePointAt(0) as number
    out += cp >= 0x2e80 && cp <= 0x2fdf ? (RADICAL_UNIFIED.get(ch) ?? ch) : ch
  }
  return out
}

/**
 * 部首区 → 统一汉字映射表（U+2E80–U+2FDF）。来源：Unicode 的 EquivalentUnifiedIdeograph
 * 数据与康熙部首的 NFKC 兼容分解（两批数据零冲突，合并取并集），共 328 条，覆盖两区
 * 全部已分配字。两串按码点一一对应（源串按码位升序）。U+2E80（⺀）与 U+2E9A（⺚）
 * 在 Unicode 里没有对应的统一汉字，不在表中，清洗时保留原字。
 */
const RADICAL_FROM =
  '⺁⺂⺃⺄⺅⺆⺇⺈⺉⺊⺋⺌⺍⺎⺏⺐⺑⺒⺓⺔⺕⺖⺗⺘⺙⺛⺜⺝⺞⺟⺠⺡⺢⺣⺤⺥⺦⺧' +
  '⺨⺩⺪⺫⺬⺭⺮⺯⺰⺱⺲⺳⺴⺵⺶⺷⺸⺹⺺⺻⺼⺽⺾⺿⻀⻁⻂⻃⻄⻅⻆⻇⻈⻉⻊⻋⻌⻍' +
  '⻎⻏⻐⻑⻒⻓⻔⻕⻖⻗⻘⻙⻚⻛⻜⻝⻞⻟⻠⻡⻢⻣⻤⻥⻦⻧⻨⻩⻪⻫⻬⻭⻮⻯⻰⻱⻲⻳' +
  '⼀⼁⼂⼃⼄⼅⼆⼇⼈⼉⼊⼋⼌⼍⼎⼏⼐⼑⼒⼓⼔⼕⼖⼗⼘⼙⼚⼛⼜⼝⼞⼟⼠⼡⼢⼣⼤⼥' +
  '⼦⼧⼨⼩⼪⼫⼬⼭⼮⼯⼰⼱⼲⼳⼴⼵⼶⼷⼸⼹⼺⼻⼼⼽⼾⼿⽀⽁⽂⽃⽄⽅⽆⽇⽈⽉⽊⽋' +
  '⽌⽍⽎⽏⽐⽑⽒⽓⽔⽕⽖⽗⽘⽙⽚⽛⽜⽝⽞⽟⽠⽡⽢⽣⽤⽥⽦⽧⽨⽩⽪⽫⽬⽭⽮⽯⽰⽱' +
  '⽲⽳⽴⽵⽶⽷⽸⽹⽺⽻⽼⽽⽾⽿⾀⾁⾂⾃⾄⾅⾆⾇⾈⾉⾊⾋⾌⾍⾎⾏⾐⾑⾒⾓⾔⾕⾖⾗' +
  '⾘⾙⾚⾛⾜⾝⾞⾟⾠⾡⾢⾣⾤⾥⾦⾧⾨⾩⾪⾫⾬⾭⾮⾯⾰⾱⾲⾳⾴⾵⾶⾷⾸⾹⾺⾻⾼⾽' +
  '⾾⾿⿀⿁⿂⿃⿄⿅⿆⿇⿈⿉⿊⿋⿌⿍⿎⿏⿐⿑⿒⿓⿔⿕'
const RADICAL_TO =
  '厂乛乚乙亻冂𠘨刀刂卜㔾小尐兀尣尢𡯂巳幺彑𫜹忄心扌攵旡日月歺母民氵氺灬爫爬丬牛' +
  '犭王𤴔目示礻𥫗糹纟罓罒㓁冗𦉫羊𦍌𦍋耂肀聿肉𦥑艹艺艻虎衤覀西见角𧢲讠贝𧾷车辶辷' +
  '辸邑钅長镸长门𨸏阝雨青韦页风飞食𩙿飠饣𩠐马骨鬼鱼鸟卤麦黄黾斉齐歯齿竜龙龜亀龟' +
  '一丨丶丿乙亅二亠人儿入八冂冖冫几凵刀力勹匕匚匸十卜卩厂厶又口囗土士夂夊夕大女' +
  '子宀寸小尢尸屮山巛工己巾干幺广廴廾弋弓彐彡彳心戈戶手支攴文斗斤方无日曰月木欠' +
  '止歹殳毋比毛氏气水火爪父爻爿片牙牛犬玄玉瓜瓦甘生用田疋疒癶白皮皿目矛矢石示禸' +
  '禾穴立竹米糸缶网羊羽老而耒耳聿肉臣自至臼舌舛舟艮色艸虍虫血行衣襾見角言谷豆豕' +
  '豸貝赤走足身車辛辰辵邑酉釆里金長門阜隶隹雨靑非面革韋韭音頁風飛食首香馬骨高髟' +
  '鬥鬯鬲鬼魚鳥鹵鹿麥麻黃黍黑黹黽鼎鼓鼠鼻齊齒龍龜龠'
const RADICAL_FROM_CHARS = [...RADICAL_FROM]
const RADICAL_TO_CHARS = [...RADICAL_TO]
const RADICAL_UNIFIED: ReadonlyMap<string, string> = new Map(
  RADICAL_FROM_CHARS.map((ch, i) => [ch, RADICAL_TO_CHARS[i] as string] as const),
)

/**
 * 正文清洗：只做定向映射，不做整体 NFKC（整体转会把中文标点改成半角）。
 * 部首区（U+2E80–U+2FDF）逐字查 RADICAL_UNIFIED 表转统一汉字（部首补充区多数字
 * 没有 NFKC 分解、靠查表才转得动；表中没有的 ⺀、⺚ 无对应统一字，保留原字）、
 * 兼容汉字（U+F900–U+FAFF）走 NFKC 逐字转统一汉字、
 * 全角字母数字（U+FF10–U+FF19 / U+FF21–U+FF3A / U+FF41–U+FF5A）转半角、去零宽字符；
 * 其余字符（包括中文标点）原样保留。
 */
export function cleanImportBody(text: string | null | undefined): string {
  if (!text) return ''
  let out = ''
  for (const ch of stripZeroWidthAndControls(text)) {
    const cp = ch.codePointAt(0) as number
    if (cp >= 0x2e80 && cp <= 0x2fdf) {
      out += RADICAL_UNIFIED.get(ch) ?? ch
    } else if (cp >= 0xf900 && cp <= 0xfaff) {
      out += ch.normalize('NFKC')
    } else if (
      (cp >= 0xff10 && cp <= 0xff19) ||
      (cp >= 0xff21 && cp <= 0xff3a) ||
      (cp >= 0xff41 && cp <= 0xff5a)
    ) {
      out += String.fromCodePoint(cp - 0xfee0)
    } else out += ch
  }
  return out
}

/**
 * 简介自动摘取：正文第一段压平空白后，优先在 maxChars 内最后一个句末收尾；没有句末就硬截并加省略号。
 * 保存时简介为空才摘，摘完就是普通字段值，管理员可改。
 */
export function deriveSummary(body: string | null | undefined, maxChars = 120): string {
  const first = (normalizeContent(body) || '')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .find((p) => p.length > 0)
  if (!first) return ''
  if (first.length <= maxChars) return first
  const window = first.slice(0, maxChars)
  const ends = ['。', '！', '？', '.', '!', '?', '；', ';']
  let cut = -1
  for (const e of ends) cut = Math.max(cut, window.lastIndexOf(e))
  if (cut >= Math.floor(maxChars * 0.4)) return window.slice(0, cut + 1)
  return `${window}…`
}

/**
 * 屏上放不下时缩短显示：与摘取同规则（句末优先），只影响显示、不改存量文本。
 * 终端列表/卡片上的简介用它，详情页给全文。
 */
export function fitDisplayText(text: string | null | undefined, maxChars: number): string {
  const flat = (normalizeContent(text) || '').replace(/\s+/g, ' ').trim()
  if (flat.length <= maxChars) return flat
  return deriveSummary(flat, maxChars)
}

// ───────────────────────── 列名映射 ─────────────────────────

export type ImportField =
  | 'code'
  | 'title'
  | 'summary'
  | 'body'
  | 'script'
  | 'lang'
  | 'alias'
  | 'type'

const FIELD_SYNONYMS: Record<ImportField, string[]> = {
  code: ['编号', '点位编号', '序号', 'id', 'no', 'code', '点位代码', '编码'],
  title: [
    '名称',
    '点位名称',
    '景点名称',
    '景点名',
    '地点名称',
    '地点名',
    '标题',
    'name',
    'title',
    'poi',
    '名字',
  ],
  summary: ['简介', '摘要', '短介绍', '概述', 'summary', 'brief', 'shortdescription'],
  body: [
    '正文',
    '介绍',
    '详细介绍',
    '详细说明',
    '景点介绍',
    '详情',
    '内容',
    'description',
    'content',
    'body',
    'intro',
    'introduction',
  ],
  script: [
    '讲解词',
    '讲解稿',
    '解说词',
    '导览词',
    '讲解文本',
    'script',
    'narration',
    'audiotext',
    'commentary',
  ],
  lang: ['语种', '语言', 'lang', 'language', 'locale'],
  alias: ['别名', '又名', '俗称', 'alias', 'aka'],
  type: ['类型', '分类', '类别', '点位类型', '点位分类', 'type', 'category', 'kind'],
}

/** 表头里的语种写法 → 内容语种 */
const LANG_MARKERS: [string, string][] = [
  ['简体中文', 'zh-Hans'],
  ['繁体中文', 'zh-Hant'],
  ['繁體中文', 'zh-Hant'],
  ['简体', 'zh-Hans'],
  ['繁体', 'zh-Hant'],
  ['繁體', 'zh-Hant'],
  ['中文', 'zh-Hans'],
  ['汉语', 'zh-Hans'],
  ['英文', 'en'],
  ['英语', 'en'],
  ['日文', 'ja'],
  ['日语', 'ja'],
  ['韩文', 'ko'],
  ['韩语', 'ko'],
  ['法文', 'fr'],
  ['法语', 'fr'],
  ['德文', 'de'],
  ['德语', 'de'],
  ['西班牙语', 'es'],
  ['西语', 'es'],
  ['俄文', 'ru'],
  ['俄语', 'ru'],
  ['日本語', 'ja'],
  ['한국어', 'ko'],
  ['english', 'en'],
  ['japanese', 'ja'],
  ['korean', 'ko'],
  ['chinese', 'zh-Hans'],
  ['français', 'fr'],
  ['french', 'fr'],
  ['deutsch', 'de'],
  ['german', 'de'],
  ['español', 'es'],
  ['spanish', 'es'],
  ['русский', 'ru'],
  ['russian', 'ru'],
]
/** 单字缩写（只在前后缀位置认：「简介-韩」「英文名称」已被上表覆盖） */
const SHORT_MARKERS: Record<string, string> = {
  中: 'zh-Hans',
  英: 'en',
  日: 'ja',
  韩: 'ko',
  法: 'fr',
  德: 'de',
  俄: 'ru',
}

/** 匹配用的宽松形式：NFKC、小写、去空白与常见标点 */
export function looseKey(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_\-—–·.,，。:：;；/\\|()（）[\]【】{}<>《》"'“”‘’!?！？]/gu, '')
}

export interface HeaderGuess {
  field: ImportField | null
  lang: string | null
}

const median = (xs: number[]): number => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)] as number
}

/**
 * 没有表头时按内容认列（批量导入 D2）：看每列的值长什么样——
 * 语种词列 → lang；短而唯一的编码列 → code；取值明显重复而短的列 → type（类型，最多一列）；
 * 其余文本列按中位长度分：最短的是名称 title、最长的是介绍 body、中间的是简介 summary。
 * 认不出的返回 null（忽略）。纯启发式，认错了用户可在对列步改，改过的映射会被记住。
 */
export function inferColumnsByContent(
  columns: readonly (readonly string[])[],
): (ImportField | null)[] {
  const stats = columns.map((cells) => {
    const values = cells.map((c) => (c ?? '').trim()).filter(Boolean)
    const distinct = new Set(values).size
    return {
      values,
      distinct,
      medianLen: median(values.map((v) => [...v].length)),
      langHits: values.filter((v) => langCellValue(v)).length,
    }
  })
  const out: (ImportField | null)[] = columns.map(() => null)
  stats.forEach((s, i) => {
    if (!s.values.length) return
    if (s.langHits / s.values.length >= 0.7) out[i] = 'lang'
  })
  stats.forEach((s, i) => {
    if (out[i] || !s.values.length) return
    const codeLike =
      s.values.filter((v) => /^[\p{L}\d][\w-]*$/u.test(v) && [...v].length <= 20).length /
      s.values.length
    if (codeLike >= 0.8 && s.distinct / s.values.length >= 0.8) out[i] = 'code'
  })
  // 类型列只认「取值明显重复的短列」：全是不同值的短列多半是名称，不能因为行数少就判类型
  // （小表里名称列曾被误判成类型，导致标题全空、还多出一列类型）。且全表最多一列类型，
  // 多列都像时取重复程度最高的一列，其余留给下面的文本列逻辑。
  const typeCandidates: number[] = []
  stats.forEach((s, i) => {
    if (out[i] || !s.values.length) return
    const ratio = s.distinct / s.values.length
    const shortSet =
      s.distinct <= 12 &&
      s.values.every((v) => [...v].length <= 10 && !/[。！？.!?\n]/.test(v)) &&
      s.distinct < s.values.length &&
      ratio <= 0.7
    if (shortSet) typeCandidates.push(i)
  })
  if (typeCandidates.length) {
    typeCandidates.sort((a, b) => {
      const sa = stats[a] as (typeof stats)[number]
      const sb = stats[b] as (typeof stats)[number]
      return (
        sa.distinct / sa.values.length - sb.distinct / sb.values.length ||
        sa.medianLen - sb.medianLen ||
        a - b
      )
    })
    out[typeCandidates[0] as number] = 'type'
  }
  const textCols = stats
    .map((s, i) => ({ i, medianLen: s.medianLen, n: s.values.length }))
    .filter((c) => !out[c.i] && c.n > 0)
    .sort((a, b) => a.medianLen - b.medianLen)
  if (textCols.length === 1) {
    const c = textCols[0] as { i: number; medianLen: number }
    out[c.i] = c.medianLen <= 40 ? 'title' : 'body'
  } else if (textCols.length >= 2) {
    const first = textCols[0] as { i: number }
    const last = textCols[textCols.length - 1] as { i: number }
    out[first.i] = 'title'
    out[last.i] = 'body'
    if (textCols.length >= 3) {
      const mid = textCols[1] as { i: number }
      out[mid.i] = 'summary'
    }
  }
  return out
}

/** 解析一个表头：字段 + 语种标记（前缀、后缀、括号内都认） */
export function parseHeader(header: string): HeaderGuess {
  const raw = header.normalize('NFKC').trim()
  if (!raw) return { field: null, lang: null }
  const whole = markerLang(raw)
  if (whole) return { field: 'body', lang: whole }
  let lang: string | null = null
  let rest = raw
  // 括号里的代码或语种名：介绍(EN)、Intro (ja)、名称（日文）
  const paren = raw.match(/[(（[【]\s*([^)）\]】]+?)\s*[)）\]】]/u)
  if (paren?.[1]) {
    const inner = paren[1]
    lang = markerLang(inner) ?? normalizeCode(inner)
    if (lang) rest = raw.replace(paren[0], '')
  }
  let key = looseKey(rest)
  if (!lang) {
    for (const [marker, value] of LANG_MARKERS) {
      const m = looseKey(marker)
      if (key.includes(m) && key !== m) {
        lang = value
        key = key.replace(m, '')
        break
      }
    }
  }
  if (!lang) {
    // 下划线或连字符分隔的代码后缀 / 前缀：Intro_ja、EN-Title、title_zh-TW
    const parts = rest.split(/[\s_-]+/).filter(Boolean)
    if (parts.length >= 2) {
      const tail = normalizeCode(parts.slice(-1)[0] as string)
      const tail2 = parts.length >= 3 ? normalizeCode(parts.slice(-2).join('-')) : null
      const head = normalizeCode(parts[0] as string)
      if (tail2) {
        lang = tail2
        key = looseKey(parts.slice(0, -2).join(''))
      } else if (tail) {
        lang = tail
        key = looseKey(parts.slice(0, -1).join(''))
      } else if (head) {
        lang = head
        key = looseKey(parts.slice(1).join(''))
      }
    }
  }
  if (!lang && key.length >= 2) {
    // 单字前后缀：「简介韩」「英名称」
    const first = key[0] as string
    const last = key.slice(-1)
    if (SHORT_MARKERS[last] && fieldOf(key.slice(0, -1))) {
      lang = SHORT_MARKERS[last] as string
      key = key.slice(0, -1)
    } else if (SHORT_MARKERS[first] && fieldOf(key.slice(1))) {
      lang = SHORT_MARKERS[first] as string
      key = key.slice(1)
    }
  }
  // 「英文名称」去掉语种后剩「名称」；只写了语种的表头（「English」）按正文处理
  const field = fieldOf(key) ?? (lang && !key ? 'body' : null)
  return { field, lang }
}

function markerLang(text: string): string | null {
  const key = looseKey(text)
  for (const [marker, value] of LANG_MARKERS) if (looseKey(marker) === key) return value
  return null
}

function normalizeCode(text: string): string | null {
  const t = text.trim()
  if (!/^[A-Za-z]{2,3}([-_][A-Za-z]{2,4})?$/.test(t)) return null
  const known = new Set([
    'zh',
    'en',
    'ja',
    'ko',
    'fr',
    'de',
    'es',
    'ru',
    'pt',
    'it',
    'th',
    'vi',
    'ar',
    'uk',
  ])
  const primary = t.slice(0, 2).toLowerCase()
  if (!known.has(primary)) return null
  const tag = normalizeLangTag(t)
  if (!tag) return null
  return tag.startsWith('zh') ? tag : (tag.split('-')[0] ?? null)
}

function fieldOf(key: string): ImportField | null {
  if (!key) return null
  for (const [field, words] of Object.entries(FIELD_SYNONYMS) as [ImportField, string[]][]) {
    if (words.some((w) => looseKey(w) === key)) return field
  }
  // 「景点详细介绍」「点位名称（中）」这类较长写法：包含即算（只认长度 ≥ 2 的同义词）
  for (const [field, words] of Object.entries(FIELD_SYNONYMS) as [ImportField, string[]][]) {
    if (words.some((w) => looseKey(w).length >= 2 && key.endsWith(looseKey(w)))) return field
  }
  return null
}

/** 工作表名是否是语种（分表排法）：「英文」「日本語」「Korean」「en」 */
export function sheetLang(name: string): string | null {
  return markerLang(name) ?? normalizeCode(name)
}

/** 语种列里的值（长表）：zh / 中文 / English / ja-JP …… */
export function langCellValue(value: string): string | null {
  return markerLang(value) ?? normalizeCode(value)
}

// ───────────────────────── 点位匹配 ─────────────────────────

/**
 * 匹配用规范化（不改内容）：NFKC、去空白与标点、去括号内补充说明、英文小写、去「景区 / 景点」后缀。
 * 简繁折叠由调用方传入单字映射（服务端用 OpenCC 表）。
 */
export function matchKey(text: string, fold?: (ch: string) => string): string {
  let t = text.normalize('NFKC').replace(/[(（][^)）]*[)）]/gu, '')
  t = looseKey(t).replace(/(景区|景点)$/u, '')
  return fold ? [...t].map(fold).join('') : t
}

/** 字符二元组 Dice 相似度（0–1）；单字时退回相等比较 */
export function diceSimilarity(a: string, b: string): number {
  if (a === b) return 1
  const ca = [...a]
  const cb = [...b]
  if (ca.length < 2 || cb.length < 2) return 0
  const grams = (chars: string[]) => {
    const map = new Map<string, number>()
    for (let i = 0; i < chars.length - 1; i++) {
      const g = `${chars[i]}${chars[i + 1]}`
      map.set(g, (map.get(g) ?? 0) + 1)
    }
    return map
  }
  const ga = grams(ca)
  const gb = grams(cb)
  let overlap = 0
  for (const [g, n] of ga) overlap += Math.min(n, gb.get(g) ?? 0)
  return (2 * overlap) / (ca.length - 1 + (cb.length - 1))
}

/** 编辑距离（按码点） */
export function editDistance(a: string, b: string): number {
  const x = [...a]
  const y = [...b]
  const prev = Array.from({ length: y.length + 1 }, (_, i) => i)
  for (let i = 1; i <= x.length; i++) {
    let diag = prev[0] as number
    prev[0] = i
    for (let j = 1; j <= y.length; j++) {
      const tmp = prev[j] as number
      prev[j] = Math.min(
        (prev[j] as number) + 1,
        (prev[j - 1] as number) + 1,
        diag + (x[i - 1] === y[j - 1] ? 0 : 1),
      )
      diag = tmp
    }
  }
  return prev[y.length] as number
}

function isSubsequence(small: string, big: string): boolean {
  const s = [...small]
  let i = 0
  for (const ch of big) if (ch === s[i]) i += 1
  return i === s.length
}

const CN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}
const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 }

function parseCnNumber(seq: string): number | null {
  if (!seq) return null
  let result = 0
  let current = 0
  let seen = false
  for (const ch of seq) {
    if (ch in CN_DIGITS) {
      current = CN_DIGITS[ch] as number
      seen = true
    } else if (ch in CN_UNITS) {
      const unit = CN_UNITS[ch] as number
      result += (seen && current !== 0 ? current : 1) * unit
      current = 0
      seen = true
    } else return null
  }
  return seen ? result + current : null
}

/** 名称里的数字（阿拉伯数字与中文数字都认，「六号」与「6号」记同一个数） */
function extractNameNumbers(text: string): Set<number> {
  const out = new Set<number>()
  for (const m of text.matchAll(/\d+/g)) out.add(Number(m[0]))
  for (const m of text.matchAll(/[零〇一二两三四五六七八九十百千万]+/g)) {
    const n = parseCnNumber(m[0])
    if (n !== null) out.add(n)
  }
  return out
}

const DIRECTION_SUFFIXES = '区门口侧岸馆厅部楼层台站场园桥亭洞室停入出'
const DIRECTION_CHARS = '东南西北中'

/**
 * 名称里的方位词。单字方位在三处算数：
 * ① 名称开头（「东停车场」「南入口」——开头方位不同就是不同点位）；
 * ② 序号旁（紧挨着数字或「号」字：「1号东门」「东1门」「3号西出口」）；
 * ③ 后接方位后缀（「北区」「东门」一类；用后缀表是为了避免误伤地名用字，
 * 「停车场」的停、「入口」的入、「出口」的出都已入表）。
 * 复合方位（东北/东南/西北/西南）出现即算。
 */
function extractNameDirections(text: string): Set<string> {
  const out = new Set<string>()
  for (const compound of ['东北', '东南', '西北', '西南'])
    if (text.includes(compound)) out.add(compound)
  const chars = [...text]
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] as string
    if (!DIRECTION_CHARS.includes(ch)) continue
    const prev = chars[i - 1]
    const next = chars[i + 1]
    const atStart = i === 0 && chars.length > 1
    const byNumber =
      (prev !== undefined && /[\d零〇一二两三四五六七八九十号]/u.test(prev)) ||
      (next !== undefined && /\d/u.test(next))
    const withSuffix = next !== undefined && DIRECTION_SUFFIXES.includes(next)
    if (atStart || byNumber || withSuffix) out.add(ch)
  }
  return out
}

/**
 * 区分性成分冲突：两边都有数字（序号）且不同、或两边都有方位且不同，就不是同一个点位——
 * 「六号卫生间」不是「三号卫生间」，「南区卫生间」也不是「北区卫生间」，哪怕其余字全同。
 * 方位含名称开头与序号旁的位置（见 extractNameDirections）：「西停车场」与「东停车场」、
 * 「南入口」与「北入口」同理。只有一边有时不算冲突（「卫生间」与「北区卫生间」仍可能是同一个）。
 */
export function hasConflictingQualifier(a: string, b: string): boolean {
  const na = extractNameNumbers(a)
  const nb = extractNameNumbers(b)
  if (na.size && nb.size && ![...na].some((n) => nb.has(n))) return true
  const da = extractNameDirections(a)
  const db = extractNameDirections(b)
  if (da.size && db.size && ![...da].some((d) => db.has(d))) return true
  return false
}

/** 模糊相似度：Dice 与编辑距离各占一半（0–1）；数字/方位冲突的名字压到候选阈值以下 */
export function fuzzyScore(a: string, b: string): number {
  if (!a || !b) return 0
  const len = Math.max([...a].length, [...b].length)
  const edit = 1 - editDistance(a, b) / len
  let score = (diceSimilarity(a, b) + edit) / 2
  // 一个按顺序包含另一个的全部字（「游客中心」与「游客服务中心」）：至少进候选，交给人确认
  const short = Math.min([...a].length, [...b].length)
  if (short >= 2 && (isSubsequence(a, b) || isSubsequence(b, a)))
    score = Math.max(score, 0.6 + (0.3 * short) / len)
  if (hasConflictingQualifier(a, b)) score = Math.min(score, 0.5)
  return Math.round(score * 1000) / 1000
}

/** 匹配阈值（初始值，用真实表样本校准）：唯一候选 ≥ 0.92 自动；0.60–0.92 进冲突；< 0.60 未匹配 */
export const MATCH_AUTO = 0.92
export const MATCH_MIN = 0.6

// ───────────────────────── 术语与朗读 ─────────────────────────

export interface GlossaryRule {
  term: string
  mode: 'keep' | 'fixed' | 'forbid'
  translation?: string | null
  caseSensitive?: boolean
}

/**
 * 术语占位保护（§7.1）：翻译前把术语换成 ⟦T0⟧、⟦T1⟧……，翻译后按固定译法（keep 保留原文）还原。
 * 不依赖翻译服务「听话」：占位符是任何翻译服务都会原样保留的符号串。
 */
export function protectTerms(text: string, rules: readonly GlossaryRule[]) {
  const slots: string[] = []
  let out = text
  const ordered = [...rules]
    .filter((r) => r.mode !== 'forbid' && r.term)
    .sort((a, b) => b.term.length - a.term.length)
  for (const rule of ordered) {
    const flags = rule.caseSensitive ? 'g' : 'gi'
    const re = new RegExp(rule.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags)
    out = out.replace(re, (match) => {
      slots.push(rule.mode === 'fixed' && rule.translation ? rule.translation : match)
      return `⟦T${slots.length - 1}⟧`
    })
  }
  return {
    text: out,
    restore: (translated: string) =>
      translated.replace(/⟦\s*T(\d+)\s*⟧/g, (m, i: string) => slots[Number(i)] ?? m),
  }
}

/** 朗读语速系数（初始值，用已生成音频的实际时长回归校准）：中日韩按字、字母文字按词 */
const READ_RATE: Record<string, { per: 'char' | 'word'; perMinute: number }> = {
  'zh-Hans': { per: 'char', perMinute: 250 },
  'zh-Hant': { per: 'char', perMinute: 250 },
  ja: { per: 'char', perMinute: 330 },
  ko: { per: 'char', perMinute: 280 },
}

/** 计数：中日韩按字（不计空白与标点），其余按词 */
export function countUnits(text: string, lang: string): { count: number; unit: '字' | '词' } {
  const t = normalizeContent(text)
  if (READ_RATE[lang]?.per === 'char') {
    return { count: [...t].filter((c) => /[\p{L}\p{N}]/u.test(c)).length, unit: '字' }
  }
  return { count: t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length, unit: '词' }
}

/** 朗读时长估算（毫秒） */
export function estimateReadMs(text: string, lang: string): number {
  const { count } = countUnits(text, lang)
  const rate = READ_RATE[lang]?.perMinute ?? 150
  return Math.round((count / rate) * 60_000)
}

// ───────────────────────── 内容质检（无模型档） ─────────────────────────

export type QualityRule =
  | 'empty'
  | 'too_long'
  | 'whitespace'
  | 'duplicate'
  | 'punctuation'
  | 'read_time'
  | 'residual_source'
  | 'forbidden_term'
  | 'missing_script'

export interface QualityIssue {
  rule: QualityRule
  level: 'error' | 'warning'
  field: 'title' | 'summary' | 'body' | 'script'
  message: string
}

/** 字段上限（初始值，项目可调）：中日韩按字、字母文字按词 */
export const QUALITY_LIMITS = {
  title: { cjk: 30, words: 12 },
  summary: { cjk: 120, words: 60 },
  body: { cjk: 2000, words: 900 },
  script: { cjk: 1500, words: 700 },
  /** 讲解稿朗读时长上限（毫秒） */
  readMs: 180_000,
}

const CJK = new Set(['zh-Hans', 'zh-Hant', 'ja', 'ko'])

/** 内容质检：长度、空白、重复、标点、朗读时长、残留原文、禁用写法、缺讲解稿 */
export function checkQuality(
  t: {
    lang: string
    title: string
    summary?: string | null
    body?: string | null
    script?: string | null
  },
  options: {
    forbidden?: readonly string[]
    siblings?: readonly { lang: string; body?: string | null }[]
  } = {},
): QualityIssue[] {
  const issues: QualityIssue[] = []
  const fields = ['title', 'summary', 'body', 'script'] as const
  const cjk = CJK.has(t.lang)
  for (const field of fields) {
    const raw = (t[field] ?? '') as string
    if (!raw) continue
    if (raw !== raw.trim() || /[ \t]{2,}|\u3000{2,}/u.test(raw))
      issues.push({ rule: 'whitespace', level: 'warning', field, message: '首尾或中间有多余空白' })
    const { count } = countUnits(raw, t.lang)
    const limit = cjk ? QUALITY_LIMITS[field].cjk : QUALITY_LIMITS[field].words
    if (count > limit)
      issues.push({
        rule: 'too_long',
        level: 'warning',
        field,
        message: `${count} ${cjk ? '字' : '词'}，超过建议上限 ${limit}`,
      })
    if (/([。！？!?.,，、])\1{1,}/u.test(raw.replace(/\.\.\./g, '')) || /[，,][。.]/u.test(raw))
      issues.push({ rule: 'punctuation', level: 'warning', field, message: '有重复或连用的标点' })
    if (cjk && t.lang !== 'ko' && /[\u4e00-\u9fff][,.!?;:](?!\d)/u.test(raw))
      issues.push({ rule: 'punctuation', level: 'warning', field, message: '中日文里夹了半角标点' })
    const sentences = raw
      .split(/[。！？!?.\n]+/u)
      .map((s) => s.trim())
      .filter((s) => [...s].length >= 6)
    const seen = new Set<string>()
    for (const s of sentences) {
      if (seen.has(s)) {
        issues.push({
          rule: 'duplicate',
          level: 'warning',
          field,
          message: `句子重复：「${s.slice(0, 20)}」`,
        })
        break
      }
      seen.add(s)
    }
    for (const word of options.forbidden ?? [])
      if (word && raw.includes(word))
        issues.push({
          rule: 'forbidden_term',
          level: 'error',
          field,
          message: `出现禁用写法「${word}」`,
        })
    if (!cjk && /[\u4e00-\u9fff]/u.test(raw))
      issues.push({
        rule: 'residual_source',
        level: 'warning',
        field,
        message: '外文稿里有汉字残留',
      })
  }
  if (!t.title.trim())
    issues.push({ rule: 'empty', level: 'error', field: 'title', message: '标题为空' })
  const script = scriptSource(t)
  if (!normalizeContent(t.script) && normalizeContent(t.body))
    issues.push({
      rule: 'missing_script',
      level: 'warning',
      field: 'script',
      message: '没有讲解稿，朗读时会用正文',
    })
  if (script) {
    const ms = estimateReadMs(script, t.lang)
    if (ms > QUALITY_LIMITS.readMs)
      issues.push({
        rule: 'read_time',
        level: 'warning',
        field: 'script',
        message: `朗读约 ${Math.round(ms / 1000)} 秒，超过 ${QUALITY_LIMITS.readMs / 1000} 秒`,
      })
  }
  return issues
}
