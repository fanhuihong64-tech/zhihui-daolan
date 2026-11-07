import { useQuery } from '@tanstack/react-query'
import type { Device, Poi, Route } from '@zhijing/contract'
import { api } from './client.ts'

/** 游标分页一路翻到底（点位、道路、设备的数量在一个项目内有限，页面需要全量画在地图上） */
async function collectPages<T>(
  fetchPage: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor: string | null }>,
): Promise<T[]> {
  const all: T[] = []
  let cursor: string | undefined
  for (let guard = 0; guard < 200; guard += 1) {
    const page = await fetchPage(cursor)
    all.push(...page.items)
    if (!page.nextCursor) return all
    cursor = page.nextCursor
  }
  return all
}

export const keys = {
  projects: ['project', 'list'] as const,
  project: (id: string) => ['project', 'get', id] as const,
  spaces: (projectId: string) => ['space', 'list', projectId] as const,
  poiTypes: (projectId: string) => ['poi', 'types', projectId] as const,
  pois: (projectId: string) => ['poi', 'list', projectId] as const,
  routes: (spaceId: string) => ['route', 'list', spaceId] as const,
  devices: (projectId: string | undefined) => ['device', 'list', projectId ?? 'all'] as const,
}

export function useProjects() {
  return useQuery({
    queryKey: keys.projects,
    queryFn: () => collectPages((cursor) => api.project.list({ limit: 100, cursor })),
  })
}

export function useProjectDetail(id: string | undefined) {
  return useQuery({
    queryKey: keys.project(id ?? ''),
    queryFn: () => api.project.get({ id: id as string }),
    enabled: Boolean(id),
  })
}

export function useSpaces(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.spaces(projectId ?? ''),
    queryFn: async () => (await api.space.list({ projectId: projectId as string })).items,
    enabled: Boolean(projectId),
  })
}

export function usePoiTypes(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.poiTypes(projectId ?? ''),
    queryFn: async () => (await api.poi.types({ projectId: projectId as string })).items,
    enabled: Boolean(projectId),
  })
}

export function usePois(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.pois(projectId ?? ''),
    queryFn: () =>
      collectPages<Poi>((cursor) =>
        api.poi.list({ projectId: projectId as string, limit: 100, cursor }),
      ),
    enabled: Boolean(projectId),
  })
}

export function useRoutes(spaceId: string | undefined) {
  return useQuery({
    queryKey: keys.routes(spaceId ?? ''),
    queryFn: () =>
      collectPages<Route>((cursor) =>
        api.route.list({ spaceId: spaceId as string, limit: 100, cursor }),
      ),
    enabled: Boolean(spaceId),
  })
}

export function useDevices(projectId: string | undefined, enabled = true) {
  return useQuery({
    enabled,
    queryKey: keys.devices(projectId),
    queryFn: () =>
      collectPages<Device>((cursor) =>
        api.device.list({ ...(projectId ? { projectId } : {}), limit: 100, cursor }),
      ),
    // 状态按最后在线时间在服务端计算，定时刷新让"在线 / 离线"跟上时间
    refetchInterval: 60_000,
  })
}
