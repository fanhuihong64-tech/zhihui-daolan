/**
 * 类型管理的纯逻辑（R21/R23/R24）：确认文案、撤销快照、图标文件校验。
 * 撤销机制（最简可靠实现）：删除/合并执行前把「受影响点位的 typeId 映射 + 被删类型本体」
 * 存进内存快照；撤销时先（必要时）按原 ID 重建类型——服务端 createType 不保原 ID，
 * 因此撤销走的是「新建同名类型 + 把快照里的点位逐个改回新类型」：点位归属恢复，
 * 类型 ID 会变（界面文案里如实说明）。快照只存最近一次操作，组件卸载即失效。
 * C07：快照还带删除前的 sort 与全量顺序，重建后用 reorderTypes 按原顺序归位，
 * 不让撤销的类型跑到列表末尾。
 */
import type { PoiType } from '@zhijing/contract'

export interface TypeUndoSnapshot {
  kind: 'delete' | 'merge'
  /** 被删/被合并掉的类型（合并时是来源类型），sort 是它删除前的位置（C07） */
  removedType: Pick<PoiType, 'id' | 'name' | 'iconKey' | 'sort'>
  /** 操作前属于 removedType 的点位 ID */
  poiIds: string[]
  /** 点位被转去的类型 ID（删除未指定时为 null = 未分类） */
  targetId: string | null
  targetName: string
  /** 操作前全部类型的顺序（id 数组，C07）：撤销重建后按这份顺序归位 */
  orderIds: string[]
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
  orderIds: readonly string[] = [],
): TypeUndoSnapshot {
  return {
    kind,
    removedType: {
      id: removedType.id,
      name: removedType.name,
      iconKey: removedType.iconKey,
      sort: removedType.sort,
    },
    poiIds: [...poiIds],
    targetId: null,
    targetName: target?.name.zh ?? '未分类',
    orderIds: [...orderIds],
  }
}

/**
 * 撤销后的类型顺序（C07）：重建的类型在服务端默认排末尾（sort 变最大），
 * 直接恢复会让它跑到列表最后。以操作前顺序为底本：被删位置换成重建的新 ID；
 * 期间被删掉的类型剔除，期间新建的类型按其当前相对顺序追加到末尾。
 * currentIds 须是重建后从服务端取到的最新顺序（且包含 recreatedId）。
 */
export function restoredTypeOrder(
  beforeIds: readonly string[],
  removedId: string,
  recreatedId: string,
  currentIds: readonly string[],
): string[] {
  const alive = new Set(currentIds)
  const restored = beforeIds
    .map((id) => (id === removedId ? recreatedId : id))
    .filter((id) => alive.has(id))
  const placed = new Set(restored)
  for (const id of currentIds) if (!placed.has(id)) restored.push(id)
  if (!placed.has(recreatedId)) {
    // 兜底：currentIds 没带上重建项时，按原位置插回（正常路径不会走到）
    const at = beforeIds.indexOf(removedId)
    restored.splice(at < 0 ? restored.length : Math.min(at, restored.length), 0, recreatedId)
  }
  return restored
}

/**
 * 弹窗内撤销行文案（C09）：删除/合并成功后在弹窗顶部就地出「已删除「X」· 撤销」，
 * 键盘可达、点击不关弹窗。toast 的「撤销」与这一行共用同一条 UndoSlot 通路：
 * 谁先 take 谁生效，另一边再点只会得到「已经撤销过了」的提示。
 */
export function undoNoticeText(
  snap: Pick<TypeUndoSnapshot, 'kind' | 'removedType' | 'targetName'>,
): string {
  return snap.kind === 'delete'
    ? `已删除「${snap.removedType.name.zh}」`
    : `已合并「${snap.removedType.name.zh}」到「${snap.targetName}」`
}

/**
 * 撤销行消失后焦点去哪（第四轮 C09）：撤销行出现时组件会把焦点直达「撤销」
 * 按钮（不抢这一下，键盘用户删除后要 Tab 几十次才够得到它）。行消失时只有
 * 「焦点原本就在行上、随行卸载会丢到 body」才需要还焦点：优先还给当初触发
 * 删除/合并的那一行菜单按钮（savedConnected 为真时），按钮也没了就退到弹窗
 * 标题（'title'）；焦点若已被用户移到弹窗内别处，一律不打扰（'none'）。
 */
export function undoFocusReturn(input: {
  /** 撤销行出现时是否把焦点移进去过 */
  noticeHadFocus: boolean
  /** 行消失时焦点是否会丢（焦点在行内或已落到 body） */
  focusLost: boolean
  /** 存好的回焦按钮是否还在文档里 */
  savedConnected: boolean
}): 'saved' | 'title' | 'none' {
  if (!input.noticeHadFocus || !input.focusLost) return 'none'
  return input.savedConnected ? 'saved' : 'title'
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
