import type { ProjectLanguage, TtsJob } from '@zhijing/contract'

/**
 * 批量生成讲解语音（二期 2C）的纯逻辑：
 * 范围 → 请求体、估算按钮文案与可用状态、进度数字、取消 / 重试条件、失败明细。
 * 组件只负责把这里算出来的东西摆出来。
 */

export type BatchScope = 'single' | 'selected' | 'space' | 'project'
type Lang = ProjectLanguage['lang']

export interface BatchScopeState {
  projectId: string
  scope: BatchScope
  /** 「选中几个」勾的点位 */
  poiIds: readonly string[]
  /** 「一个点位」当前选中的点位；没有上下文时为 null */
  currentPoiId: string | null
  /** 「整个空间」选的空空间 */
  spaceId: string | null
  langs: readonly Lang[]
}

/** 范围 → POST /v1/voice/estimate 与 /generate 的请求体 */
export function voiceScopeOf(state: BatchScopeState): {
  projectId: string
  mode: 'selected' | 'all'
  poiIds?: string[]
  spaceId?: string
  langs: Lang[]
} {
  const langs = [...state.langs]
  switch (state.scope) {
    case 'single':
      return {
        projectId: state.projectId,
        mode: 'selected',
        poiIds: state.currentPoiId ? [state.currentPoiId] : [],
        langs,
      }
    case 'selected':
      return { projectId: state.projectId, mode: 'selected', poiIds: [...state.poiIds], langs }
    case 'space':
      return {
        projectId: state.projectId,
        mode: 'all',
        ...(state.spaceId ? { spaceId: state.spaceId } : {}),
        langs,
      }
    case 'project':
      return { projectId: state.projectId, mode: 'all', langs }
  }
}

/** 这个范围现在能不能去估算：没有点位 / 没有空间 / 没选语种时不去打扰服务端 */
export function canEstimate(state: BatchScopeState): boolean {
  if (!state.langs.length) return false
  if (state.scope === 'single') return Boolean(state.currentPoiId)
  if (state.scope === 'selected') return state.poiIds.length > 0
  if (state.scope === 'space') return Boolean(state.spaceId)
  return true
}

/** 请求指纹：同一个范围与语种重试复用幂等键，改了范围就是新的一次 */
export function scopeFingerprint(state: BatchScopeState): string {
  const scope = voiceScopeOf(state)
  return JSON.stringify([
    scope.projectId,
    scope.mode,
    scope.poiIds ?? [],
    scope.spaceId ?? null,
    scope.langs,
  ])
}

export interface EstimateLike {
  items: number
  toSynthesize: number
  skipped: number
  chars: number
  provider: string | null
}

/** 主按钮写结果：生成 12 条语音；下一行：跳过 3 条已有（含服务端去重与本地已有成品） */
export function estimateCopy(
  estimate: EstimateLike | null | undefined,
  alreadyReady = 0,
): {
  primary: string
  skip: string | null
} {
  if (!estimate) return { primary: '生成语音', skip: null }
  const skipped = estimate.skipped + alreadyReady
  return {
    primary: `生成 ${estimate.toSynthesize} 条语音`,
    skip: skipped > 0 ? `跳过 ${skipped} 条已有` : null,
  }
}

export interface MatrixCellLike {
  text: unknown
  audio: { status: string }
}
export interface MatrixRowLike {
  poiId: string
  spaceId: string
  name?: string
  placed?: boolean
  cells: Record<string, MatrixCellLike>
}

function inScope(row: MatrixRowLike, state: BatchScopeState): boolean {
  if (state.scope === 'single') return row.poiId === state.currentPoiId
  if (state.scope === 'selected') return state.poiIds.includes(row.poiId)
  if (state.scope === 'space') return row.spaceId === state.spaceId
  return true
}

/**
 * 范围里已经能直接用的成品条数。估算接口的 items 只算「要处理的」，
 * 已有 ready 音频不会出现在里面，所以「跳过 N 条已有」要按内容表自己数。
 * 只数选中的语种；没有文字或音频不是 ready/locked 的不算。
 */
export function alreadyReadyCount(rows: readonly MatrixRowLike[], state: BatchScopeState): number {
  let count = 0
  for (const row of rows) {
    if (!inScope(row, state)) continue
    for (const lang of state.langs) {
      const cell = row.cells[lang]
      if (!cell?.text) continue
      if (cell.audio.status === 'ready' || cell.audio.status === 'locked') count += 1
    }
  }
  return count
}

