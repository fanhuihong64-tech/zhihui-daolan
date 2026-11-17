import { MapPin, MapPinned } from 'lucide-react'
import { definePageActions, withScope } from '../registry.ts'

/** 空间与点位 */
export const spaceActions = withScope(
  definePageActions('/space', [
    {
      id: 'space.open',
      title: '空间与点位',
      group: '前往',
      icon: MapPinned,
      keywords: ['空间', '点位', '地图', '底图', '路网', '路线'],
      pinned: true,
      nav: true,
      permissions: ['space.space.read'],
      run: ({ go, projectId }) => go('/space', {}, projectId),
    },
    {
      id: 'poi.create',
      title: '新建点位',
      group: '新建',
      icon: MapPin,
      keywords: ['添加点位', '落点', '标的', '新增地点'],
      pinned: true,
      permissions: ['space.poi.create'],
      run: ({ go, projectId, query }) =>
        go('/space', { create: 1, ...(query.trim() ? { name: query.trim() } : {}) }, projectId),
    },
  ]),
  'project',
)
