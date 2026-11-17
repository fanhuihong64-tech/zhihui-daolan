/**
 * 搜不到东西时就地给「新建」：按当前页面与权限挑一到两个最顺手的入口，
 * 名称预填进各页面已有的新建流程，不额外造一套表单。
 */
import { Building2, FolderPlus, MapPin, Plus, Upload } from 'lucide-react'
import type { PaletteAccess, PaletteAction } from './registry.ts'

interface Candidate {
  action: PaletteAction
  /** 当前页面越贴合，数字越小 */
  rank: number
}

export function createActionsFor(
  query: string,
  pathname: string,
  access: PaletteAccess,
): PaletteAction[] {
  const name = query.trim()
  if (!name) return []
  const can = (permission: string) => access.permissions.has(permission)
  const onSpace = pathname === '/space' || pathname.startsWith('/space/')
  const onProjects = pathname === '/' || pathname.startsWith('/projects')
  const onContent = pathname === '/content' || pathname.startsWith('/content/')
  const onDevices = pathname === '/devices' || pathname.startsWith('/devices/')
  const onPlatform = pathname.startsWith('/platform')
  const candidates: Candidate[] = []

  if (!access.system && access.projectId && can('space.poi.create'))
    candidates.push({
      rank: onSpace ? 0 : 3,
      action: {
        id: 'create.poi',
        page: '/space',
        title: `新建点位「${name}」`,
        group: '新建',
        icon: MapPin,
        run: ({ go, projectId }) =>
          go('/space', { create: 1, name }, projectId ?? access.projectId),
      },
    })

  if (access.system && access.canEnterSystem && !access.platform && can('project.project.create'))
    candidates.push({
      rank: onProjects ? 0 : 4,
      action: {
        id: 'create.project',
        page: '/projects/new',
        title: `新建项目「${name}」`,
        group: '新建',
        icon: FolderPlus,
        run: ({ go }) => go('/projects/new', { name }),
      },
    })

  if (access.platform && access.system && can('platform.tenant.manage'))
    candidates.push({
      rank: onPlatform ? 0 : 5,
      action: {
        id: 'create.customer',
        page: '/platform/customers',
        title: '开通客户',
        group: '新建',
        icon: Building2,
        run: ({ go }) => go('/platform/customers', { create: '1' }),
      },
    })

  if (!access.system && access.projectId && can('device.slot.manage'))
    candidates.push({
      rank: onDevices ? 0 : 6,
      action: {
        id: 'create.deviceSlot',
        page: '/devices',
        title: '新建设备位',
        group: '新建',
        icon: Plus,
        run: ({ go, projectId }) => go('/devices', { create: 1 }, projectId ?? access.projectId),
      },
    })

  if (!access.system && access.projectId && can('media.asset.upload'))
    candidates.push({
      rank: onContent ? 0 : 7,
      action: {
        id: 'create.media',
        page: '/content',
        title: '上传媒体',
        group: '新建',
        icon: Upload,
        run: ({ go, projectId }) => go('/content', { tab: 'media' }, projectId ?? access.projectId),
      },
    })

  return candidates
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 2)
    .map((c) => c.action)
}