/** 一条缺稿原因：哪个语种、缺哪些点位 */
export interface MissingTextGroup {
  lang: Lang
  pois: Array<{ poiId: string; name: string; spaceId: string; placed: boolean }>
}

/**
 * 当前范围、当前语种下还没写稿的点位，按语种分组。
 * 估算接口只给「可生成条数」，不说为什么是 0；这里用内容表算出原因，不改接口。
 */
export function missingTextGroups(
  rows: readonly MatrixRowLike[],
  state: BatchScopeState,
): MissingTextGroup[] {
  const inRange = rows.filter((row) => inScope(row, state))
  const groups: MissingTextGroup[] = []
  for (const lang of state.langs) {
    const pois = inRange
      .filter((row) => !row.cells[lang]?.text)
      .map((row) => ({
        poiId: row.poiId,
        name: row.name ?? '',
        spaceId: row.spaceId,
        placed: row.placed ?? false,
      }))
    if (pois.length) groups.push({ lang, pois })
  }
  return groups
}

/** 「已有语音」只报一次：估算跳过的条数与内容表里的成品取大，避免重复相加 */
export function existingVoiceCount(
  estimate: EstimateLike | null | undefined,
  alreadyReady: number,
): number {
  return Math.max(estimate?.skipped ?? 0, alreadyReady)
}

export type VoiceButtonBlock = 'nothing' | 'running' | 'unconfigured' | 'no-estimate' | null

/** 主按钮为什么不可用：0 条可生成、正在生成、语音服务未开启、还没估算 */
export function voiceButtonBlock(input: {
  estimate: EstimateLike | null | undefined
  unconfigured: boolean
  running: boolean
}): VoiceButtonBlock {
  if (input.unconfigured) return 'unconfigured'
  if (!input.estimate) return 'no-estimate'
  if (input.estimate.toSynthesize === 0) return 'nothing'
  if (input.running) return 'running'
  return null
}

/** 语音服务是否没开：估算返回的 provider 为空（生成时还会再返回 outcome=unconfigured） */
export function isUnconfigured(estimate: EstimateLike | null | undefined): boolean {
  return Boolean(estimate) && estimate?.provider === null
}

export interface JobNumbers {
  done: number
  skipped: number
  failed: number
  total: number
  /** 已完成（合成 + 跳过 + 失败） */
  finished: number
  progress: number
}

export function jobNumbers(job: TtsJob): JobNumbers {
  const finished = job.done + job.skipped + job.failed
  return {
    done: job.done,
    skipped: job.skipped,
    failed: job.failed,
    total: job.total,
    finished,
    progress: job.total > 0 ? Math.min(1, finished / job.total) : 0,
  }
}

/** 取消 / 重试按钮只在服务端说还可以时出现 */
export function jobActions(job: TtsJob | null | undefined): {
  canCancel: boolean
  canRetry: boolean
} {
  return { canCancel: Boolean(job?.cancellable), canRetry: Boolean(job?.retryable) }
}

/** 批次状态的人话（进度标题） */
export function jobStatusLabel(job: TtsJob | null | undefined): string {
  if (!job) return ''
  switch (job.status) {
    case 'queued':
      return '排队中'
    case 'running':
      return '正在生成'
    case 'paused_quota':
      return '已暂停，等额度恢复'
    case 'cancelled':
      return '已取消没开始的条目'
    case 'done':
      return '生成完成'
    default:
      return '生成'
  }
}

/** 失败明细：poiTextId 换成「点位名 · 语种」，拿不到名字时只写行号，不露出内部 id */
export function failureRows(
  job: TtsJob | null | undefined,
  describe: (poiTextId: string) => string | null,
): Array<{ key: string; label: string; format: string }> {
  if (!job?.failures.length) return []
  return job.failures.map((failure, index) => ({
    key: `${failure.poiTextId}-${failure.format}-${index}`,
    label: describe(failure.poiTextId) ?? `第 ${index + 1} 条`,
    format: failure.format.toUpperCase(),
  }))
}

/** 语种全选 / 反选的下一步 */
export function toggleLang(langs: readonly Lang[], lang: Lang): Lang[] {
  return langs.includes(lang) ? langs.filter((item) => item !== lang) : [...langs, lang]
}
