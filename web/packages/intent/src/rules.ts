/**
 * 默认解析器：本地规则引擎（不依赖任何模型）。
 *
 * 一句话的处理顺序：
 * 1. 归一化（全角半角、大小写、标点）；
 * 2. 抽时间（今天、上周、近 7 天…）；
 * 3. 在词典（动词、对象、状态、角色、设置、指代）与实体（项目、空间、点位、设备、成员、角色）上做多方式匹配：
 *    精确、拼音全拼、首字母、同音错别字、一字之差、简称（部分命中），给出带分数的候选片段；
 * 4. 按"分数 × √长度"贪心选出互不重叠的片段，剩下的字再认语气词与介词，算覆盖率；
 * 5. 结构分析：「去 / 在 + 实体」是地点状语不是动词；紧挨着对象词的实体按该对象类型理解（「韶山底图」→ 空间），
 *    这个对象词只是修饰，不是句子的主对象；
 * 6. 对动作目录里每个动作打分：动词贴合 + 对象贴合 + 槽位齐全 − 多余信息惩罚，乘覆盖率；
 *    必填槽位可由上下文补（当前项目、当前空间、选中对象），「它」「这个」指代选中对象。
 */

import { type IntentSlots, permissionCatalog, ROLE_TEMPLATE_BY_KEY } from '@zhijing/contract'
import lexicon from './data/lexicon.json' with { type: 'json' }
import { renderExplanation } from './explain.js'
import { parseTerminalCustomize } from './terminal.js'
import { findPhrase, type Hit, latinRuns, normalize, type PhraseKey, phraseKey } from './text.js'
import { parseChineseNumber, parseTime, type TimeHit } from './time.js'
import type {
  ActionDef,
  EntityRecord,
  EntityRef,
  EntityType,
  Intent,
  IntentContext,
  IntentObject,
  IntentProvider,
  IntentVerb,
} from './types.js'

type Reading =
  | { kind: 'verb'; key: IntentVerb; word: string }
  | { kind: 'object'; key: IntentObject; word: string }
  | { kind: 'status'; key: string; word: string }
  | { kind: 'role'; key: string; word: string }
  | { kind: 'setting'; key: string; word: string }
  | { kind: 'pronoun'; key: 'selection'; word: string }
  | { kind: 'entity'; key: string; word: string; entity: EntityRecord }

interface Candidate extends Hit {
  reading: Reading
}

export interface Token {
  start: number
  end: number
  score: number
  how: Hit['how']
  readings: Reading[]
  /** 「去 / 在 + 实体」里的「去」：地点状语，不当动词 */
  locative?: boolean
  /** 紧挨实体的对象词（「韶山底图」的「底图」）：修饰实体，不是主对象 */
  attached?: boolean
}

export interface Analysis {
  text: string
  tokens: Token[]
  time?: TimeHit | undefined
  /** 数量短语（「5 个」「十台」）：只认带量词的，免得把「3 号设备」的编号当数量 */
  count?: { value: number; start: number; end: number } | undefined
  /** 新对象的名称：「叫 / 名为 / 命名为」之后到句末的原文（引号可选） */
  label?: { value: string; start: number; end: number } | undefined
  /** 被词典、实体、时间、语气词覆盖的字占比 */
  coverage: number
}

const ENTITY_TYPES: readonly EntityType[] = ['project', 'space', 'poi', 'device', 'member', 'role']
const LOCATIVE = new Set(['去', '在', '到', '进入', '前往', '回到'])
/** 动词本身就指明了对象（"发布"即发布改动，"重启"必是设备） */
const VERB_IMPLIES: Partial<Record<IntentVerb, IntentObject>> = {
  publish: 'release',
  rollback: 'release',
  reboot: 'device',
  assign: 'member',
  invite: 'member',
  markRead: 'notification',
  disable: 'member',
  import: 'introSheet',
  generate: 'voice',
  ask: 'knowledge',
}

interface LexEntry {
  reading: Reading
  key: PhraseKey
}

let lexIndex: LexEntry[] | undefined

