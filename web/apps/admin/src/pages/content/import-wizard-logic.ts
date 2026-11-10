/**
 * 导入向导的纯逻辑（R09/R10/R28/R31；第二轮返工 B02/B04/B07/B11；第三轮返工 C03/C05/C06）：
 * - 五步与流水线对应：上传 → 认值（对列）→ 核对 → 落位（预览）→ 完成
 * - 行内改名/改类型后本地重算把握分（后端暂无 editRows/recompute 接口，
 *   规则与服务端 rowConfidence 同口径的简化版：改完名消掉「缺名称」红因，
 *   选定类型/新建决定后，未匹配新行从红转黄——见 R08 的红行定义）
 * - 完成文案：已落位/待落位分开写；顺手办完只列非 0 项、顿号拼接
 * - B02：未处理红行计数（红档未决 + 已匹配重复未选行）与导入按钮文案
 * - B04：文件内重复分组（后端 duplicate 字段优先，缺失时按同名同语种/同点位同语种推导）
 * - B07：完成步翻译结果一行（已生成 N 条译稿 / 未翻译：原因）
 * - B11：媒体格式支持判定（wav/m4a 不算配上；后端 formatStatus 优先，缺失时按扩展名）
 * - C03：重复分组按后端 rowNos 全组算（已选行不在当前列表时仍推得出已选行），
 *   文案区分已选/已并入；核对步列表用全量行把已处置的重复组补齐显示
 * - C05：步骤条当前步滚入可视区的目标 scrollLeft 计算
 * - C06：预览步按 apply 的计数口径预演新增/更新条数（与完成页同数）；
 *   完成页媒体拆开写（图片/视频与讲解音频分开，合计与后端 mediaAttached 一致）
 * - 第四轮 C06：新建点位数按 resolution='create' 计（含歧义/冲突行选新建），
 *   落位列表与已落位数同源（newPoiGroups）；预览五格改由行数据现算
 *   （previewFigures），预览/按钮/完成页三处数字同源
 */

export type WizardStep = 'upload' | 'map' | 'check' | 'preview' | 'done'

export const WIZARD_STEPS: { id: WizardStep; label: string }[] = [
  { id: 'upload', label: '上传' },
  { id: 'map', label: '认值' },
  { id: 'check', label: '核对' },
  { id: 'preview', label: '落位' },
  { id: 'done', label: '完成' },
]

export type Band = 'green' | 'yellow' | 'red'

/** 与服务端 band 口径一致：绿 ≥85、黄 60–84、红 <60 */
export function bandOf(confidence: number): Band {
  if (confidence >= 85) return 'green'
  if (confidence >= 60) return 'yellow'
  return 'red'
}

/**
 * C05：步骤条当前步滚入可视区的目标 scrollLeft——尽量让当前步居中，
 * 两头 clamp 到 [0, maxScrollLeft]；容器装得下（max≤0）时返回 0。
 */
export function stepScrollLeft(input: {
  itemLeft: number
  itemWidth: number
  containerWidth: number
  maxScrollLeft: number
}): number {
  const max = Math.max(0, input.maxScrollLeft)
  const centered = input.itemLeft - (input.containerWidth - input.itemWidth) / 2
  return Math.min(Math.max(0, centered), max)
}

export interface RowEdit {
  title?: string
  typeName?: string
}

export interface RowLike {
  diff: string
  conflictReason?: string | null
  confidence: number
  band: Band
  after: { title: string }
  resolution?: string | null
}

/**
 * 行内编辑后重算：标题从空改成有 → 不再是「缺名称」红行，至少黄；
 * 未匹配行选了「新建」且有名称有类型 → 黄（可入库但建议看一眼）；
 * 其余保持服务端给的分，只按新标题是否为空调整下限/上限。
 */
export function recomputeAfterEdit(
  row: RowLike,
  edit: RowEdit,
): { confidence: number; band: Band } {
  const title = (edit.title ?? row.after.title).trim()
  let confidence = row.confidence
  if (!title) {
    confidence = Math.min(confidence, 30)
    return { confidence, band: 'red' }
  }
  if (row.diff === 'unmatched' && row.resolution === 'create') {
    confidence = Math.max(confidence, 60)
  } else if (confidence < 60 && !row.conflictReason) {
    confidence = Math.max(confidence, 60)
  }
  if (row.conflictReason === 'ambiguous_match' || row.conflictReason === 'duplicate_in_file') {
    // 歧义/文件内重复必须人选过才解除：没选分辨率时保持红
    if (!row.resolution || row.resolution === 'apply') return { confidence, band: row.band }
  }
  return { confidence, band: bandOf(confidence) }
}

