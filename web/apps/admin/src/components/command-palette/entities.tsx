/**
 * 可搜索的对象：项目、空间、点位、设备、客户、媒体、类型。
 * 数据全部来自页面已经在用的只读列表接口，按当前项目与权限取；面板只做客户端过滤。
 */
import { useQuery } from '@tanstack/react-query'
import type { Media, Session } from '@zhijing/contract'
import { deviceNumberAliases } from '@zhijing/intent/aliases'
import {
  Building2,
  Cpu,
  FolderKanban,
  Image,
  MapPin,
  MapPinned,
  MonitorSmartphone,
  Tags,
} from 'lucide-react'
import { useMemo } from 'react'
import { api } from '../../api/client.ts'
import {
  platformKeys,
  useDevices,
  usePois,
  usePoiTypes,
  useProjects,
  useSpaces,
} from '../../api/queries.ts'
import { isPlatformSession } from '../../shell/nav.ts'
import type { CurrentProject } from '../../shell/project.ts'
import type { PaletteIo } from './registry.ts'

export type EntityKind =
  | 'project'
  | 'space'
  | 'poi'
  | 'device'
  | 'customer'
  | 'media'
  | 'poiType'
  | 'deviceType'

export interface PaletteEntity {
  /** entity:<类型>:<id>，最近访问按它找回 */
  key: string
  type: EntityKind
  typeLabel: string
  title: string
  meta?: string
  aliases?: readonly string[]
  icon: typeof MapPin
  run: (io: PaletteIo) => void
}

const KIND_LABEL: Record<EntityKind, string> = {
  project: '项目',
  space: '空间',
  poi: '点位',
  device: '设备',
  customer: '客户',
  media: '媒体',
  poiType: '点位类型',
  deviceType: '设备类型',
}

const MEDIA_KIND: Record<Media['kind'], string> = {
  image: '图片',
  video: '视频',
  audio: '音频',
}

export function usePaletteEntities(
  open: boolean,
  session: Session,
  current: CurrentProject,
  go: PaletteIo['go'],
  switchProject: PaletteIo['switchProject'],
): PaletteEntity[] {
  const platform = isPlatformSession(session)
  const can = (permission: string) => session.permissions.includes(permission as never)
  const projectId = current.project?.id
  const projectName = current.project?.name

  const projects = useProjects()
  const spaces = useSpaces(open && can('space.space.read') ? projectId : undefined)
  const pois = usePois(open && can('space.poi.read') ? projectId : undefined)
  const poiTypes = usePoiTypes(open && can('space.poi.read') ? projectId : undefined)
  const devices = useDevices(projectId, open && Boolean(projectId) && can('device.unit.read'))
  const platformRead = open && platform && can('platform.tenant.read')
  const customers = useQuery({
    queryKey: platformKeys.customers,
    queryFn: () => api.platform.customers(),
    enabled: platformRead,
    staleTime: 60_000,
  })
  const deviceTypes = useQuery({
    queryKey: platformKeys.deviceTypes(undefined, false),
    queryFn: () => api.deviceType.list({}),
    enabled: platformRead,
    staleTime: 60_000,
  })
  const media = useQuery({
    queryKey: ['palette', 'media', projectId ?? ''] as const,
    queryFn: () => api.media.list({ projectId: projectId as string, limit: 100 }),
    enabled: open && Boolean(projectId) && can('media.asset.read'),
    staleTime: 30_000,
  })

  return useMemo(() => {
    const out: PaletteEntity[] = []
    const spaceName = new Map((spaces.data ?? []).map((s) => [s.id, s.name.zh]))
    const poiTypeName = new Map((poiTypes.data ?? []).map((t) => [t.id, t.name.zh]))

    if (!platform)
      for (const p of projects.data ?? [])
        out.push({
          key: `entity:project:${p.id}`,
          type: 'project',
          typeLabel: KIND_LABEL.project,
          title: p.name,
          meta: p.code,
          aliases: [p.code],
          icon: FolderKanban,
          run: () => switchProject(p.id),
        })

    for (const s of spaces.data ?? [])
      out.push({
        key: `entity:space:${s.id}`,
        type: 'space',
        typeLabel: KIND_LABEL.space,
        title: s.name.zh,
        meta: projectName,
        aliases: [s.name.en].filter((x): x is string => Boolean(x)),
        icon: MapPinned,
        run: ({ go: navigate, projectId: pid }) =>
          navigate('/space', { space: s.id }, pid ?? s.projectId),
      })

    for (const p of pois.data ?? [])
      out.push({
        key: `entity:poi:${p.id}`,
        type: 'poi',
        typeLabel: KIND_LABEL.poi,
        title: p.name.zh,
        meta: spaceName.get(p.spaceId) ?? poiTypeName.get(p.typeId ?? ''),
        aliases: [p.name.en, p.code, ...p.aliases, ...p.searchTerms].filter((x): x is string =>
          Boolean(x),
        ),
        icon: MapPin,
        run: ({ go: navigate, projectId: pid }) =>
          navigate('/space', { poi: p.id, space: p.spaceId }, pid ?? p.projectId),
      })

    for (const t of poiTypes.data ?? [])
      out.push({
        key: `entity:poiType:${t.id}`,
        type: 'poiType',
        typeLabel: KIND_LABEL.poiType,
        title: t.name.zh,
        meta: `${t.poiCount} 个点位`,
        icon: Tags,
        run: ({ go: navigate, projectId: pid }) => navigate('/space', {}, pid ?? t.projectId),
      })

    for (const d of devices.data ?? [])
      out.push({
        key: `entity:device:${d.id}`,
        type: 'device',
        typeLabel: KIND_LABEL.device,
        title: d.name,
        meta: d.assetTag ?? projectName,
        aliases: [
          ...[d.assetTag, d.serialNumber].filter((x): x is string => Boolean(x)),
          ...deviceNumberAliases(d.name),
        ],
        icon: Cpu,
        run: ({ go: navigate, projectId: pid }) =>
          navigate('/devices', { device: d.id }, pid ?? d.projectId),
      })

    if (platform)
      for (const c of customers.data?.items ?? [])
        out.push({
          key: `entity:customer:${c.id}`,
          type: 'customer',
          typeLabel: KIND_LABEL.customer,
          title: c.name,
          meta: `${c.projects} 个项目`,
          aliases: [c.slug],
          icon: Building2,
          run: ({ go: navigate }) =>
            navigate('/platform/customers/$id', {}, undefined, { id: c.id }),
        })

    if (platform)
      for (const t of deviceTypes.data?.items ?? [])
        out.push({
          key: `entity:deviceType:${t.id}`,
          type: 'deviceType',
          typeLabel: KIND_LABEL.deviceType,
          title: t.name,
          meta: t.description,
          aliases: [t.key],
          icon: MonitorSmartphone,
          run: ({ go: navigate }) => navigate('/platform/device-types'),
        })

    for (const m of media.data?.items ?? [])
      out.push({
        key: `entity:media:${m.id}`,
        type: 'media',
        typeLabel: KIND_LABEL.media,
        title: m.title,
        meta: MEDIA_KIND[m.kind],
        aliases: m.tags,
        icon: Image,
        run: ({ go: navigate, projectId: pid }) =>
          navigate('/content', { tab: 'media' }, pid ?? m.projectId),
      })

    return out
  }, [
    platform,
    projects.data,
    spaces.data,
    pois.data,
    poiTypes.data,
    devices.data,
    customers.data,
    deviceTypes.data,
    media.data,
    projectName,
    go,
    switchProject,
  ])
}