function lexEntries(): LexEntry[] {
  if (lexIndex) return lexIndex
  const out: LexEntry[] = []
  const add = (reading: Reading) => out.push({ reading, key: phraseKey(reading.word) })
  for (const [key, words] of Object.entries(lexicon.verbs))
    for (const word of words) add({ kind: 'verb', key: key as IntentVerb, word })
  for (const [key, words] of Object.entries(lexicon.objects))
    for (const word of words) add({ kind: 'object', key: key as IntentObject, word })
  for (const [key, words] of Object.entries(lexicon.status))
    for (const word of words) add({ kind: 'status', key, word })
  for (const [key, words] of Object.entries(lexicon.roles))
    for (const word of words) add({ kind: 'role', key, word })
  for (const [key, words] of Object.entries(lexicon.settings))
    for (const word of words) add({ kind: 'setting', key, word })
  for (const word of lexicon.pronouns) add({ kind: 'pronoun', key: 'selection', word })
  lexIndex = out
  return out
}

const entityKeyCache = new WeakMap<EntityRecord, PhraseKey[]>()
function entityKeys(e: EntityRecord): PhraseKey[] {
  let keys = entityKeyCache.get(e)
  if (!keys) {
    keys = [e.name, ...(e.aliases ?? [])]
      .map((s) => normalize(s))
      .filter((s) => s.length > 0)
      .map(phraseKey)
    entityKeyCache.set(e, keys)
  }
  return keys
}

/** 第 1–4 步：分词与匹配 */
export function analyze(input: string, ctx: IntentContext): Analysis {
  const text = normalize(input)
  const chars = [...text]
  const covered = new Array<boolean>(chars.length).fill(false)

  const time = parseTime(text, ctx.now, ctx.timeZone)
  if (time) for (let i = time.start; i < time.end; i += 1) covered[i] = true
  const count = parseCount(text)
  if (count) {
    // 按字符下标标记（数字与量词都是 BMP 字符，下标与 chars 一致）
    for (let i = count.start; i < count.end; i += 1) covered[i] = true
  }
  const label = parseLabel(chars)
  if (label) for (let i = label.start; i < label.end; i += 1) covered[i] = true

  const candidates: Candidate[] = []
  for (const entry of lexEntries()) {
    const len = [...entry.reading.word].length
    // 单字词只认精确；拼音首字母只给 ≥3 字的词（两字首字母太容易撞）
    const hits = findPhrase(text, entry.key, { initials: len >= 3 })
    for (const h of hits) {
      if (len === 1 && h.how !== 'exact') continue
      candidates.push({ ...h, reading: entry.reading })
    }
  }
  for (const entity of ctx.entities) {
    for (const key of entityKeys(entity)) {
      for (const h of findPhrase(text, key, { partial: true, initials: true })) {
        candidates.push({
          ...h,
          reading: { kind: 'entity', key: entity.id, word: entity.name, entity },
        })
      }
    }
  }

  tileLatinRuns(text, candidates)

  // 贪心选不重叠片段：分数 × √长度；同一片段的多种读法合并成一个 token
  const weight = (c: Candidate) =>
    c.score * Math.sqrt(c.end - c.start) +
    (c.reading.kind === 'entity' && c.how === 'exact' ? 0.05 : 0)
  candidates.sort((a, b) => weight(b) - weight(a))
  const tokens: Token[] = []
  for (const c of candidates) {
    if (c.start < 0 || c.end > chars.length) continue
    const same = tokens.find((t) => t.start === c.start && t.end === c.end)
    if (same) {
      if (c.score >= same.score - 0.12 && !same.readings.some((r) => sameReading(r, c.reading)))
        same.readings.push(c.reading)
      continue
    }
    let free = true
    for (let i = c.start; i < c.end; i += 1) if (covered[i]) free = false
    if (!free) continue
    for (let i = c.start; i < c.end; i += 1) covered[i] = true
    tokens.push({ start: c.start, end: c.end, score: c.score, how: c.how, readings: [c.reading] })
  }
  tokens.sort((a, b) => a.start - b.start)

  // 语气词、介词：只认精确，只占剩下的字
  const fillers = [...lexicon.fillers].sort((a, b) => b.length - a.length)
  for (let i = 0; i < chars.length; i += 1) {
    if (covered[i]) continue
    for (const f of fillers) {
      const fl = [...f]
      if (fl.every((ch, k) => chars[i + k] === ch && !covered[i + k])) {
        for (let k = 0; k < fl.length; k += 1) covered[i + k] = true
        break
      }
    }
  }
  // 空格不计入
  const significant = chars.filter((c) => c !== ' ').length
  const coveredCount = chars.filter((c, i) => c !== ' ' && covered[i]).length

  structure(tokens, chars)
  return {
    text,
    tokens,
    time,
    count,
    label,
    coverage: significant === 0 ? 0 : coveredCount / significant,
  }
}