/** 歧义行可选的决定（R10）：候选点位之外补「新建」「跳过」 */
export const AMBIGUOUS_ACTIONS = [
  { resolution: 'create', label: '新建' },
  { resolution: 'skip', label: '跳过' },
] as const

export interface ApplyResultLike {
  created: number
  updated: number
  newPois: number
  placedPois?: number
  summariesDerived: number
  voiceQueued: number
  typesCreated: number
  mediaAttached: number
  staleAudio: number
  /** B07：自动译稿条数与说明（apply 返回已有字段，完成页必须写出来） */
  translationsQueued?: number
  translationNote?: string | null
  /** B11：格式不支持没挂上的音频条数（apply 返回，完成页如实写出） */
  mediaUnsupported?: number
}

/** R28：完成标题——已落位与待落位分开写，不再把落过位的也叫待落位 */
export function doneHeadline(r: ApplyResultLike): string {
  const head = `已导入 ${r.created + r.updated} 条`
  if (!r.newPois) return head
  const placed = Math.min(r.placedPois ?? 0, r.newPois)
  const waiting = r.newPois - placed
  const parts = [head, `新建 ${r.newPois} 个点位`]
  if (placed > 0) parts.push(`已落位 ${placed} 个`)
  if (waiting > 0) parts.push(`待落位 ${waiting} 个`)
  return parts.join('，')
}

/**
 * R28：顺手办完——只列非 0 项，顿号拼接；全 0 时返回 null（整段不显示）。
 * C06：媒体拆分（mediaSplit，由 doneMediaSplit 按清单推算）给出时图片/视频与
 * 讲解音频分开写，两项合计必须等于后端 mediaAttached；没给拆分时沿用合计口径。
 */
export function doneExtras(
  r: ApplyResultLike,
  mediaSplit?: { audio: number; visual: number } | null,
): string | null {
  const items: string[] = []
  if (r.summariesDerived > 0) items.push(`给 ${r.summariesDerived} 个点位自动摘了简介`)
  if (r.voiceQueued > 0) items.push(`${r.voiceQueued} 个点位的讲解音频已排队生成`)
  if (r.typesCreated > 0) items.push(`新建了 ${r.typesCreated} 个类型`)
  if (mediaSplit) {
    if (mediaSplit.visual > 0) items.push(`${mediaSplit.visual} 个图片/视频已挂到点位上`)
    if (mediaSplit.audio > 0) items.push(`${mediaSplit.audio} 条讲解音频已挂上`)
  } else if (r.mediaAttached > 0) {
    items.push(`${r.mediaAttached} 个图片/视频已挂到点位上`)
  }
  if (items.length === 0) return null
  return `导入时顺手办完：${items.join('、')}`
}

/** B07：完成步翻译结果——生成了就写条数，没生成就把接口给的原因写出来，不许空白 */
export function doneTranslationLine(r: ApplyResultLike): string | null {
  if ((r.translationsQueued ?? 0) > 0)
    return `已生成 ${r.translationsQueued} 条译稿（机器翻译，待审）`
  if (r.translationNote) return `未翻译：${r.translationNote}`
  return null
}

/** B11：完成步未挂音频——格式不支持的条数如实写出，不静默 */
export function doneMediaLine(r: ApplyResultLike): string | null {
  if ((r.mediaUnsupported ?? 0) > 0)
    return `未挂 ${r.mediaUnsupported} 条音频：格式不支持（只收 mp3 / opus）`
  return null
}

// ───────────────────────── B04：文件内重复行 ─────────────────────────

