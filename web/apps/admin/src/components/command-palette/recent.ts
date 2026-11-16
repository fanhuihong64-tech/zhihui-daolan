/**
 * 搜索框的最近访问：命令与对象都按 key 记，读的时候再用当前数据重新解析。
 * 按账号 + 单位分开存在 localStorage；测试与 SSR 没有 localStorage 时退回内存。
 */
import { useSyncExternalStore } from 'react'

export interface RecentEntry {
  /** action:<动作 id> 或 entity:<类型>:<id> */
  key: string
  at: number
}

const LIMIT = 12
const memory = new Map<string, string>()
const listeners = new Set<() => void>()

const storageKey = (scope: string) => `zj.command-recent.${scope}`

function readRaw(scope: string): string {
  try {
    if (typeof localStorage !== 'undefined') return localStorage.getItem(storageKey(scope)) ?? '[]'
  } catch {}
  return memory.get(storageKey(scope)) ?? '[]'
}

function writeRaw(scope: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(storageKey(scope), value)
      return
    }
  } catch {}
  memory.set(storageKey(scope), value)
}

function parse(raw: string): RecentEntry[] {
  try {
    const list = JSON.parse(raw) as unknown
    if (!Array.isArray(list)) return []
    return list
      .filter(
        (x): x is RecentEntry =>
          typeof x === 'object' &&
          x !== null &&
          typeof (x as RecentEntry).key === 'string' &&
          typeof (x as RecentEntry).at === 'number',
      )
      .slice(0, LIMIT)
  } catch {
    return []
  }
}

/** 最近访问（新的在前） */
export function readRecent(scope: string): RecentEntry[] {
  return parse(readRaw(scope))
}

/**
 * 记一条最近访问；已经在最前面的不重复写，避免路由变化把界面刷一遍。
 * 返回最新列表。
 */
export function recordRecent(scope: string, entry: RecentEntry): RecentEntry[] {
  const current = readRecent(scope)
  if (current[0]?.key === entry.key) return current
  const next = [entry, ...current.filter((x) => x.key !== entry.key)].slice(0, LIMIT)
  writeRaw(scope, JSON.stringify(next))
  for (const fn of listeners) fn()
  return next
}

/** 测试用：清空某个账号 + 单位的记录 */
export function clearRecent(scope: string): void {
  writeRaw(scope, '[]')
  for (const fn of listeners) fn()
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** 组件里用：快照是原始 JSON 字符串，解析后给渲染 */
export function useRecent(scope: string): RecentEntry[] {
  const raw = useSyncExternalStore(
    subscribe,
    () => readRaw(scope),
    () => '[]',
  )
  return parse(raw)
}
