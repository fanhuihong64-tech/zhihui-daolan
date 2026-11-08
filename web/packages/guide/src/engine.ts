/**
 * 导览问答引擎（规则版，不依赖模型）。终端体验设计 §8.3 的本地意图：
 *
 * | 意图 | 判定 | 动作 |
 * |---|---|---|
 * | facility 找设施 | 类别词（厕所、出入口、售票、餐饮…） | 同类点位按路网距离排序，取最近 3 个，路线到第一个 |
 * | goto 去某地 | 点位名 / 别名 / 拼音 / 同音字模糊匹配 | 出路线 |
 * | hours 开放时间 · intro 介绍 · knowledge 其他 | 提示词或没认出地点 | 知识库检索（地点认出时优先该点位的条目） |
 * | handoff 转人工 | 人工、工作人员… | 引导到游客中心 |
 * | unknown 兜底 | 检索也没有像样的结果 | 「我还回答不了」+ 游客中心路线 |
 *
 * 无障碍提示词（轮椅、婴儿车…）不单独成意图，只让路线改走无台阶。
 * 大模型适配位（llm）接入后只改写回答文字，点位、路线、来源仍以规则结果为准（融合，不替换）。
 */
import {
  formatWalkMinutes,
  type PathResult,
  planRoute,
  type RouteGraph,
  type RouteOptions,
  type RouteScale,
} from '@zhijing/core'
import { type HighlightSegment, segmentsText } from './bm25.js'
import {
  CUES,
  type CueKey,
  FACILITIES,
  type FacilityDef,
  type FacilityKey,
  fill,
  SUGGESTIONS,
  TEMPLATES,
} from './lexicon.js'
import {
  editDistance,
  GUIDE_LANGS,
  type GuideLang,
  guessLang,
  matchUnits,
  normalizeText,
  searchTokens,
  type Unit,
} from './text.js'

export interface GuidePoi {
  id: string
  /** 各语种显示名；至少有一种 */
  names: Partial<Record<GuideLang, string>>
  /** 检索别名（任意语种） */
  aliases?: readonly string[]
  /** 点位与其类型的图标（ic_poi_*），用来判断设施类别 */
  icons?: readonly string[]
  /** 点位类型名（任意语种），图标没设时按它判断类别 */
  typeNames?: readonly string[]
  x: number
  y: number
}

export interface GuideNetwork {
  graph: RouteGraph
  scale: RouteScale
  walkSpeed?: number
  accessibleSpeed?: number
  stairsPenalty?: number
}

/** 「您在这里」：设备位（挂接在路网上的节点即出发点） */
export interface GuideHere {
  slotId: string
  name?: string
  x?: number | null
  y?: number | null
}

/** 知识库命中（服务端混合检索或终端本地 BM25 的结果） */
export interface GuideSource {
  entryId: string
  chunkId: string
  kind: 'poi' | 'faq' | 'document'
  title: string
  heading?: string
  /** 命中片段（hit = 命中字） */
  segments: HighlightSegment[]
  /** 融合后的分（排序用） */
  score: number
  /** 关键词 BM25 分；没走关键词时为 null */
  bm25: number | null
  /** 向量余弦相似度；没有嵌入提供方时为 null */
  vector: number | null
  /** 条目来自某个点位时的点位 ID */
  poiId: string | null
  /** 命中的检索词 */
  terms: string[]
}

export interface GuideSearchOptions {
  poiId: string | null
  lang: GuideLang
  limit: number
}

export type GuideSearch = (query: string, options: GuideSearchOptions) => Promise<GuideSource[]>

/** 大模型适配位：拿到问句与规则结果，返回改写后的回答文字；返回 null 表示不改 */
export interface GuideLlmAdapter {
  id: string
  compose(input: {
    question: string
    lang: GuideLang
    answer: GuideAnswer
  }): Promise<{ text: string } | null>
}

export interface GuideContext {
  pois: readonly GuidePoi[]
  network?: GuideNetwork | null
  here?: GuideHere | null
  /** 回答语种；不给时按问句判断 */
  lang?: GuideLang | null
  search?: GuideSearch | null
  llm?: GuideLlmAdapter | null
  /** 当地时间 HH:MM（排除不在通行时段的路） */
  at?: string
}

export type GuideIntentKind =
  | 'facility'
  | 'goto'
  | 'hours'
  | 'intro'
  | 'knowledge'
  | 'handoff'
  | 'unknown'