/**
 * 一串拼音或首字母（xjdw、lxsb）里可能藏着好几个词，且切法不唯一（lxsb 可以是 lx+sb，也可以 l+xs+b）。
 * 对每段拉丁字母做一次动态规划：取覆盖字母最多、其次分数最高的切法，其余切法的片段丢掉。
 */
function tileLatinRuns(text: string, candidates: Candidate[]) {
  for (const run of latinRuns(text)) {
    const inside = candidates.filter((c) => c.start >= run.start && c.end <= run.end)
    if (inside.length === 0) continue
    const len = run.end - run.start
    const best: { value: number; picks: Candidate[] }[] = Array.from({ length: len + 1 }, () => ({
      value: Number.NEGATIVE_INFINITY,
      picks: [],
    }))
    best[0] = { value: 0, picks: [] }
    for (let i = 0; i < len; i += 1) {
      const here = best[i] as { value: number; picks: Candidate[] }
      if (here.value === Number.NEGATIVE_INFINITY) continue
      const skip = best[i + 1] as { value: number; picks: Candidate[] }
      if (here.value > skip.value) best[i + 1] = { value: here.value, picks: here.picks }
      for (const c of inside) {
        if (c.start - run.start !== i) continue
        const end = c.end - run.start
        // 每多切一段扣 0.2：整段命中一个实体（sljq → 示例景区）优先于拆成几个词
        const value = here.value + (c.end - c.start) + c.score * 0.1 - 0.2
        if (value > (best[end] as { value: number }).value)
          best[end] = { value, picks: [...here.picks, c] }
      }
    }
    const chosen = (best[len] as { picks: Candidate[] }).picks
    const spans = new Set(chosen.map((c) => `${c.start}:${c.end}`))
    for (let k = candidates.length - 1; k >= 0; k -= 1) {
      const c = candidates[k] as Candidate
      if (c.start >= run.start && c.end <= run.end && !spans.has(`${c.start}:${c.end}`))
        candidates.splice(k, 1)
    }
  }
}

function sameReading(a: Reading, b: Reading) {
  return a.kind === b.kind && a.key === b.key
}

const COUNT_RE = /(\d{1,3}|[零一二两三四五六七八九十百]{1,4})(个|台|块|套)/u

/** 数量：「5 个」「十台」「二十个」；超出 1–200 的不认（交给接口校验会更难懂） */
const LABEL_MARK =
  /(?:叫做|叫作|名叫|名为|命名为|取名为|取名|叫)\s*[「“"『]?\s*([^」”"』]{1,60}?)\s*[」”"』]?\s*$/u

/**
 * 「新建点位叫 观景台」「名为“东门”」：取标记词之后到句末的原文作名称（去掉引号与首尾空白）。
 * 按字符下标返回范围（与 analyze 的 covered 一致），名称本身不再参与词典与实体匹配。
 */
export function parseLabel(chars: readonly string[]): Analysis['label'] {
  const text = chars.join('')
  const m = LABEL_MARK.exec(text)
  if (!m || m.index === undefined) return undefined
  const value = (m[1] ?? '').trim()
  if (!value) return undefined
  const start = [...text.slice(0, m.index)].length
  return { value, start, end: chars.length }
}

export function parseCount(text: string): Analysis['count'] {
  const m = COUNT_RE.exec(text)
  if (!m || m.index === undefined) return undefined
  const raw = m[1] as string
  const value = /^\d+$/.test(raw) ? Number(raw) : parseChineseNumber(raw)
  if (value === undefined || value === null || !Number.isFinite(value) || value < 1 || value > 200)
    return undefined
  return { value, start: m.index, end: m.index + m[0].length }
}

/** 第 5 步：地点状语与修饰对象词 */
function structure(tokens: Token[], chars: string[]) {
  const isFiller = (from: number, to: number) => {
    const between = chars.slice(from, to).join('')
    return between === '' || lexicon.fillers.includes(between) || /^\s+$/.test(between)
  }
  const verbs = tokens.filter((t) => t.readings.some((r) => r.kind === 'verb'))
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i] as Token
    const next = tokens[i + 1]
    const prev = tokens[i - 1]
    const verbWord = t.readings.find((r) => r.kind === 'verb')?.word
    if (
      verbWord &&
      LOCATIVE.has(verbWord) &&
      verbs.length > 1 &&
      next?.readings.some((r) => r.kind === 'entity') &&
      isFiller(t.end, next.start)
    ) {
      t.locative = true
    }
    const objectReading = t.readings.find((r) => r.kind === 'object')
    if (objectReading && ENTITY_TYPES.includes(objectReading.key as EntityType)) {
      // 「韶山底图」「示例设备3这台设备」：对象词紧挨实体
      const neighbour = [prev, next].find(
        (n) =>
          n?.readings.some((r) => r.kind === 'entity' && r.entity.type === objectReading.key) &&
          (n === prev ? n.end === t.start : t.end === n.start),
      )
      if (neighbour) t.attached = true
    }
  }
}

