import { useSyncExternalStore } from 'react'

/** 后台样张的"当前项目"：顶栏切换器写入，各页读取；存在 localStorage，换页与刷新都保留 */
const KEY = 'zj-preview-project'
const listeners = new Set<() => void>()

function read(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function setCurrentProjectId(id: string | null) {
  try {
    if (id) localStorage.setItem(KEY, id)
    else localStorage.removeItem(KEY)
  } catch {
    // 隐私模式等写不进 localStorage 时只在本次会话里生效
  }
  for (const fn of listeners) fn()
}

export function useStoredProjectId(): string | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    read,
    () => null,
  )
}
