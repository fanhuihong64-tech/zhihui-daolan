/**
 * 类型管理的纯逻辑（R21/R23/R24）：确认文案、撤销快照、图标文件校验。
 * 撤销机制（最简可靠实现）：删除/合并执行前把「受影响点位的 typeId 映射 + 被删类型本体」
 * 存进内存快照；撤销时先（必要时）按原 ID 重建类型——服务端 createType 不保原 ID，
 * 因此撤销走的是「新建同名类型 + 把快照里的点位逐个改回新类型」：点位归属恢复，
 * 类型 ID 会变（界面文案里如实说明）。快照只存最近一次操作，组件卸载即失效。
 */
import type { PoiType } from '@zhijing/contract'

export interface TypeUndoSnapshot {
  kind: 'delete' | 'merge'
  /** 被删/被合并掉的类型（合并时是来源类型） */
  removedType: Pick<PoiType, 'id' | 'name' | 'iconKey'>
  /** 操作前属于 removedType 的点位 ID */
  poiIds: string[]
  /** 点位被转去的类型 ID（删除未指定时为 null = 未分类） */
  targetId: string | null
  targetName: string
}

export function deleteConfirmText(type: Pick<PoiType, 'name' | 'poiCount'>, targetName: string) {
  return `删除「${type.name.zh}」后，它的 ${type.poiCount} 个点位会转到「${targetName}」。删除后可以撤销。`
}

export function mergeConfirmText(
  from: Pick<PoiType, 'name' | 'poiCount'>,
  to: Pick<PoiType, 'name'>,
) {
  return `把「${from.name.zh}」合并到「${to.name.zh}」：${from.poiCount} 个点位转到「${to.name.zh}」，「${from.name.zh}」这个类型会被删除。合并后可以撤销（点位转回一个同名的新类型）。`
}

export function makeSnapshot(
  kind: 'delete' | 'merge',
  removedType: PoiType,
  poiIds: readonly string[],
  target: Pick<PoiType, 'name'> | null,
): TypeUndoSnapshot {
  return {
    kind,
    removedType: { id: removedType.id, name: removedType.name, iconKey: removedType.iconKey },
    poiIds: [...poiIds],
    targetId: null,
    targetName: target?.name.zh ?? '未分类',
  }
}

/**
 * 撤销快照槽（B08）：set/take 都是命令式读写，不经过 React 渲染周期。
 * 删除确认、发 toast、用户点「撤销」发生在不同时刻，槽里永远是最近一次
 * 操作的快照；take 取走即清空，防重复撤销。用它取代 useState 存快照：
 * 确认与 run() 在同一次事件里执行时，toast 的 onUndo 闭包捕获的 state
 * 还是更新前的 null，点撤销永远读不到快照（实测无效）。
 */
export interface UndoSlot<T> {
  set(value: T): void
  take(): T | null
}

export function createUndoSlot<T>(): UndoSlot<T> {
  let current: T | null = null
  return {
    set(value) {
      current = value
    },
    take() {
      const value = current
      current = null
      return value
    },
  }
}

/** R24：自定义图标文件校验（与后端 uploadTypeIcon 契约一致：SVG/PNG、≤512 KB） */
export const TYPE_ICON_MAX_BYTES = 512 * 1024

export function validateTypeIconFile(file: { name: string; size: number; type: string }): {
  ok: boolean
  problem?: string
} {
  const isSvg = /\.svg$/i.test(file.name) || file.type === 'image/svg+xml'
  const isPng = /\.png$/i.test(file.name) || file.type === 'image/png'
  if (!isSvg && !isPng) return { ok: false, problem: '只支持 SVG 或 PNG 文件' }
  if (file.size > TYPE_ICON_MAX_BYTES) return { ok: false, problem: '图标文件不能超过 512 KB' }
  if (file.size === 0) return { ok: false, problem: '文件是空的' }
  return { ok: true }
}
