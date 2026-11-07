import type { EntityRef } from '@zhijing/contract'
import { useEffect, useSyncExternalStore } from 'react'

/**
 * 当前选中的对象（设备详情、点位详情打开时由页面登记）。
 * ⌘K 用它做默认槽位与指代：选中一台设备后说"重启它"。
 */
let current: EntityRef | undefined
const listeners = new Set<() => void>()

export function getSelection(): EntityRef | undefined {
  return current
}

function set(next: EntityRef | undefined) {
  if (current?.id === next?.id && current?.type === next?.type) return
  current = next
  for (const fn of listeners) fn()
}

/** 页面登记选中对象；卸载或取消选中时清掉 */
export function useRegisterSelection(ref: EntityRef | undefined) {
  const key = ref ? `${ref.type}:${ref.id}:${ref.name}` : ''
  useEffect(() => {
    set(ref)
    return () => {
      if (current?.id === ref?.id) set(undefined)
    }
  }, [key])
}

export function useSelection(): EntityRef | undefined {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => current,
    () => undefined,
  )
}
