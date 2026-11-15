import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Device, DeviceCommand, DeviceSlot, Poi, Route } from '@zhijing/contract'
import { platformOnly } from '../auth/apply-session.ts'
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
  poiIcons: (projectId: string) => ['poiIcon', 'list', projectId] as const,
  routes: (spaceId: string) => ['route', 'list', spaceId] as const,
  devices: (projectId: string | undefined) => ['device', 'list', projectId ?? 'all'] as const,
  device: (id: string) => ['device', 'get', id] as const,
  heartbeats: (id: string) => ['device', 'heartbeats', id] as const,
  session: (id: string) => ['device', 'session', id] as const,
  content: (id: string) => ['device', 'content', id] as const,
  slots: (projectId: string | undefined) => ['deviceSlot', 'list', projectId ?? 'all'] as const,
  commands: (deviceId: string) => ['deviceCommand', 'list', deviceId] as const,
  releases: (projectId: string) => ['release', 'list', projectId] as const,
  releaseCheck: (projectId: string) => ['release', 'check', projectId] as const,
  notices: (projectId: string) => ['release', 'notices', projectId] as const,
  insightOverview: (projectId: string, from: string, to: string, slotId: string | null) =>
    ['insight', 'overview', projectId, from, to, slotId ?? 'all'] as const,
  insightTrend: (
    projectId: string,
    from: string,
    to: string,
    slotId: string | null,
    granularity: 'day' | 'hour',
  ) => ['insight', 'trend', projectId, from, to, slotId ?? 'all', granularity] as const,
  insightTopPois: (projectId: string, from: string, to: string, slotId: string | null) =>
    ['insight', 'topPois', projectId, from, to, slotId ?? 'all'] as const,
  insightSlots: (projectId: string, from: string, to: string) =>
    ['insight', 'slots', projectId, from, to] as const,
  scheduledPublishes: (projectId: string) => ['release', 'schedules', projectId] as const,
  rollouts: (projectId: string) => ['rollout', 'list', projectId] as const,
  rollout: (id: string) => ['rollout', 'get', id] as const,
  deviceGroups: (projectId: string) => ['rollout', 'groups', projectId] as const,
}

export function useReleases(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.releases(projectId ?? ''),
    queryFn: async () =>
      (await api.release.list({ projectId: projectId as string, limit: 30 })).items,
    enabled: Boolean(projectId),
    placeholderData: keepPreviousData,
  })
}

export function useReleaseCheck(projectId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: keys.releaseCheck(projectId ?? ''),
    queryFn: () => api.release.check({ projectId: projectId as string }),
    enabled: Boolean(projectId) && enabled,
  })
}

export function useNotices(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.notices(projectId ?? ''),
    queryFn: () => api.notice.list({ projectId: projectId as string }),
    enabled: Boolean(projectId),
    placeholderData: keepPreviousData,
  })
}

export function useScheduledPublishes(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.scheduledPublishes(projectId ?? ''),
    queryFn: async () =>
      (await api.scheduledPublish.list({ projectId: projectId as string, limit: 50 })).items,
    enabled: Boolean(projectId),
    placeholderData: keepPreviousData,
    // 有待执行或执行中的，页面开着时定期刷新（到点执行后能及时看到结果）
    refetchInterval: (query) =>
      (query.state.data ?? []).some((s) => s.status === 'pending' || s.status === 'executing')
        ? 15_000
        : false,
  })
}

export function useRollouts(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.rollouts(projectId ?? ''),
    queryFn: async () =>
      (await api.rollout.list({ projectId: projectId as string, limit: 20 })).items,
    enabled: Boolean(projectId),
    placeholderData: keepPreviousData,
    // 有进行中的下发时列表也跟着刷新（计数行要变）
    refetchInterval: (query) =>
      (query.state.data ?? []).some((r) => r.status === 'running') ? 2_000 : false,
    refetchIntervalInBackground: false,
  })
}

export function useRollout(id: string | undefined) {
  return useQuery({
    queryKey: keys.rollout(id ?? ''),
    queryFn: () => api.rollout.get({ id: id as string }),
    enabled: Boolean(id),
    placeholderData: keepPreviousData,
    // 进行中每 2 秒刷新（B3-5：下发页要看「已通知 / 下载中」的变化），完成后停止
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === 'running' || status === 'scheduled' ? 2_000 : false
    },
    refetchIntervalInBackground: false,
  })
}