/** 重复分组只需要行上这几个字段（ImportRow 的结构子集，方便单测构造） */
export interface DupRowLike {
  id: string
  sheet: string
  rowNo: number
  key: string
  lang: string | null
  diff: string
  conflictReason?: string | null
  resolution?: string | null
  match?: { poiId: string } | null
  /** 预览步落位后行上带的像素坐标（落位列表与已落位数按组判定时用） */
  pixel?: { x: number; y: number } | null
  /**
   * 后端字段（0027 轮定版形状）：文件内重复组元数据。kind 区分已匹配/未匹配，
   * rowNos 为同组全部行号（含本行、升序），primaryRowNo 为主行行号；
   * 不是重复行为 null/缺省。缺失时前端按同名同语种、同点位同语种推导分组。
   */
  duplicate?: {
    kind?: 'matched' | 'unmatched'
    name?: string
    rowNos: number[]
    primaryRowNo?: number
    isPrimary?: boolean
  } | null
}

export interface DuplicateGroup {
  /** 组内成员（行号升序；只含传入行里实际在的成员，缺席成员见 rowNos） */
  members: { id: string; rowNo: number }[]
  /** 全组行号：后端 duplicate.rowNos 优先（含不在当前列表里的成员），缺失时为成员行号 */
  rowNos: number[]
  /** true=多行对上同一点位同一语种（要选一行用）；false=同名未匹配重复（跳过/合并） */
  matched: boolean
  /** 已匹配重复：被选用的一行；还没选为 null（整组算未处理）。已选行不在传入行里时按缺席推断 */
  chosenRowNo: number | null
  /** 未匹配重复：合并目标（第一组那一行，未被标重复的一行） */
  targetRowNo: number | null
  targetRowId: string | null
  /** 未匹配重复：已并入主行的成员行号（resolution=merge） */
  mergedRowNos: number[]
}

/** 推导分组用的轻量折叠（只做兜底，后端 duplicate 字段在时不走这条） */
function foldKeyLoose(t: string): string {
  return t.trim().toLowerCase().replace(/\s+/g, '')
}

function buildGroup(members: readonly DupRowLike[]): DuplicateGroup {
  const sorted = [...members].sort((a, b) => a.rowNo - b.rowNo)
  // 后端 duplicate.kind 在时以它为准（定版形状），缺失时按有没有对上点位推导
  const backendKind = sorted.find((m) => m.duplicate?.kind)?.duplicate?.kind
  const matched = backendKind ? backendKind === 'matched' : sorted.some((m) => m.match)
  // C03：全组行号以后端 rowNos 为准——核对步列表是 needsDecision 子集，
  // 已选行（diff 变 new/update）不在列表里，只按成员算会把整组算小、丢掉已选行
  const canonicalNos = [
    ...new Set([
      ...sorted.flatMap((m) => m.duplicate?.rowNos ?? []),
      ...sorted.map((m) => m.rowNo),
    ]),
  ].sort((a, b) => a - b)
  const chosen = sorted.find(
    (m) => m.resolution === 'apply' || m.resolution === 'overwrite' || m.resolution === 'create',
  )
  let chosenRowNo: number | null = matched ? (chosen?.rowNo ?? null) : null
  if (matched && chosenRowNo === null) {
    // C03：已选行缺席时的推断——后端选行后自动 skip 其余成员，所以「在场的成员
    // 全部是 skip、且恰好缺一行」只能是缺的那行被选了（没人选时成员 resolution 为空）
    const present = new Set(sorted.map((m) => m.rowNo))
    const missing = canonicalNos.filter((n) => !present.has(n))
    if (missing.length === 1 && sorted.length > 0 && sorted.every((m) => m.resolution === 'skip'))
      chosenRowNo = missing[0] ?? null
  }
  const primary =
    sorted.find((m) => m.duplicate?.isPrimary) ??
    sorted.find((m) => m.conflictReason !== 'duplicate_in_file') ??
    sorted[0]
  const primaryRowNo =
    sorted.find((m) => m.duplicate?.primaryRowNo)?.duplicate?.primaryRowNo ?? primary?.rowNo ?? null
  return {
    members: sorted.map((m) => ({ id: m.id, rowNo: m.rowNo })),
    rowNos: canonicalNos,
    matched,
    chosenRowNo,
    targetRowNo: matched ? null : primaryRowNo,
    targetRowId: matched ? null : (primary?.id ?? null),
    mergedRowNos: matched ? [] : sorted.filter((m) => m.resolution === 'merge').map((m) => m.rowNo),
  }
}

