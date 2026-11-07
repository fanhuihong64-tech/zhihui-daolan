import { useNavigate, useSearch } from '@tanstack/react-router'
import type { Project } from '@zhijing/contract'
import { useCallback, useSyncExternalStore } from 'react'
import { useProjects } from '../api/queries.ts'

/**
 * 当前项目进 URL（?p=<项目 ID>）：分享链接、刷新、前进后退都保留；切换项目时停留在原模块。
 * 最近使用的项目记在 localStorage（按账号 + 单位分开），切换器里置顶；没带 p 时用最近一个。
 */
const NONE: Project[] = []
const listeners = new Set<() => void>()

const recentKey = (scope: string) => `zj.recent-projects.${scope}`

export function readRecent(scope: string): string[] {
  try {
    const raw = localStorage.getItem(recentKey(scope))
    const list = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function pushRecent(scope: string, id: string) {
  const next = [id, ...readRecent(scope).filter((x) => x !== id)].slice(0, 8)
  try {
    localStorage.setItem(recentKey(scope), JSON.stringify(next))
  } catch {}
  for (const fn of listeners) fn()
}

/** 最近使用（新的在前） */
export function useRecentProjects(scope: string): string[] {
  const snapshot = useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => {
      try {
        return localStorage.getItem(recentKey(scope)) ?? '[]'
      } catch {
        return '[]'
      }
    },
    () => '[]',
  )
  try {
    return JSON.parse(snapshot) as string[]
  } catch {
    return []
  }
}

/** 最近使用置顶，其余按名称 */
export function orderProjects(projects: readonly Project[], recent: readonly string[]): Project[] {
  const rank = (id: string) => {
    const i = recent.indexOf(id)
    return i === -1 ? Number.POSITIVE_INFINITY : i
  }
  return [...projects].sort(
    (a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name, 'zh-CN'),
  )
}

export interface CurrentProject {
  project: Project | undefined
  projects: Project[]
  isPending: boolean
  error: unknown
  refetch: () => void
}

/** 当前项目：URL 里的 p → 最近使用 → 列表第一个 */
export function useCurrentProject(scope = projectScope()): CurrentProject {
  const search = useSearch({ strict: false }) as { p?: string }
  const recent = useRecentProjects(scope)
  const query = useProjects()
  const projects = query.data ?? NONE
  const project =
    projects.find((p) => p.id === search.p) ??
    recent.map((id) => projects.find((p) => p.id === id)).find(Boolean) ??
    projects[0]
  return {
    project,
    projects,
    isPending: query.isPending,
    error: query.error,
    refetch: () => void query.refetch(),
  }
}

/** 切换项目：只改 URL 里的 p，停留在当前模块 */
export function useSwitchProject(scope = projectScope()) {
  const navigate = useNavigate()
  return useCallback(
    (id: string) => {
      pushRecent(scope, id)
      void navigate({
        to: '.',
        search: (prev: Record<string, unknown>) => ({ ...dropProjectBound(prev), p: id }),
      } as never)
    },
    [navigate, scope],
  )
}

/** 切项目时丢掉只对旧项目有意义的参数（选中的设备、点位） */
function dropProjectBound(prev: Record<string, unknown>) {
  const { p: _p, device: _d, poi: _poi, ...rest } = prev
  return rest
}

/** 最近使用按"账号 + 单位"分开：外壳登录后设置 */
let scopeValue = 'default'
export function setProjectScope(scope: string) {
  scopeValue = scope
}
export function projectScope() {
  return scopeValue
}