export interface PlaceMatch {
  poiId: string
  name: string
  /** 问句里对上的那段 */
  matched: string
  score: number
  via: 'name' | 'alias' | 'pinyin' | 'homophone'
  /** 对上的只是类别词（「厕所」对上「东侧厕所」），不算指定了某个地点 */
  generic: boolean
}

export interface GuideUnderstanding {
  intent: GuideIntentKind
  confidence: number
  lang: GuideLang
  facility: { key: FacilityKey; word: string } | null
  place: PlaceMatch | null
  accessible: boolean
  cues: { key: CueKey; word: string }[]
  /** 用来检索的词（去掉句式提示词后） */
  terms: string[]
  /** 判定过程，一句一条，给试验台看 */
  trace: string[]
}

export interface GuideAnswerPoi {
  poiId: string
  name: string
  role: 'target' | 'alternative' | 'help'
  meters: number | null
  seconds: number | null
  reachable: boolean
}

export interface GuideRoute {
  poiId: string
  points: [number, number][]
  meters: number | null
  seconds: number | null
  hasStairs: boolean
  accessible: boolean
}

export interface GuideAnswer {
  question: string
  understanding: GuideUnderstanding
  text: string
  pois: GuideAnswerPoi[]
  route: GuideRoute | null
  sources: GuideSource[]
  suggestions: string[]
  provider: 'rules' | 'rules+llm'
}

// ───────────────────────── 提示词与类别词 ─────────────────────────

const compact = (s: string) => s.replace(/ /g, '')
const isLatin = (s: string) => /^[a-z0-9 ]+$/.test(s)

/** 在归一化后的问句里找一个词：拉丁按整词（含词组），其余按子串（忽略空格） */
function contains(norm: string, word: string): boolean {
  const w = normalizeText(word)
  if (!w) return false
  if (isLatin(w)) return ` ${norm} `.includes(` ${w} `) || ` ${norm} `.includes(` ${w}s `)
  return compact(norm).includes(compact(w))
}

function findCues(norm: string): { key: CueKey; word: string }[] {
  const out: { key: CueKey; word: string }[] = []
  for (const key of Object.keys(CUES) as CueKey[])
    for (const lang of GUIDE_LANGS)
      for (const word of CUES[key][lang])
        if (contains(norm, word) && !out.some((c) => c.key === key && c.word === word))
          out.push({ key, word })
  return out
}

function findFacility(norm: string): { def: FacilityDef; word: string } | null {
  let best: { def: FacilityDef; word: string } | null = null
  for (const def of FACILITIES)
    for (const lang of GUIDE_LANGS)
      for (const word of def.words[lang])
        if (
          contains(norm, word) &&
          (!best || normalizeText(word).length > normalizeText(best.word).length)
        )
          best = { def, word }
  return best
}

const ALL_FACILITY_WORDS = FACILITIES.flatMap((f) => GUIDE_LANGS.flatMap((l) => f.words[l])).map(
  normalizeText,
)

/** 问句里的虚词（去掉后剩下的才拿去匹配地名、检索） */
const FILLERS = [
  '请问',
  '请',
  '我想',
  '我要',
  '我们',
  '我',
  '你好',
  '您好',
  '一下',
  '的',
  '吗',
  '呢',
  '啊',
  '呀',
  '了',
  '吧',
  '是',
  '在',
  '去',
  '到',
  '有',
  'please',
  'the',
  'a',
  'an',
  'i',
  'me',
  'my',
  'to',
  'is',
  'are',
  'can',
  'do',
  'does',
  'want',
  'would',
  'like',
  'how',
  'it',
  'of',
  'for',
  'there',
  'you',
  'what',
  'when',
  'from',
  'here',
  'です',
  'ですか',
  'ますか',
  'ください',
  'は',
  'に',
  'を',
  'の',
  'へ',
  'が',
  'か',
  'まで',
  '은',
  '는',
  '이',
  '가',
  '을',
  '를',
  '에',
  '요',
  '예요',
  '어요',
  '주세요',
  '까지',
  '로',
]