interface SlotFill {
  ref?: EntityRef
  score: number
  source: 'text' | 'pronoun' | 'context'
}

const PROJECT_SCOPED: ReadonlySet<string> = new Set(['project'])

/** 第 6 步：对每个动作打分 */
export function scoreActions(
  analysis: Analysis,
  ctx: IntentContext,
  catalog: readonly ActionDef[],
): Intent[] {
  const { tokens } = analysis
  const verbTokens = tokens.filter((t) => !t.locative && t.readings.some((r) => r.kind === 'verb'))
  const objectTokens = tokens.filter(
    (t) => !t.attached && t.readings.some((r) => r.kind === 'object'),
  )
  const entityTokens = tokens.filter((t) => t.readings.some((r) => r.kind === 'entity'))
  const statusToken = tokens.find((t) => t.readings.some((r) => r.kind === 'status'))
  const roleToken = tokens.find((t) => t.readings.some((r) => r.kind === 'role'))
  const settingToken = tokens.find((t) => t.readings.some((r) => r.kind === 'setting'))
  const pronoun = tokens.find((t) => t.readings.some((r) => r.kind === 'pronoun'))
  const empty = tokens.length === 0 && !analysis.time

  const out: Intent[] = []
  if (empty) return out

  for (const def of catalog) {
    // ── 动词 ──
    let verbScore = 0
    let verbToken: Token | undefined
    let verb: IntentVerb = def.verbs[0] as IntentVerb
    for (const t of verbTokens) {
      for (const r of t.readings) {
        if (r.kind !== 'verb' || !def.verbs.includes(r.key)) continue
        const s = t.score * (r.key === def.verbs[0] ? 1 : 0.96)
        if (s > verbScore) {
          verbScore = s
          verbToken = t
          verb = r.key
        }
      }
    }
    if (!verbToken) {
      // 句子里有动词但都不属于这个动作就跳过——除非那个词同时是本动作的对象（「本周发布」的「发布」是名词）
      const nounUse = verbTokens.filter((t) =>
        t.readings.some((r) => r.kind === 'object' && r.key === def.object),
      )
      if (verbTokens.length > nounUse.length) continue
      const namesOwnEntity =
        (def.verbs.includes('open') || def.verbs.includes('switch')) &&
        def.requires?.some(
          (slot) =>
            slot === def.object &&
            entityTokens.some((t) =>
              t.readings.some((r) => r.kind === 'entity' && r.entity.type === def.object),
            ),
        )
      if (nounUse.length > 0) verbScore = 0.62
      else if (namesOwnEntity) verbScore = 0.75
      else if (def.defaultForObject) verbScore = 0.72
      else if (def.verbs.includes('open') || def.verbs.includes('set')) verbScore = 0.7
      else continue
    }

    // ── 对象 ──
    let objectScore = 0
    let objectToken: Token | undefined
    /** 对象是由实体推出来的（只说了"东门导览屏"）：那个实体必须进同类型槽位 */
    let objectEntityToken: Token | undefined
    for (const t of objectTokens) {
      if (t === verbToken) continue
      for (const r of t.readings) {
        if (r.kind === 'object' && r.key === def.object && t.score > objectScore) {
          objectScore = t.score
          objectToken = t
        }
      }
    }
    const otherObject = objectTokens.some(
      (t) =>
        t !== verbToken &&
        t !== objectToken &&
        t.readings.every((r) => r.kind !== 'object' || r.key !== def.object) &&
        t.readings.some((r) => r.kind === 'object'),
    )
    if (!objectToken) {
      if (otherObject && !(verbToken && VERB_IMPLIES[verb] === def.object)) continue
      const entityOfType = entityTokens.find((t) =>
        t.readings.some((r) => r.kind === 'entity' && r.entity.type === def.object),
      )
      if (settingToken && (def.object === 'theme' || def.object === 'motion')) {
        const fits = settingToken.readings.some(
          (r) => r.kind === 'setting' && r.key.startsWith(`${def.object}:`),
        )
        if (!fits) continue
        objectScore = settingToken.score
      } else if (entityOfType) {
        objectScore = 0.9 * entityOfType.score
        objectEntityToken = entityOfType
      } else if (verbToken && VERB_IMPLIES[verb] === def.object) objectScore = 0.78
      else if (pronoun && ctx.selection?.type === def.object) objectScore = 0.85
      else if (verbToken && def.requires?.length) objectScore = 0.4
      else continue
    } else if (otherObject) {
      objectScore *= 0.85
    }
    if ((def.object === 'theme' || def.object === 'motion') && !settingToken && !objectToken)
      continue

    // ── 槽位 ──
    const slots: IntentSlots = {}
    const used = new Set<Token>()
    if (verbToken) used.add(verbToken)
    if (objectToken) used.add(objectToken)
    for (const t of tokens) if (t.locative || t.attached) used.add(t)
    const wanted = new Set([...(def.requires ?? []), ...(def.accepts ?? [])])
    // 「把 A 移到 B 附近」：动词前有点位时，动词后的点位是参照点（near）；只说「移动 A」时 A 在动词后
    const isPoi = (t: Token) =>
      t.readings.some((r) => r.kind === 'entity' && r.entity.type === 'poi')
    const splitAtVerb =
      wanted.has('near') &&
      verbToken !== undefined &&
      entityTokens.some((t) => isPoi(t) && t.end <= (verbToken as Token).start)
    const fills: SlotFill[] = []
    const missing: string[] = []
    const variants: {
      slot: EntityType
      options: { ref: EntityRef; score: number; token: Token }[]
    }[] = []

    for (const slot of wanted) {
      if (ENTITY_TYPES.includes(slot as EntityType)) {
        const type = slot as EntityType
        const options: { ref: EntityRef; score: number; token: Token }[] = []
        for (const t of entityTokens) {
          // 「把 A 移到 B 附近」：动词之后的点位是参照点（near），不是被移动的点位
          if (splitAtVerb && type === 'poi' && verbToken && t.start >= verbToken.end) continue
          for (const r of t.readings) {
            if (r.kind !== 'entity' || r.entity.type !== type) continue
            // 紧挨对象词时按那个类型理解：同一片段的其他类型读法降权
            const attachedTo = tokens.find(
              (o) => o.attached && (o.end === t.start || o.start === t.end),
            )
            const attachedType = attachedTo?.readings.find((x) => x.kind === 'object')?.key
            const penalty = attachedType && attachedType !== type ? 0.5 : 1
            options.push({ ref: toRef(r.entity), score: t.score * penalty, token: t })
          }
        }
        if (type === 'role' && roleToken) {
          for (const r of roleToken.readings) {
            if (r.kind !== 'role') continue
            const known = ctx.entities.find((e) => e.type === 'role' && e.id === r.key)
            const name = known?.name ?? ROLE_TEMPLATE_BY_KEY.get(r.key)?.name ?? r.word
            options.push({
              ref: { type: 'role', id: r.key, name },
              score: roleToken.score,
              token: roleToken,
            })
          }
        }
        options.sort((a, b) => b.score - a.score)
        if (options.length > 0) {
          variants.push({ slot: type, options })
          continue
        }
        if (pronoun && ctx.selection?.type === type) {
          slots[type] = ctx.selection
          fills.push({ ref: ctx.selection, score: 0.95, source: 'pronoun' })
          used.add(pronoun)
          continue
        }
        if (def.requires?.includes(slot)) {
          const fromCtx =
            type === 'project'
              ? ctx.currentProject
              : type === 'space'
                ? ctx.currentSpace
                : ctx.selection?.type === type
                  ? ctx.selection
                  : undefined
          if (fromCtx) {
            slots[type] = fromCtx
            fills.push({ ref: fromCtx, score: 0.85, source: 'context' })
          } else {
            missing.push(slot)
            fills.push({ score: 0, source: 'context' })
          }
        } else if (type === 'project' && ctx.currentProject && PROJECT_SCOPED.has(type)) {
          // 项目内的列表类动作：没说项目就是当前项目（在「理解为」里写明）
          slots.project = ctx.currentProject
        }
      } else if (slot === 'status') {
        if (statusToken) {
          const r = statusToken.readings.find((x) => x.kind === 'status')
          if (r) slots.status = r.key
          used.add(statusToken)
          fills.push({ score: statusToken.score, source: 'text' })
        }
      } else if (slot === 'name') {
        if (analysis.label) {
          slots.name = analysis.label.value
          fills.push({ score: 1, source: 'text' })
        }
      } else if (slot === 'near') {
        const anchor =
          splitAtVerb && verbToken
            ? entityTokens
                .filter((t) => t.start >= (verbToken as Token).end)
                .flatMap((t) =>
                  t.readings
                    .filter((r) => r.kind === 'entity' && r.entity.type === 'poi')
                    .map((r) => ({ t, r })),
                )
                .sort((a, b) => b.t.score - a.t.score)[0]
            : undefined
        if (anchor && anchor.r.kind === 'entity') {
          slots.near = toRef(anchor.r.entity)
          used.add(anchor.t)
          fills.push({ ref: slots.near, score: anchor.t.score, source: 'text' })
        }
      } else if (slot === 'count') {
        if (analysis.count) {
          slots.count = analysis.count.value
          fills.push({ score: 1, source: 'text' })
        }
      } else if (slot === 'timeRange') {
        if (analysis.time) {
          slots.timeRange = analysis.time.range
          fills.push({ score: 1, source: 'text' })
        }
      } else if (slot === 'value') {
        const r = settingToken?.readings.find(
          (x) => x.kind === 'setting' && x.key.startsWith(`${def.object}:`),
        )
        if (r && settingToken) {
          slots.value = r.key.slice(r.key.indexOf(':') + 1)
          used.add(settingToken)
          fills.push({ score: settingToken.score, source: 'text' })
        } else {
          missing.push('value')
          fills.push({ score: 0, source: 'text' })
        }
      }
    }

    // 实体槽位可能有多种读法（"示例"同时像好几台设备）：每种读法一个候选，最多 8 个
    const combos = expand(variants)
    for (const combo of combos.length ? combos : [[]]) {
      const comboSlots: IntentSlots = { ...slots }
      const comboUsed = new Set(used)
      const comboFills = [...fills]
      for (const { slot, option } of combo) {
        comboSlots[slot] = option.ref
        comboUsed.add(option.token)
        comboFills.push({ ref: option.ref, score: option.score, source: 'text' })
      }
      const comboMissing = missing.filter((m) => !(m in comboSlots))
      for (const req of def.requires ?? [])
        if (!(req in comboSlots) && !comboMissing.includes(req) && req !== 'value')
          comboMissing.push(req)

      // 多余信息：句子里说了，但这个动作用不上
      let unused = 0
      for (const t of tokens) {
        if (comboUsed.has(t)) continue
        if (t.readings.every((r) => r.kind === 'pronoun')) {
          unused += 0.5
          continue
        }
        unused += 1
      }
      if (analysis.time && !comboSlots.timeRange) unused += 1
      if (analysis.count && comboSlots.count === undefined) unused += 1
      if (analysis.label && comboSlots.name === undefined) unused += 1

      const required = def.requires ?? []
      const slotFit =
        required.length === 0
          ? 1
          : required.reduce((sum, r) => {
              if (!(r in comboSlots)) return sum
              const f = comboFills.find(
                (x) => x.ref && x.ref === (comboSlots as Record<string, unknown>)[r],
              )
              return sum + (f ? f.score : 1)
            }, 0) / required.length
      const objectFromEntity =
        objectEntityToken &&
        !combo.some((c) => c.option.token === objectEntityToken && c.slot === def.object)
          ? 0.7
          : 1
      let score = 0.4 * verbScore + 0.4 * objectScore * objectFromEntity + 0.2 * slotFit
      score -= 0.14 * unused
      score -= 0.18 * comboMissing.length
      score *= 0.72 + 0.28 * analysis.coverage
      score = Math.max(0, Math.min(1, score))
      if (score < 0.2) continue

      const denied =
        def.permission && !ctx.permissions.has(def.permission)
          ? `当前角色没有「${permissionCatalog[def.permission as keyof typeof permissionCatalog] ?? def.permission}」权限`
          : undefined
      out.push({
        action: def.id,
        verb,
        object: def.object,
        slots: comboSlots,
        confidence: round(score),
        explanation: renderExplanation(def, comboSlots),
        sources: ['rules'],
        ...(def.confirm ? { confirm: true } : {}),
        ...(comboMissing.length ? { missing: comboMissing } : {}),
        ...(denied ? { denied } : {}),
      })
    }
  }
  // 同一动作已有槽位齐全的候选时，去掉它缺槽位的变体
  const complete = new Set(out.filter((i) => !i.missing).map((i) => i.action))
  return out.filter((i) => !i.missing || !complete.has(i.action))
}

