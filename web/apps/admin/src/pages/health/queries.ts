import { useQuery } from '@tanstack/react-query'
import type { HealthCheckKind } from '@zhijing/contract'
import { api } from '../../api/client.ts'

export const healthKeys = {
  overview: (projectId: string) => ['project-health', projectId] as const,
}

/** 项目健康检查（只读）：概览页的健康卡与抽屉共用同一份缓存。 */
export function useProjectHealth(projectId: string | undefined) {
  return useQuery({
    queryKey: healthKeys.overview(projectId ?? ''),
    queryFn: () => api.health.overview({ projectId: projectId as string }),
    enabled: Boolean(projectId),
  })
}

export function fetchHealthPage(projectId: string, kind: HealthCheckKind, cursor: string) {
  return api.health.check({ projectId, kind, cursor, limit: 20 })
}