function residualText(question: string, cues: { word: string }[]): string {
  let norm = normalizeText(question)
  const words = [...cues.map((c) => normalizeText(c.word))].sort((a, b) => b.length - a.length)
  for (const w of words) {
    if (!w) continue
    norm = isLatin(w)
      ? ` ${norm} `
          .replace(new RegExp(` ${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `, 'g'), ' ')
          .trim()
      : norm.replaceAll(w, ' ')
  }
  const tokens = norm.split(' ').filter(Boolean)
  return tokens
    .map((t) => {
      if (isLatin(t)) return FILLERS.includes(t) ? '' : t
      let s = t
      for (const f of FILLERS)
        if (!isLatin(f) && s.length > f.length && (s.startsWith(f) || s.endsWith(f)))
          s = s.startsWith(f) ? s.slice(f.length) : s.slice(0, -f.length)
      return FILLERS.includes(s) ? '' : s
    })
    .filter(Boolean)
    .join(' ')
}

// ───────────────────────── 地名匹配 ─────────────────────────

const unitEq = (a: Unit, b: Unit) =>
  a.key === b.key ||
  (a.script === 'latin' &&
    b.script === 'latin' &&
    a.key.length >= 5 &&
    b.key.length >= 5 &&
    editDistance(a.key, b.key) <= 1)

/** 最长公共连续单位串：返回长度、在问句中的起点、其中原字也相同的个数 */
function longestRun(q: Unit[], v: Unit[]) {
  let best = { len: 0, qStart: 0, exact: 0 }
  for (let i = 0; i < q.length; i++)
    for (let j = 0; j < v.length; j++) {
      let k = 0
      let exact = 0
      while (i + k < q.length && j + k < v.length && unitEq(q[i + k] as Unit, v[j + k] as Unit)) {
        if ((q[i + k] as Unit).raw === (v[j + k] as Unit).raw) exact++
        k++
      }
      if (k > best.len || (k === best.len && exact > best.exact))
        best = { len: k, qStart: i, exact }
    }
  return best
}

function isGeneric(matched: string): boolean {
  let rest = compact(normalizeText(matched))
  for (const w of ALL_FACILITY_WORDS) rest = rest.replaceAll(compact(w), '')
  return [...rest].length < 2 && !/[a-z]{3,}/.test(rest)
}

export function matchPlace(residual: string, pois: readonly GuidePoi[]): PlaceMatch | null {
  const q = matchUnits(residual)
  if (!q.length) return null
  const latinCompact = q
    .filter((u) => u.script === 'latin')
    .map((u) => u.raw)
    .join('')
  let best: PlaceMatch | null = null
  for (const poi of pois) {
    const display = poi.names.zh ?? Object.values(poi.names)[0] ?? ''
    const variants: { text: string; via: 'name' | 'alias' }[] = [
      ...Object.values(poi.names)
        .filter(Boolean)
        .map((text) => ({ text: text as string, via: 'name' as const })),
      ...(poi.aliases ?? []).map((text) => ({ text, via: 'alias' as const })),
    ]
    for (const v of variants) {
      const vu = matchUnits(v.text)
      if (!vu.length) continue
      const run = longestRun(q, vu)
      const minLen = Math.min(2, vu.length)
      let score = run.len / vu.length
      let via: PlaceMatch['via'] = v.via
      let matched = q
        .slice(run.qStart, run.qStart + run.len)
        .map((u) => u.raw)
        .join(vu.some((u) => u.script === 'latin') ? ' ' : '')
      if (run.len >= minLen && score >= 0.5) {
        if (run.exact < run.len) {
          via = 'homophone'
          score -= 0.1
        }
        score += 0.001 * run.len
      } else score = 0
      // 拼音全拼 / 首字母（「shilijinianguan」「sljng」）
      const han = vu.filter((u) => u.script === 'han')
      if (latinCompact.length >= 2 && han.length >= 2 && han.length === vu.length) {
        const full = han.map((u) => u.key).join('')
        const initials = han.map((u) => u.key[0]).join('')
        if (latinCompact === full || latinCompact === initials) {
          score = Math.max(score, 0.95)
          via = 'pinyin'
          matched = latinCompact
        }
      }
      if (score <= 0) continue
      const generic = via !== 'pinyin' && isGeneric(matched)
      const cand: PlaceMatch = { poiId: poi.id, name: display, matched, score, via, generic }
      if (
        !best ||
        cand.score > best.score + 1e-9 ||
        (Math.abs(cand.score - best.score) <= 1e-9 && cand.matched.length > best.matched.length)
      )
        best = cand
    }
  }
  return best
}

// ───────────────────────── 寻路 ─────────────────────────

