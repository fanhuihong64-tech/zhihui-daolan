import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { platformOnly } from '../auth/apply-session.ts'
import { api } from './client.ts'

/** 知径智慧导览大脑（B3-4）：运行状态、立即巡检、死信重投、租户运行提醒 */
export const brainKeys = {
  overview: ['brain', 'overview'] as const,
  tenant: ['brain', 'tenant'] as const,
}

/** 平台系统页：巡检结果每 60 秒刷一次（立刻巡检后直接写回缓存） */
export function useBrainOverview() {
  const client = useQueryClient()
  return useQuery({
    queryKey: brainKeys.overview,
    queryFn: () => api.brain.overview(),
    enabled: platformOnly(client),
    refetchInterval: 60_000,
  })
}

export function useRunPatrol() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.brain.patrol(),
    onSuccess: (data) => {
      client.setQueryData(brainKeys.overview, data)
    },
  })
}

export function useRedriveDeadLetters() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { queue: string; limit?: number }) =>
      api.brain.redrive({
        queue: input.queue as
          | 'domain-events-dead'
          | 'tts-synthesize-dead'
          | 'phrase-synthesize-dead',
        limit: input.limit ?? 100,
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: brainKeys.overview }),
  })
}

/** 租户概览：只返回与自己项目有关的两项（下发卡住、路网重算失败） */
export function useTenantHealth(enabled = true) {
  return useQuery({
    queryKey: brainKeys.tenant,
    queryFn: () => api.brain.tenantHealth(),
    enabled,
    refetchInterval: 60_000,
  })
}