export function useDeviceGroups(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.deviceGroups(projectId ?? ''),
    queryFn: async () => (await api.deviceGroup.list({ projectId: projectId as string })).items,
    enabled: Boolean(projectId),
  })
}

export function useProjects() {
  return useQuery({
    queryKey: keys.projects,
    queryFn: () => collectPages((cursor) => api.project.list({ limit: 100, cursor })),
  })
}

/** 本单位的项目一览（登录第一屏的项目卡）：设备在线状态会变，一分钟刷新一次 */
export function useProjectSummaries() {
  return useQuery({
    queryKey: ['project-summaries'] as const,
    queryFn: () => api.project.summaries(),
    refetchInterval: 60_000,
  })
}

/** 激活时上报的硬件信息（厂商、屏幕等）：不会变 */
export function useDeviceHardware(deviceId: string | undefined) {
  return useQuery({
    queryKey: ['device-hardware', deviceId] as const,
    queryFn: () => api.device.hardware({ id: deviceId as string }),
    enabled: Boolean(deviceId),
    staleTime: Number.POSITIVE_INFINITY,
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

/** 项目换过的点位图标（没换的用内置墨白线性图标） */
export function usePoiIcons(projectId: string | undefined) {
  return useQuery({
    queryKey: keys.poiIcons(projectId ?? ''),
    queryFn: async () => (await api.poiIcon.list({ projectId: projectId as string })).items,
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
    // 实时事件（device.unit.*）按类型失效；兜底每分钟刷一次，让按时间窗口算的在线状态跟上
    refetchInterval: 60_000,
    // 刷新期间保留旧数据，列表不闪
    placeholderData: keepPreviousData,
  })
}

export function useDeviceSlots(projectId: string | undefined, enabled = true) {
  return useQuery({
    enabled: enabled && Boolean(projectId),
    queryKey: keys.slots(projectId),
    queryFn: () =>
      collectPages<DeviceSlot>((cursor) =>
        api.deviceSlot.list({ projectId: projectId as string, limit: 100, cursor }),
      ),
    placeholderData: keepPreviousData,
  })
}

export function useDeviceCommands(deviceId: string | undefined, enabled = true) {
  return useQuery({
    enabled: enabled && Boolean(deviceId),
    queryKey: keys.commands(deviceId ?? ''),
    queryFn: async (): Promise<DeviceCommand[]> =>
      (await api.deviceCommand.list({ deviceId: deviceId as string, limit: 30 })).items,
    placeholderData: keepPreviousData,
    // 有未完结的指令时 3 秒复查，全部完结就停
    refetchInterval: (q) =>
      q.state.data?.some((c) => ['queued', 'delivered', 'acknowledged'].includes(c.status))
        ? 3000
        : false,
  })
}

export function useDeviceHeartbeats(deviceId: string | undefined, enabled = true) {
  return useQuery({
    enabled: enabled && Boolean(deviceId),
    queryKey: keys.heartbeats(deviceId ?? ''),
    queryFn: async () => (await api.device.heartbeats({ id: deviceId as string, limit: 60 })).items,
    placeholderData: keepPreviousData,
  })
}

/** 当前内容版本与期望版本；终端在更新时 10 秒复查一次 */
export function useDeviceContent(deviceId: string | undefined, enabled = true) {
  return useQuery({
    enabled: enabled && Boolean(deviceId),
    queryKey: keys.content(deviceId ?? ''),
    queryFn: () => api.device.content({ id: deviceId as string }),
    placeholderData: keepPreviousData,
    refetchInterval: 10_000,
  })
}

export function useDeviceSession(deviceId: string | undefined, enabled = true) {
  return useQuery({
    enabled: enabled && Boolean(deviceId),
    queryKey: keys.session(deviceId ?? ''),
    queryFn: () => api.device.session({ id: deviceId as string }),
    placeholderData: keepPreviousData,
  })
}

// ───────────── 平台层（后台第二版）─────────────

export const platformKeys = {
  overview: ['platform', 'overview'] as const,
  customers: ['platform', 'customers'] as const,
  projects: ['platform', 'projects'] as const,
  devices: ['platform', 'devices'] as const,
  templates: ['platform', 'templates'] as const,
  system: ['platform', 'system'] as const,
  deviceTypes: (projectId: string | undefined, all: boolean) =>
    ['deviceType', 'list', projectId ?? 'none', all] as const,
  progress: (projectId: string) => ['project', 'progress', projectId] as const,
}

/** 平台总控的查询只在平台方会话里发（见 platformOnly） */
function usePlatformEnabled() {
  return platformOnly(useQueryClient())
}

export function usePlatformOverview() {
  const enabled = usePlatformEnabled()
  return useQuery({
    queryKey: platformKeys.overview,
    queryFn: () => api.platform.overview(),
    enabled,
  })
}

export function usePlatformCustomers() {
  const enabled = usePlatformEnabled()
  return useQuery({
    queryKey: platformKeys.customers,
    queryFn: () => api.platform.customers(),
    enabled,
  })
}

export function usePlatformProjects() {
  const enabled = usePlatformEnabled()
  return useQuery({
    queryKey: platformKeys.projects,
    queryFn: () => api.platform.projects(),
    refetchInterval: 60_000,
    enabled,
  })
}

export function usePlatformDevices() {
  const enabled = usePlatformEnabled()
  return useQuery({
    queryKey: platformKeys.devices,
    queryFn: () => api.platform.devices({ limit: 500 }),
    enabled,
  })
}

export function usePlatformTemplates() {
  const enabled = usePlatformEnabled()
  return useQuery({
    queryKey: platformKeys.templates,
    queryFn: () => api.platform.templates(),
    enabled,
  })
}

export function usePlatformSystem() {
  const enabled = usePlatformEnabled()
  return useQuery({
    queryKey: platformKeys.system,
    queryFn: () => api.platform.system(),
    enabled,
  })
}

/** AI 底层框架状态：只读，不触发任何模型调用 */
export function useAiStatus() {
  return useQuery({
    queryKey: ['ai', 'status'] as const,
    queryFn: () => api.ai.status(),
    staleTime: 60_000,
  })
}

/** 设备类型（平台目录）：带 projectId 时标出本项目隐藏的；includeDisabled 只对平台方生效 */
export function useDeviceTypes(projectId?: string | undefined, includeDisabled = false) {
  return useQuery({
    queryKey: platformKeys.deviceTypes(projectId, includeDisabled),
    queryFn: () =>
      api.deviceType.list({
        ...(projectId ? { projectId } : {}),
        ...(includeDisabled ? { includeDisabled } : {}),
      }),
    staleTime: 60_000,
  })
}

// ── 数据统计（insight）──

export interface InsightRange {
  from: string
  to: string
}

export function useInsightOverview(
  projectId: string | undefined,
  range: InsightRange,
  slotId: string | null,
) {
  return useQuery({
    queryKey: keys.insightOverview(projectId ?? '', range.from, range.to, slotId),
    queryFn: () => api.insight.overview({ projectId: projectId as string, ...range, slotId }),
    enabled: Boolean(projectId),
    placeholderData: keepPreviousData,
  })
}

export function useInsightTrend(
  projectId: string | undefined,
  range: InsightRange,
  slotId: string | null,
  granularity: 'day' | 'hour',
) {
  return useQuery({
    queryKey: keys.insightTrend(projectId ?? '', range.from, range.to, slotId, granularity),
    queryFn: () =>
      api.insight.trend({ projectId: projectId as string, ...range, slotId, granularity }),
    enabled: Boolean(projectId),
    placeholderData: keepPreviousData,
  })
}

export function useInsightTopPois(
  projectId: string | undefined,
  range: InsightRange,
  slotId: string | null,
) {
  return useQuery({
    queryKey: keys.insightTopPois(projectId ?? '', range.from, range.to, slotId),
    queryFn: () => api.insight.topPois({ projectId: projectId as string, ...range, slotId }),
    enabled: Boolean(projectId),
    placeholderData: keepPreviousData,
  })
}

export function useInsightSlots(projectId: string | undefined, range: InsightRange) {
  return useQuery({
    queryKey: keys.insightSlots(projectId ?? '', range.from, range.to),
    queryFn: () => api.insight.slots({ projectId: projectId as string, ...range }),
    enabled: Boolean(projectId),
    placeholderData: keepPreviousData,
  })
}

export function useProjectProgress(projectId: string | undefined) {
  return useQuery({
    queryKey: platformKeys.progress(projectId ?? ''),
    queryFn: () => api.project.progress({ id: projectId as string }),
    enabled: Boolean(projectId),
  })
}
