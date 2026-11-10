/**
 * 拖动排序的纯逻辑（R22）：把一项从 from 移到 to（拖放落点），
 * 以及键盘上移/下移（无障碍替代）。组件只负责拖放事件与调用保存。
 */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length)
    return [...items]
  const next = [...items]
  const [moved] = next.splice(from, 1)
  if (moved === undefined) return [...items]
  next.splice(to, 0, moved)
  return next
}

/** 键盘移动：dir -1 上移 / +1 下移，越界原样返回 */
export function moveBy<T>(items: readonly T[], index: number, dir: -1 | 1): T[] {
  return moveItem(items, index, index + dir)
}

/** 拖放进行中悬停在 index 上时，落下后的目标下标（拖到自己身上不变） */
export function dropIndex(dragIndex: number | null, hoverIndex: number): number | null {
  if (dragIndex === null) return null
  return hoverIndex
}