/**
 * 找出所有文件内重复组：
 * 1) 行上带后端 duplicate.rowNos 的，按（表、行号组）聚组；
 * 2) 其余行兜底推导——对上同一点位同一语种的多行必为已匹配重复；
 *    同名同语种的多行、且至少一行被标 duplicate_in_file，为未匹配重复。
 */
export function duplicateGroups(rows: readonly DupRowLike[]): DuplicateGroup[] {
  const groups: DuplicateGroup[] = []
  const grouped = new Set<string>()
  const byBackend = new Map<string, DupRowLike[]>()
  for (const r of rows) {
    const nos = r.duplicate?.rowNos
    if (nos && nos.length > 1) {
      const k = `${r.sheet}|${[...nos].sort((a, b) => a - b).join(',')}`
      const arr = byBackend.get(k) ?? []
      arr.push(r)
      byBackend.set(k, arr)
    }
  }
  for (const ms of byBackend.values()) {
    if (ms.length < 2) continue
    groups.push(buildGroup(ms))
    for (const m of ms) grouped.add(m.id)
  }
  const rest = rows.filter((r) => !grouped.has(r.id))
  const poiBuckets = new Map<string, DupRowLike[]>()
  const nameBuckets = new Map<string, DupRowLike[]>()
  for (const r of rest) {
    const bucket = r.match ? poiBuckets : nameBuckets
    const k = r.match
      ? `${r.match.poiId}|${r.lang ?? ''}`
      : `${r.sheet}|${foldKeyLoose(r.key)}|${r.lang ?? ''}`
    const arr = bucket.get(k) ?? []
    arr.push(r)
    bucket.set(k, arr)
  }
  for (const ms of poiBuckets.values()) if (ms.length > 1) groups.push(buildGroup(ms))
  for (const ms of nameBuckets.values())
    if (ms.length > 1 && ms.some((m) => m.conflictReason === 'duplicate_in_file'))
      groups.push(buildGroup(ms))
  return groups
}

/** 行 id → 所在重复组（不在组里就没有） */
export function duplicateGroupByRowId(rows: readonly DupRowLike[]): Map<string, DuplicateGroup> {
  const map = new Map<string, DuplicateGroup>()
  for (const g of duplicateGroups(rows)) for (const m of g.members) map.set(m.id, g)
  return map
}

/**
 * B04/C03 文案：重复行要把状态写清——
 * 已匹配：没选写「先选一行用」；选定后被选行写「已选这一行」、其余写「已选第 N 行，这一行不导入」。
 * 未匹配：统一叫「表里重名」（对新点位不提同一点位/同一语种）；并入的行写明并入哪一行、
 * 介绍以哪行为准（合并按行序写、同语种后面的行覆盖前面的行）。
 */
export function duplicateHint(row: DupRowLike, g: DuplicateGroup): string {
  const others = g.rowNos.filter((n) => n !== row.rowNo)
  if (g.matched) {
    if (g.chosenRowNo !== null)
      return g.chosenRowNo === row.rowNo ? '已选这一行' : `已选第 ${g.chosenRowNo} 行，这一行不导入`
    return `第 ${others.join('、')} 行与这一行对上了同一点位，内容不同，先选一行用`
  }
  if (row.resolution === 'merge' && g.targetRowNo !== null)
    return `并入第 ${g.targetRowNo} 行的新点位，介绍以第 ${row.rowNo} 行为准`
  if (row.conflictReason === 'duplicate_in_file') return `表里重名：与第 ${g.targetRowNo} 行同名`
  if (g.mergedRowNos.length > 0)
    return `表里重名：与第 ${others.join('、')} 行同名，只会新建这一个点位；第 ${g.mergedRowNos.join('、')} 行的内容并入这一行（同语种以后面的行为准）`
  return `表里重名：与第 ${others.join('、')} 行同名，只会新建这一个点位`
}

/**
 * C03：核对步要显示的行——rows(needsDecision) 只回还没决定的行，已选的
 * 已匹配重复行（diff 变 new/update）会被过滤掉，整组状态就拼不出来。
 * 用全量行把「已经动过的」重复组补齐：组里任一成员在待决定列表里、
 * 或任一成员已经有处置（选行/合并/跳过等），整组都留在列表里，
 * 按表与行号排序让组员相邻。非重复行维持原样（处置完就离开列表）。
 */