function expand(
  variants: { slot: EntityType; options: { ref: EntityRef; score: number; token: Token }[] }[],
): { slot: EntityType; option: { ref: EntityRef; score: number; token: Token } }[][] {
  let combos: { slot: EntityType; option: { ref: EntityRef; score: number; token: Token } }[][] = [
    [],
  ]
  for (const v of variants) {
    const next: typeof combos = []
    for (const c of combos) {
      for (const option of v.options.slice(0, 8)) {
        // 同一片段不能同时填两个槽位
        if (c.some((x) => x.option.token === option.token)) continue
        next.push([...c, { slot: v.slot, option }])
      }
      // 这个槽位也可以不填（可选槽位）
      next.push(c)
    }
    combos = next.slice(0, 32)
  }
  return combos.filter((c) => c.length > 0 || variants.length === 0)
}

function toRef(e: EntityRecord): EntityRef {
  return { type: e.type, id: e.id, name: e.name }
}

const round = (n: number) => Math.round(n * 1000) / 1000

/** 默认规则解析器 */
/**
 * 「问：最近的厕所在哪」：冒号后面整句是要拿去问答试验台试的问题，不按动作词典拆。
 * 只认开头的「问」「问问」「问一下」「ask」加冒号（全角半角都行），免得把普通句子误判成提问。
 */
