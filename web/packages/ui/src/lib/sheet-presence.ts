import { useSyncExternalStore } from 'react'

/**
 * 当前是否有抽屉打开。通知据此避开抽屉底栏：抽屉在底部/右侧，通知就移到顶部
 * （各档都移到顶部居中，不压住抽屉的标题与底栏，也不压住左侧导航）。
 */
let openCount = 0
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function emit() {
  for (const listener of listeners) listener()
}

/** 抽屉挂载/卸载时登记；必须在 effect 的清理函数里注销 */
export function setSheetPresent(present: boolean) {
  openCount += present ? 1 : -1
  if (openCount < 0) openCount = 0
  emit()
}

export function useAnySheetOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => openCount > 0,
    () => false,
  )
}