export function checkListRows<T extends DupRowLike>(
  decisionRows: readonly T[],
  allRows: readonly T[],
): T[] {
  if (allRows.length === 0) return [...decisionRows]
  const byId = new Map(allRows.map((r) => [r.id, r]))
  const shown = new Map(decisionRows.map((r) => [r.id, r]))
  for (const g of duplicateGroups(allRows)) {
    const engaged =
      g.chosenRowNo !== null ||
      g.members.some((m) => shown.has(m.id)) ||
      g.members.some((m) => (byId.get(m.id)?.resolution ?? null) !== null)
    if (!engaged) continue
    for (const m of g.members) {
      if (shown.has(m.id)) continue
      const r = byId.get(m.id)
      if (r) shown.set(m.id, r)
    }
  }
  return [...shown.values()].sort((a, b) =>
    a.sheet === b.sheet ? a.rowNo - b.rowNo : a.sheet < b.sheet ? -1 : 1,
  )
}

// ───────────────────────── B02：未处理红行与导入按钮 ─────────────────────────

/**
 * 未处理行 id 集合：红档且没给决定（与服务端 isUnresolvedRed 同口径），
 * 外加已匹配重复组里还没选行的全部成员（人选前整组未处理）。
 * band 传展示口径（行内编辑本地重算后的 band）。
 */
export function unhandledRedIds(rows: readonly (DupRowLike & { band: Band })[]): Set<string> {
  const ids = new Set<string>()
  for (const r of rows) if (r.band === 'red' && !r.resolution) ids.add(r.id)
  for (const g of duplicateGroups(rows))
    if (g.matched && g.chosenRowNo === null) for (const m of g.members) ids.add(m.id)
  return ids
}

/**
 * 将新建的点位分组（第四轮 C06 口径）：与服务端 apply 的新建集合一致——
 * resolution='create' 且没命中既有点位的行，按名称折叠分组（近似服务端
 * raw.group），一个组建一个点位。不看 diff：歧义/冲突行被处置为「新建」
 * 时 diff 仍是 conflict，旧口径只数 diff='unmatched' 会漏掉它（按钮写 1、
 * 完成页写 2 的病灶）；未处置的行（resolution 为空）服务端不会建，不计。
 */
export function newPoiGroups<T extends DupRowLike>(rows: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const r of rows) {
    if (r.resolution !== 'create' || r.match?.poiId) continue
    const k = foldKeyLoose(r.key)
    const members = groups.get(k)
    if (members) members.push(r)
    else groups.set(k, [r])
  }
  return groups
}

/** 落位步要列的新点位：每个新建组取第一行作代表，与 countNewPois 同源同数 */
export function newPoiRows<T extends DupRowLike>(rows: readonly T[]): T[] {
  return [...newPoiGroups(rows).values()].map((members) => members[0] as T)
}

/** 将新建的点位数（行是点位×语种，点位按名数；口径见 newPoiGroups） */
export function countNewPois(rows: readonly DupRowLike[]): number {
  return newPoiGroups(rows).size
}

/**
 * 已落位的新点位数：同名行里任一行带了像素坐标就算这个点位落过位
 * （像素记在落位时选中的代表行上，代表行随处置变化可能换人，按名兜底）
 */
export function placedNewPoiCount(rows: readonly DupRowLike[]): number {
  const groupKeys = new Set(newPoiGroups(rows).keys())
  const placed = new Set<string>()
  for (const r of rows) {
    const k = foldKeyLoose(r.key)
    if (r.pixel && groupKeys.has(k)) placed.add(k)
  }
  return placed.size
}

/**
 * 小问题2 + B02：导入按钮文案——有未处理红行时直接写「还有 N 行必须处理」；
 * 否则写清新建点位数（stats.new/update 是条数口径，不是点位数，别混）。
 */
