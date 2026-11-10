/**
 * 导入向导的纯逻辑（R09/R10/R28/R31）：
 * - 五步与流水线对应：上传 → 认值（对列）→ 核对 → 落位（预览）→ 完成
 * - 行内改名/改类型后本地重算把握分（后端暂无 editRows/recompute 接口，
 *   规则与服务端 rowConfidence 同口径的简化版：改完名消掉「缺名称」红因，
 *   选定类型/新建决定后，未匹配新行从红转黄——见 R08 的红行定义）
 * - 完成文案：已落位/待落位分开写；顺手办完只列非 0 项、顿号拼接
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
