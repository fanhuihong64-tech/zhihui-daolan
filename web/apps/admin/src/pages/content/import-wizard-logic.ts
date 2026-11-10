/**
 * 导入向导的纯逻辑（R09/R10/R28/R31；第二轮返工 B02/B04/B07/B11）：
 * - 五步与流水线对应：上传 → 认值（对列）→ 核对 → 落位（预览）→ 完成
 * - 行内改名/改类型后本地重算把握分（后端暂无 editRows/recompute 接口，
 *   规则与服务端 rowConfidence 同口径的简化版：改完名消掉「缺名称」红因，
 *   选定类型/新建决定后，未匹配新行从红转黄——见 R08 的红行定义）
 * - 完成文案：已落位/待落位分开写；顺手办完只列非 0 项、顿号拼接
 * - B02：未处理红行计数（红档未决 + 已匹配重复未选行）与导入按钮文案
 * - B04：文件内重复分组（后端 duplicate 字段优先，缺失时按同名同语种/同点位同语种推导）
 * - B07：完成步翻译结果一行（已生成 N 条译稿 / 未翻译：原因）
 * - B11：媒体格式支持判定（wav/m4a 不算配上；后端 formatStatus 优先，缺失时按扩展名）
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

/** R28：顺手办完——只列非 0 项，顿号拼接；全 0 时返回 null（整段不显示） */
export function doneExtras(r: ApplyResultLike): string | null {
  const items: string[] = []
  if (r.summariesDerived > 0) items.push(`给 ${r.summariesDerived} 个点位自动摘了简介`)
  if (r.voiceQueued > 0) items.push(`${r.voiceQueued} 个点位的讲解音频已排队生成`)
  if (r.typesCreated > 0) items.push(`新建了 ${r.typesCreated} 个类型`)
  if (r.mediaAttached > 0) items.push(`${r.mediaAttached} 个图片/视频已挂到点位上`)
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
  /** 组内成员（行号升序） */
  members: { id: string; rowNo: number }[]
  rowNos: number[]
  /** true=多行对上同一点位同一语种（要选一行用）；false=同名未匹配重复（跳过/合并） */
  matched: boolean
  /** 已匹配重复：被选用的一行；还没选为 null（整组算未处理） */
  chosenRowNo: number | null
  /** 未匹配重复：合并目标（第一组那一行，未被标重复的一行） */
  targetRowNo: number | null
  targetRowId: string | null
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
  const chosen = sorted.find(
    (m) => m.resolution === 'apply' || m.resolution === 'overwrite' || m.resolution === 'create',
  )
  const primary =
    sorted.find((m) => m.duplicate?.isPrimary) ??
    sorted.find((m) => m.conflictReason !== 'duplicate_in_file') ??
    sorted[0]
  const primaryRowNo =
    sorted.find((m) => m.duplicate?.primaryRowNo)?.duplicate?.primaryRowNo ?? primary?.rowNo ?? null
  return {
    members: sorted.map((m) => ({ id: m.id, rowNo: m.rowNo })),
    rowNos: sorted.map((m) => m.rowNo),
    matched,
    chosenRowNo: matched ? (chosen?.rowNo ?? null) : null,
    targetRowNo: matched ? null : primaryRowNo,
    targetRowId: matched ? null : (primary?.id ?? null),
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

/** B04 文案：重复行要写明与哪一行重名/重复，不再只说「同一点位同一语种出现多次」 */
export function duplicateHint(row: DupRowLike, g: DuplicateGroup): string {
  const others = g.rowNos.filter((n) => n !== row.rowNo)
  if (g.matched) {
    if (g.chosenRowNo !== null)
      return g.chosenRowNo === row.rowNo
        ? `已选这一行（同一点位共 ${g.rowNos.length} 行重复）`
        : `已选第 ${g.chosenRowNo} 行，这一行不导入`
    return `第 ${others.join('、')} 行与这一行对上了同一点位，内容不同，先选一行用`
  }
  if (row.conflictReason === 'duplicate_in_file')
    return `与第 ${g.targetRowNo} 行重名：同一点位、同一语种在表里出现多次`
  return `第 ${others.join('、')} 行与这一行重名，只会新建这一个点位`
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

/** 将新建的点位数：已决定新建的未匹配行按名称去重（行是点位×语种，点位按名数） */
export function countNewPois(rows: readonly DupRowLike[]): number {
  const keys = new Set<string>()
  for (const r of rows)
    if (r.diff === 'unmatched' && r.resolution === 'create') keys.add(foldKeyLoose(r.key))
  return keys.size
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