export function applyButtonLabel(input: {
  redCount: number
  newPois: number
  addedTexts: number
  updatedTexts: number
}): string {
  if (input.redCount > 0) return `还有 ${input.redCount} 行必须处理`
  const parts: string[] = []
  if (input.newPois > 0) parts.push(`新建 ${input.newPois} 个点位`)
  parts.push(`新增 ${input.addedTexts} 条`, `更新 ${input.updatedTexts} 条`)
  return `导入：${parts.join('，')}`
}

// ───────────────────────── C06：按 apply 口径预演条数 ─────────────────────────

/** 预演只需要行上这几个字段（ImportRow 的结构子集） */
export interface ApplyRowLike extends DupRowLike {
  langBand?: 'high' | 'medium' | 'low'
  langDecidedBy?: 'auto' | 'user'
  after?: {
    title?: string | null
    summary?: string | null
    body?: string | null
    script?: string | null
  } | null
}

const APPLY_GO = new Set(['apply', 'overwrite', 'create', 'merge'])

/**
 * C06：预演 apply 的新增/更新条数，与完成页 created/updated 同口径——
 * 「条」数的是写动的点位文本（点位 × 语种）：一条文本此前不存在（既有点位的新语种、
 * 新建点位自带的文本）算新增；已存在的文本被改动算更新。
 * 服务端 apply 的算法在此复刻（行序即写入序）：
 * diff=unchanged 先出局；resolution 不在 {apply,overwrite,create,merge}、没语种、
 * 语种自动判定且低档、找不到落点（匹配点位/新建组/合并主行没建点位）都不写；
 * 同一（点位，语种）被多行写时第一行按有无既有文本算新增/更新，
 * 后续行（合并行覆盖主行）内容不同算更新、相同不算。
 * 新建点位的分组按名称折叠近似服务端的 raw.group（与 countNewPois 同假设：
 * 表里同名行要么是同一点位的多语种行，要么已被重复分组接管）。
 */
export function predictApplyCounts(rows: readonly ApplyRowLike[]): {
  created: number
  updated: number
} {
  const groupById = duplicateGroupByRowId(rows)
  const bySheetRowNo = new Map(rows.map((r) => [`${r.sheet}|${r.rowNo}`, r]))
  const targetOf = (r: ApplyRowLike): string | null => {
    if (r.match?.poiId) return `poi:${r.match.poiId}`
    if (r.resolution === 'create') return `new:${foldKeyLoose(r.key)}`
    if (r.resolution === 'merge') {
      const g = groupById.get(r.id)
      const primary =
        g && g.targetRowNo !== null ? bySheetRowNo.get(`${r.sheet}|${g.targetRowNo}`) : undefined
      if (primary && !primary.match?.poiId && primary.resolution === 'create')
        return `new:${foldKeyLoose(primary.key)}`
      return null
    }
    return null
  }
  // 既有文本集合：匹配点位上 diff=update 的行说明该（点位，语种）已有文本
  const existing = new Set<string>()
  for (const r of rows)
    if (r.match?.poiId && r.diff === 'update') existing.add(`poi:${r.match.poiId}|${r.lang ?? ''}`)
  const sig = (r: ApplyRowLike): string =>
    [r.after?.title ?? '', r.after?.summary ?? '', r.after?.body ?? '', r.after?.script ?? '']
      .map((s) => s.trim())
      .join('\u0001')
  const written = new Map<string, string>()
  let created = 0
  let updated = 0
  for (const r of rows) {
    if (r.diff === 'unchanged') continue
    if (!r.resolution || !APPLY_GO.has(r.resolution)) continue
    if (!r.lang) continue
    if (r.langDecidedBy === 'auto' && r.langBand === 'low') continue
    const target = targetOf(r)
    if (!target) continue
    const k = `${target}|${r.lang}`
    const prev = written.get(k)
    if (prev !== undefined) {
      if (prev !== sig(r)) updated += 1
    } else if (existing.has(k)) {
      updated += 1
    } else {
      created += 1
    }
    written.set(k, sig(r))
  }
  return { created, updated }
}

