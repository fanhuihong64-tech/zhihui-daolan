import type { RouteRecomputeRun, SpaceOperation } from '@zhijing/contract'
import { generateIdempotencyKey } from '@zhijing/core'
import { toUserFacingError } from '@zhijing/sdk'

/**
 * 空间编辑的操作记录与撤回（二期 2C）的纯逻辑：
 * 操作的人话说法、三种不可撤回的呈现、相对时间、快捷键走哪条撤销栈、幂等键的复用。
 * 界面只把这些结果摆出来，不在这里发请求。
 */

const nameOf = (snapshot: SpaceOperation['after'][number] | undefined) => {
  const name = snapshot?.name
  if (typeof name === 'string') return name
  return name?.zh
}

const firstName = (op: SpaceOperation) => nameOf(op.after[0]) ?? nameOf(op.before[0])

const quoted = (value: string | undefined) => (value ? `「${value}」` : '')

/** 一条操作的人话标题：挪了点位「X」、批量挪了 6 个点位、改了设备位… */
export function operationTitle(op: SpaceOperation): string {
  const count = op.targetIds.length
  const name = firstName(op)
  switch (op.kind) {
    case 'poi_move':
      return count > 1 ? `挪了 ${count} 个点位` : `挪了点位${quoted(name)}`
    case 'poi_batch_move':
      return `批量挪了 ${count} 个点位`
    case 'poi_update':
      return count > 1 ? `改了 ${count} 个点位的资料` : `改了点位${quoted(name)}的资料`
    case 'poi_create':
      return count > 1 ? `新建了 ${count} 个点位` : `新建了点位${quoted(name)}`
    case 'poi_delete':
      return count > 1 ? `删了 ${count} 个点位` : `删了点位${quoted(name)}`
    case 'slot_move':
      return count > 1 ? `挪了 ${count} 台设备位` : `挪了设备位${quoted(name)}`
    case 'slot_update':
      return count > 1 ? `改了 ${count} 台设备位` : `改了设备位${quoted(name)}`
    case 'undo':
      return '撤回了一次改动'
    default:
      return '改了这个空间'
  }
}

export type OperationUndoView =
  | { action: 'undo' }
  | { action: 'blocked'; note: string; tag?: string }
  | { action: 'none'; tag?: string }

/** 行尾该摆什么：能撤回 / 禁用形状 + 一句原因 / 不出按钮 */
export function operationUndoView(op: SpaceOperation): OperationUndoView {
  if (op.canUndo) return { action: 'undo' }
  switch (op.undoBlockedReason) {
    case 'already_undone':
      return { action: 'none', tag: '已撤回' }
    case 'conflict':
      return { action: 'blocked', note: '之后又被改过' }
    case 'forbidden':
      return { action: 'blocked', note: '没有设备位管理权限' }
    case 'superseded':
      return { action: 'none' }
    case null:
    case undefined:
      return { action: 'none' }
    default:
      return { action: 'none' }
  }
}

/** 多久前：刚刚 / N 分钟前 / N 小时前 / N 天前 / 月日 */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const then = new Date(iso).getTime()
  if (!Number.isFinite(then)) return ''
  const diff = Math.max(0, now - then)
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  if (diff < minute) return '刚刚'
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`
  if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`
  return new Date(then).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

/** 谁：自己写「我」，其余按成员名单；名单拿不到时只写「其他成员」，不露出用户 id */
export function actorLabel(
  userId: string | null,
  selfId: string | undefined,
  names: Readonly<Record<string, string>>,
): string {
  if (!userId) return '系统'
  if (selfId && userId === selfId) return '我'
  return names[userId] ?? '其他成员'
}

/** 冲突错误里带的对象 id；界面据此在地图上高亮。不是冲突时返回空数组 */
export function conflictTargetIds(error: unknown): string[] {
  const facing = toUserFacingError(error)
  if (facing.key !== 'OPERATION_CONFLICT') return []
  const data = facing.data as { targetIds?: unknown } | undefined
  return Array.isArray(data?.targetIds)
    ? data.targetIds.filter((id): id is string => typeof id === 'string')
    : []
}

/** 编辑页状态位置的一行重算说明（9.3） */
export function recomputeHint(run: RouteRecomputeRun | null | undefined): string | null {
  if (!run) return null
  if (run.status === 'deferred') return '编辑器正在改，保存后自动重算'
  if (run.status === 'failed') return '路网重算失败，稍后会自动再试'
  if (run.status === 'queued' || run.status === 'running') return '正在重算路网'
  if (run.mode === 'incremental')
    return `只重算了 ${run.affectedPairs} 条（共 ${run.totalPairs} 条）`
  switch (run.fallbackReason) {
    case 'cache_missing':
      return '第一次重算，整张路网都算了一遍'
    case 'cache_stale':
      return '路网被直接改过，缓存对不上，整张路网重算'
    case 'affected_too_many':
      return '改动影响面较大，整张路网重算'
    default:
      return '整张路网重算'
  }
}

/** 输入框、下拉、可编辑区域与抽屉里的按键不抢 Ctrl/⌘+Z */
export function isTypingTarget(target: unknown): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="textbox"]',
    ),
  )
}

export interface ShortcutEvent {
  key: string
  metaKey?: boolean
  ctrlKey?: boolean
  shiftKey?: boolean
  target?: unknown
}

/** Ctrl/⌘+Z 撤回、Ctrl/⌘+Shift+Z 与 Ctrl/⌘+Y 重做；别的按键返回 null */
export function undoShortcut(event: ShortcutEvent): 'undo' | 'redo' | null {
  if (!(event.metaKey || event.ctrlKey)) return null
  if (isTypingTarget(event.target)) return null
  const key = event.key.toLowerCase()
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo'
  if (key === 'y') return 'redo'
  return null
}

/**
 * 服务端「最近一次可撤回」对应的操作本体：按钮据此写「撤销：挪了点位「X」」。
 * 列表还没回来或该条已不可撤回时返回 null。
 */
export function latestUndoableOperation(
  items: readonly SpaceOperation[],
  latestId: string | null | undefined,
): SpaceOperation | null {
  if (!latestId) return null
  return items.find((op) => op.id === latestId) ?? null
}

/**
 * Ctrl/⌘+Z 先走谁：画路时是本地路网栈；本次会话有改动走本地命令栈；
 * 否则撤回服务端最近一次（刷新过页面、别人改的都能撤）。
 */
export function undoTarget(state: {
  roadsActive: boolean
  canLocalUndo: boolean
  canServerUndo: boolean
}): 'road' | 'local' | 'server' | 'none' {
  if (state.roadsActive) return 'road'
  if (state.canLocalUndo) return 'local'
  if (state.canServerUndo) return 'server'
  return 'none'
}

/**
 * 幂等键：一次新操作生成一个，请求失败后重试复用；成功或换了操作才换新的。
 * 双击时第二次拿到的还是同一个键，服务端不会建出两份。
 */
export class IdempotencyKeeper {
  #fingerprint: string | null = null
  #key: string | null = null

  take(fingerprint: string, make: () => string = generateIdempotencyKey): string {
    if (this.#fingerprint !== fingerprint || this.#key === null) {
      this.#fingerprint = fingerprint
      this.#key = make()
    }
    return this.#key
  }

  /** 成功后清掉；同一个操作再按一次就是新的一次操作 */
  finish(): void {
    this.#fingerprint = null
    this.#key = null
  }
}