interface Ranked {
  poi: GuidePoi
  path: PathResult | null
  meters: number | null
  seconds: number | null
  /** 排序用代价：可达时为路网代价，不可达时为直线像素距离 + 很大的常数 */
  cost: number
  accessibleUsed: boolean
}

function routeTo(
  ctx: GuideContext,
  poi: GuidePoi,
  accessible: boolean,
): {
  path: PathResult | null
  meters: number | null
  seconds: number | null
  accessibleUsed: boolean
} {
  const net = ctx.network
  const here = ctx.here
  if (!net || !here) return { path: null, meters: null, seconds: null, accessibleUsed: false }
  const options: RouteOptions = {
    ...(net.walkSpeed ? { walkSpeed: net.walkSpeed } : {}),
    ...(net.accessibleSpeed ? { accessibleSpeed: net.accessibleSpeed } : {}),
    ...(net.stairsPenalty ? { stairsPenalty: net.stairsPenalty } : {}),
    ...(ctx.at ? { at: ctx.at } : {}),
  }
  const tryPlan = (acc: boolean) => {
    const plan = planRoute(net.graph, { slotId: here.slotId }, [{ poiId: poi.id }], net.scale, {
      ...options,
      accessible: acc,
    })
    return plan.reachable ? plan : null
  }
  let plan = tryPlan(accessible)
  let accessibleUsed = accessible
  if (!plan && accessible) {
    plan = tryPlan(false)
    accessibleUsed = false
  }
  const leg = plan?.legs[0]
  if (!plan || !leg) return { path: null, meters: null, seconds: null, accessibleUsed: false }
  return { path: leg, meters: leg.meters, seconds: leg.seconds, accessibleUsed }
}

function rank(ctx: GuideContext, pois: readonly GuidePoi[], accessible: boolean): Ranked[] {
  const hx = ctx.here?.x
  const hy = ctx.here?.y
  return pois
    .map((poi) => {
      const r = routeTo(ctx, poi, accessible)
      const straight = hx != null && hy != null ? Math.hypot(poi.x - hx, poi.y - hy) : 0
      return {
        poi,
        ...r,
        cost: r.path ? r.path.cost : 1e12 + straight,
      }
    })
    .sort((a, b) => a.cost - b.cost || nameOf(a.poi, 'zh').localeCompare(nameOf(b.poi, 'zh')))
}

function nameOf(poi: GuidePoi, lang: GuideLang): string {
  return (
    poi.names[lang] ??
    (lang === 'zh' ? undefined : poi.names.en) ??
    poi.names.zh ??
    Object.values(poi.names).find(Boolean) ??
    poi.id
  )
}

function inCategory(poi: GuidePoi, def: FacilityDef): boolean {
  if (poi.icons?.some((i) => def.icons.includes(i))) return true
  const names = (poi.typeNames ?? []).map(normalizeText)
  return names.some((n) =>
    GUIDE_LANGS.some((l) => def.words[l].some((w) => n.includes(normalizeText(w)))),
  )
}

const infoDef = FACILITIES.find((f) => f.key === 'info') as FacilityDef

// ───────────────────────── 主流程 ─────────────────────────

const round = (m: number) => (m >= 100 ? Math.round(m / 10) * 10 : Math.max(1, Math.round(m)))

function routeOf(r: Ranked): GuideRoute | null {
  if (!r.path) return null
  return {
    poiId: r.poi.id,
    points: r.path.points,
    meters: r.meters,
    seconds: r.seconds,
    hasStairs: r.path.hasStairs,
    accessible: r.accessibleUsed,
  }
}

function answerPoi(r: Ranked, role: GuideAnswerPoi['role'], lang: GuideLang): GuideAnswerPoi {
  return {
    poiId: r.poi.id,
    name: nameOf(r.poi, lang),
    role,
    meters: r.meters === null ? null : round(r.meters),
    seconds: r.seconds,
    reachable: Boolean(r.path),
  }
}