/**
 * 预览步五格统计（第四轮 C06）：全部从行数据现算，与按钮/完成页同源，不再读
 * batch.stats 的 diff 旧口径（旧口径下 s5 显示「新增 0 / 未匹配 3」、按钮却是
 * 「新增 3 条」）。五格含义：
 * - 新增/更新：predictApplyCounts 预演的将写动条数，与按钮文案、完成页
 *   「已导入 N 条」同数；
 * - 无变化：diff='unchanged' 的行数（写不写都不变，与服务端 unchanged 同义）；
 * - 冲突待选/未匹配待定：还没给处置（resolution 为空）的冲突行/未匹配行数——
 *   是「待决定」计数，处置完即归零，不再把已决定新建的行算进「未匹配」。
 */
export function previewFigures(rows: readonly ApplyRowLike[]): {
  created: number
  updated: number
  unchanged: number
  conflictPending: number
  unmatchedPending: number
} {
  const { created, updated } = predictApplyCounts(rows)
  let unchanged = 0
  let conflictPending = 0
  let unmatchedPending = 0
  for (const r of rows) {
    if (r.diff === 'unchanged') unchanged += 1
    else if (!r.resolution && r.diff === 'conflict') conflictPending += 1
    else if (!r.resolution && r.diff === 'unmatched') unmatchedPending += 1
  }
  return { created, updated, unchanged, conflictPending, unmatchedPending }
}

// ───────────────────────── B11：媒体格式 ─────────────────────────

export interface MediaFileLike {
  fileName: string
  poiName: string
  matched: boolean
  /**
   * 后端字段（定版形状）：格式不受支持（音频只收 mp3 / opus，wav / m4a 为 true）。
   * 缺失时按 formatStatus、再按扩展名判定兜底。
   */
  unsupported?: boolean | null
  formatStatus?: 'supported' | 'unsupported' | null
}

/** 这个媒体文件能不能挂上点位：格式不支持的永远不算「已配上」 */
export function mediaSupport(m: MediaFileLike): 'ok' | 'unsupported' {
  if (m.unsupported === true) return 'unsupported'
  if (m.formatStatus === 'unsupported') return 'unsupported'
  if (m.formatStatus === 'supported') return 'ok'
  const ext = m.fileName.split('.').pop()?.toLowerCase() ?? ''
  if (ext === 'wav' || ext === 'm4a') return 'unsupported'
  return 'ok'
}

/** 预览步媒体清单文案：配上数只数格式支持的；不支持的单列并给总数 */
export function mediaNotice(files: readonly MediaFileLike[]): {
  text: string
  hasUnsupported: boolean
} | null {
  if (files.length === 0) return null
  const unsupported = files.filter((f) => mediaSupport(f) === 'unsupported')
  const attached = files.filter((f) => f.matched && mediaSupport(f) === 'ok')
  const unmatched = files.filter((f) => !f.matched && mediaSupport(f) === 'ok')
  const parts = [`压缩包里 ${files.length} 个文件：${attached.length} 个已按文件名配上点位`]
  if (unsupported.length > 0)
    parts.push(
      `${unsupported.length} 个音频格式不支持（只收 mp3 / opus），不会挂上：${unsupported
        .map((f) => f.fileName)
        .join('、')}`,
    )
  if (unmatched.length > 0) parts.push(`没配上的：${unmatched.map((f) => f.fileName).join('、')}`)
  return { text: parts.join('；'), hasUnsupported: unsupported.length > 0 }
}

/**
 * C06：完成页媒体拆分——后端 apply 只回 mediaAttached 总数（图/视频 + 讲解音频的合计），
 * 拆分只能按批次清单推算：配上且格式支持的 mp3/opus 必然是讲解音频
 * （wav/m4a 不支持、不会挂上），音频数 = 这类文件数，图片/视频数 = 总数 − 音频数，
 * 两项合计恒等于后端总数。推算自相矛盾（音频推算数 > 总数，说明有文件没挂上）时
 * 返回 null，完成页退回合计口径，不硬拆。
 */
export function doneMediaSplit(
  files: readonly MediaFileLike[],
  attachedTotal: number,
): { audio: number; visual: number } | null {
  if (attachedTotal <= 0) return null
  const audio = files.filter((f) => {
    if (!f.matched || mediaSupport(f) !== 'ok') return false
    const ext = f.fileName.split('.').pop()?.toLowerCase() ?? ''
    return ext === 'mp3' || ext === 'opus'
  }).length
  if (audio > attachedTotal) return null
  return { audio, visual: attachedTotal - audio }
}
