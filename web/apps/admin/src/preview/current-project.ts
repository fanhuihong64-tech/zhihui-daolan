import type { Project } from '@zhijing/contract'
import { useProjects } from '../api/queries.ts'
import { useStoredProjectId } from './project-store.ts'

const NONE: Project[] = []

/** 当前项目：切换器选过的那个；没选过或已不存在时取列表第一个 */
export function useCurrentProject(): {
  project: Project | undefined
  projects: Project[]
  isPending: boolean
  error: unknown
  refetch: () => void
} {
  const stored = useStoredProjectId()
  const query = useProjects()
  const projects = query.data ?? NONE
  const project = projects.find((p) => p.id === stored) ?? projects[0]
  return {
    project,
    projects,
    isPending: query.isPending,
    error: query.error,
    refetch: () => void query.refetch(),
  }
}
