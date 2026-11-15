/**
 * 待办条与各页行过滤的纯逻辑（R02/R03）：待办项 → 目标页 + search 参数；
 * 各页从路由 search 读过滤键，按行判断。计数口径与服务端 progress 一致：
 * 讲解未生成 = 点位总数 − 有讲解音频的点位数；
 * 没英文（B10 统一口径，与 progress 的 missing_en SQL 逐条对齐）=
 * 默认语种正文非空、且任一 en* 语种都没有正文也没有标题的点位
 * （以点位为单位；项目没启用英文时计数为 0、过滤也不出）。
 */
import type { ProjectProgress } from '@zhijing/contract'

export type TodoKey = 'photo' | 'audio' | 'en' | 'type' | 'offline'

export const TODO_KEYS: readonly TodoKey[] = ['photo', 'audio', 'en', 'type', 'offline']

export function parseTodo(raw: string | null | undefined): TodoKey | null {
  return TODO_KEYS.includes(raw as TodoKey) ? (raw as TodoKey) : null
}

/** 过滤横幅文案：「只看…」 */
export const TODO_FILTER_LABEL: Record<TodoKey, string> = {
  photo: '只看缺照片的点位',
  audio: '只看讲解未生成的点位',
  en: '只看没英文的点位',
  type: '只看类型待确认的点位',
  offline: '只看离线的设备',
}

export interface TodoItemDef {
  key: TodoKey
  /** 展示文案（含计数） */
  text: string
  count: number
  to: '/space' | '/content' | '/devices'
  search: Record<string, string>
}

export function buildTodoItems(
  progress:
    | Pick<
        ProjectProgress,
        'pois' | 'poisWithAudio' | 'poisMissingPhoto' | 'poisMissingEn' | 'poisTypeUnconfirmed'
      >
    | undefined,
  offlineCount?: number,
): TodoItemDef[] {
  const items: TodoItemDef[] = []
  if (progress && progress.poisMissingPhoto > 0)
    items.push({
      key: 'photo',
      text: `${progress.poisMissingPhoto} 个点位缺照片`,
      count: progress.poisMissingPhoto,
      to: '/space',
      search: { todo: 'photo' },
    })
  const missingAudio = progress ? Math.max(0, progress.pois - progress.poisWithAudio) : 0
  if (progress && missingAudio > 0)
    items.push({
      key: 'audio',
      text: `${missingAudio} 个点位讲解未生成`,
      count: missingAudio,
      to: '/content',
      search: { todo: 'audio' },
    })
  if (progress && progress.poisMissingEn > 0)
    items.push({
      key: 'en',
      text: `${progress.poisMissingEn} 个点位没英文`,
      count: progress.poisMissingEn,
      to: '/content',
      search: { todo: 'en' },
    })
  if (progress && progress.poisTypeUnconfirmed > 0)
    items.push({
      key: 'type',
      text: `${progress.poisTypeUnconfirmed} 个点位类型待确认`,
      count: progress.poisTypeUnconfirmed,
      to: '/space',
      search: { todo: 'type' },
    })
  if (offlineCount)
    items.push({
      key: 'offline',
      text: `${offlineCount} 台屏离线`,
      count: offlineCount,
      to: '/devices',
      // status=offline 让设备页现有的状态筛选也落到离线档，todo 供横幅与行过滤用
      search: { todo: 'offline', status: 'offline' },
    })
  return items
}

/** 空间页：类型待确认按点位自身字段判；缺照片按点位媒体里有没有图片判（调用方查 media.ofPoi） */
export function poiMatchesTodo(
  poi: { typeUnconfirmed?: boolean },
  todo: TodoKey | null,
  hasPhoto?: boolean,
): boolean {
  if (!todo) return true
  if (todo === 'type') return poi.typeUnconfirmed === true
  // hasPhoto 未查清（undefined）时先不过滤掉，等媒体查询回来再收紧，避免整表一闪而空
  if (todo === 'photo') return hasPhoto !== true
  return true
}

export interface MatrixCellLike {
  text?: { title?: string; body?: string } | null | undefined
  audio?: { status?: string } | null | undefined
}

export interface MatrixRowLike {
  cells: Record<string, MatrixCellLike | undefined>
}

/**
 * 内容页行过滤：讲解未生成 = 任一启用语种没有可用音频（与 progress 的
 * 「有讲解音频点位数」互补口径按行近似：默认语种缺音频即算）；
 * 没英文 = 与 progress 的 missing_en 同一口径（B10）：默认语种正文非空，
 * 且所有 en* 语种格都没有正文、也没有标题（空白按未填计，与 SQL 的 trim 一致）。
 * 旧谓词只看英文格有没有标题：既把「有英文正文、没标题」的行误列，也把
 * 「连默认语种正文都没有」的行误列，行数大于待办计数。
 */
export function matrixRowMatchesTodo(
  row: MatrixRowLike,
  todo: TodoKey | null,
  langs: readonly { lang: string; isDefault?: boolean }[],
): boolean {
  if (!todo) return true
  if (todo === 'audio') {
    const def = langs.find((l) => l.isDefault) ?? langs[0]
    if (!def) return false
    const cell = row.cells[def.lang]
    return !cell?.audio || cell.audio.status === 'missing' || cell.audio.status === 'failed'
  }
  if (todo === 'en') {
    const enLangs = langs.filter((l) => l.lang.toLowerCase().startsWith('en'))
    if (!enLangs.length) return false
    const def = langs.find((l) => l.isDefault) ?? langs[0]
    if (!def) return false
    const defBody = row.cells[def.lang]?.text?.body
    if (!defBody?.trim()) return false
    const hasEn = enLangs.some((l) => {
      const text = row.cells[l.lang]?.text
      return !!text && (!!text.body?.trim() || !!text.title?.trim())
    })
    return !hasEn
  }
  return true
}

/** 设备页行过滤：离线 = 行状态属于离线/从未上线（与 fleet 的 offline 档一致） */
export function deviceStateMatchesTodo(state: string, todo: TodoKey | null): boolean {
  if (!todo) return true
  if (todo === 'offline') return state === 'offline' || state === 'never'
  return true
}