/** 规则版问答：理解问句 → 找点位 / 路线 / 知识库 → 结构化回答 */
export async function answerQuestion(question: string, ctx: GuideContext): Promise<GuideAnswer> {
  const norm = normalizeText(question)
  const cues = findCues(norm)
  const has = (k: CueKey) => cues.some((c) => c.key === k)
  const facilityHit = findFacility(norm)
  const residual = residualText(question, cues)
  const place = matchPlace(residual, ctx.pois)
  const accessible = has('accessible')
  // 按拼音认出了中文地名（「sljng」），说明游客在用拼音输入：用中文回答
  const lang = ctx.lang ?? (place?.via === 'pinyin' ? 'zh' : guessLang(question))
  const T = (key: string, values: Record<string, string | number> = {}) =>
    fill((TEMPLATES[key] as Record<GuideLang, string>)[lang], values)
  // 检索用：只去掉「去哪 / 最近 / 转人工」这类句式词，开放时间、介绍、轮椅等词留着，资料里常有
  const searchText = residualText(
    question,
    cues.filter((c) => c.key === 'goto' || c.key === 'nearest' || c.key === 'human'),
  )
  const terms = [...new Set(searchTokens(searchText).filter((t) => !t.startsWith('py_')))]
  const trace: string[] = []
  if (cues.length) trace.push(`句式：${cues.map((c) => `${c.key}「${c.word}」`).join('、')}`)
  if (facilityHit) trace.push(`类别词：「${facilityHit.word}」→ ${facilityHit.def.key}`)
  if (place)
    trace.push(
      `地名：「${place.matched}」→ ${place.name}（${place.via}，${place.score.toFixed(2)}${place.generic ? '，只是类别词' : ''}）`,
    )

  let intent: GuideIntentKind
  if (has('human')) intent = 'handoff'
  else if (has('hours')) intent = 'hours'
  else if (facilityHit && (!place || place.generic)) intent = 'facility'
  else if (place && !place.generic) intent = has('intro') ? 'intro' : 'goto'
  else intent = 'knowledge'
  trace.push(`意图：${intent}`)

  const base = {
    question,
    suggestions: [...SUGGESTIONS[lang]],
    provider: 'rules' as const,
  }
  const understanding = (confidence: number, final: GuideIntentKind): GuideUnderstanding => ({
    intent: final,
    confidence: Math.round(confidence * 100) / 100,
    lang,
    facility: facilityHit ? { key: facilityHit.def.key, word: facilityHit.word } : null,
    place,
    accessible,
    cues,
    terms,
    trace,
  })
  const poiById = new Map(ctx.pois.map((p) => [p.id, p]))
  const accessibleSuffix = (r: Ranked) =>
    accessible ? ` ${T(r.accessibleUsed ? 'accessibleNote' : 'accessibleNone')}` : ''

  /** 兜底：游客中心路线 */
  const deskHelp = () => {
    const desks = ctx.pois.filter((p) => inCategory(p, infoDef))
    if (!desks.length) return null
    return rank(ctx, desks, accessible)[0] ?? null
  }

  let answer: GuideAnswer

  if (intent === 'facility' && facilityHit) {
    const def = facilityHit.def
    let candidates = ctx.pois.filter((p) => inCategory(p, def))
    if (accessible && def.key === 'toilet') {
      const acc = candidates.filter((p) => p.icons?.includes('ic_poi_toilet_accessible'))
      if (acc.length) candidates = acc
    }
    const label = def.label[lang]
    if (!candidates.length) {
      const desk = def.key === 'info' ? null : deskHelp()
      trace.push(`没有${def.key}类点位`)
      answer = {
        ...base,
        understanding: understanding(0.6, 'facility'),
        text:
          T('noFacility', { label }) +
          (desk ? ` ${T('askDesk', { name: nameOf(desk.poi, lang) })}` : ''),
        pois: desk ? [answerPoi(desk, 'help', lang)] : [],
        route: desk ? routeOf(desk) : null,
        sources: [],
      }
    } else {
      const ranked = rank(ctx, candidates, accessible).slice(0, 3)
      const first = ranked[0] as Ranked
      const name = nameOf(first.poi, lang)
      let text: string
      if (first.path && first.meters !== null && first.seconds !== null)
        text = T('nearestRoute', {
          label,
          name,
          m: round(first.meters),
          min: formatWalkMinutes(first.seconds),
        })
      else if (first.path) text = T('nearestNoScale', { label, name })
      else text = T('nearestNoHere', { label, name, n: candidates.length })
      if (first.path) text += accessibleSuffix(first)
      trace.push(
        `候选 ${candidates.length} 个，按${first.path ? '路网距离' : '直线距离'}取最近 ${ranked.length} 个`,
      )
      answer = {
        ...base,
        understanding: understanding(0.9, 'facility'),
        text,
        pois: ranked.map((r, i) => answerPoi(r, i === 0 ? 'target' : 'alternative', lang)),
        route: routeOf(first),
        sources: [],
      }
    }
  } else if (intent === 'goto' && place) {
    const poi = poiById.get(place.poiId) as GuidePoi
    const r = rank(ctx, [poi], accessible)[0] as Ranked
    const name = nameOf(poi, lang)
    let text: string
    if (!ctx.here || !ctx.network) text = T('gotoNoHere', { name })
    else if (!r.path) text = T('gotoNoRoute', { name })
    else if (r.meters !== null && r.seconds !== null)
      text =
        T('gotoRoute', { name, m: round(r.meters), min: formatWalkMinutes(r.seconds) }) +
        accessibleSuffix(r)
    else text = T('gotoNoScale', { name }) + accessibleSuffix(r)
    answer = {
      ...base,
      understanding: understanding(Math.min(0.95, 0.5 + place.score * 0.45), 'goto'),
      text,
      pois: [answerPoi(r, 'target', lang)],
      route: routeOf(r),
      sources: [],
    }
  } else if (intent === 'handoff') {
    const desk = deskHelp()
    answer = {
      ...base,
      understanding: understanding(0.9, 'handoff'),
      text: desk ? T('handoff', { name: nameOf(desk.poi, lang) }) : T('handoffNoDesk'),
      pois: desk ? [answerPoi(desk, 'help', lang)] : [],
      route: desk ? routeOf(desk) : null,
      sources: [],
    }
  } else {
    // hours / intro / knowledge：知识库检索
    const targetPoi = place && !place.generic ? (poiById.get(place.poiId) ?? null) : null
    const query = searchText || norm
    let sources: GuideSource[] = []
    if (ctx.search && query) {
      sources = await ctx.search(query, { poiId: targetPoi?.id ?? null, lang, limit: 5 })
      // 地点认出时，该点位的条目排前面
      if (targetPoi)
        sources = [...sources].sort(
          (a, b) => Number(b.poiId === targetPoi.id) - Number(a.poiId === targetPoi.id),
        )
    }
    const meaningful = new Set(terms)
    const relevant = sources.filter((s) => {
      if (s.vector !== null && s.vector >= 0.55) return true
      const hit = s.terms.filter((t) => meaningful.has(t)).length
      return meaningful.size === 0
        ? false
        : hit / meaningful.size >= 0.3 || (targetPoi !== null && s.poiId === targetPoi.id)
    })
    trace.push(`检索：${sources.length} 条结果，${relevant.length} 条够相关`)
    const ranked = targetPoi ? (rank(ctx, [targetPoi], accessible)[0] ?? null) : null
    const top = relevant[0]
    if (top) {
      const snippet = segmentsText(top.segments).replace(/^…|…$/g, '').trim()
      answer = {
        ...base,
        understanding: understanding(
          Math.min(
            0.85,
            0.4 +
              top.terms.filter((t) => meaningful.has(t)).length / Math.max(1, meaningful.size) / 2,
          ),
          intent,
        ),
        text: T('knowledge', { snippet }),
        pois: ranked ? [answerPoi(ranked, 'target', lang)] : [],
        route: ranked ? routeOf(ranked) : null,
        sources: relevant,
      }
    } else {
      const desk = deskHelp()
      trace.push('没有够相关的资料：兜底')
      answer = {
        ...base,
        understanding: understanding(0.2, 'unknown'),
        text:
          T('noKnowledge') +
          (desk ? ` ${T('askDesk', { name: nameOf(desk.poi, lang) })}` : ` ${T('askStaff')}`),
        pois: [
          ...(ranked ? [answerPoi(ranked, 'target' as const, lang)] : []),
          ...(desk ? [answerPoi(desk, 'help' as const, lang)] : []),
        ],
        route: ranked ? routeOf(ranked) : desk ? routeOf(desk) : null,
        sources: [],
      }
    }
  }

  if (ctx.llm) {
    try {
      const composed = await ctx.llm.compose({ question, lang, answer })
      if (composed?.text.trim()) {
        answer = { ...answer, text: composed.text.trim(), provider: 'rules+llm' }
        trace.push(`回答文字由 ${ctx.llm.id} 改写`)
      }
    } catch {
      trace.push('大模型不可用：保留规则回答')
    }
  }
  return answer
}