const ASK_PREFIX = /^\s*(?:问一下|问问|问|ask)\s*[:：]\s*(.+?)\s*$/i

export function parseAsk(
  text: string,
  ctx: IntentContext,
  catalog: readonly ActionDef[],
): Intent | null {
  const m = ASK_PREFIX.exec(text)
  const def = catalog.find((d) => d.id === 'knowledge.ask')
  if (!m || !def) return null
  const question = (m[1] as string).slice(0, 200)
  const slots: IntentSlots = {
    value: question,
    ...(ctx.currentProject ? { project: ctx.currentProject } : {}),
  }
  return {
    action: def.id,
    verb: 'ask',
    object: def.object,
    slots,
    confidence: 0.99,
    explanation: `在问答试验台问「${question}」`,
    sources: ['rules'],
    ...(def.permission && !ctx.permissions.has(def.permission)
      ? {
          denied: `当前角色没有「${permissionCatalog[def.permission as keyof typeof permissionCatalog] ?? def.permission}」权限`,
        }
      : {}),
  }
}

export const ruleProvider: IntentProvider = {
  id: 'rules',
  weight: 1,
  parse(text, ctx, catalog) {
    const ask = parseAsk(text, ctx, catalog)
    if (ask) return [ask]
    const terminal = parseTerminalCustomize(text, ctx, catalog)
    if (terminal) return [terminal]
    return scoreActions(analyze(text, ctx), ctx, catalog)
  },
}
