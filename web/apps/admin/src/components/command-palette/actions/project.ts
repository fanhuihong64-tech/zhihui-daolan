import { FolderPlus, LayoutDashboard, LayoutGrid } from 'lucide-react'
import { definePageActions } from '../registry.ts'

/** 概览与项目一览 */
export const projectActions = [
  ...definePageActions('/', [
    {
      id: 'overview.open',
      title: '概览',
      scope: 'project',
      group: '前往',
      icon: LayoutDashboard,
      keywords: ['首页', '项目概览', '工作台'],
      pinned: true,
      nav: true,
      run: ({ go, projectId }) => go('/', {}, projectId),
    },
  ]),
  ...definePageActions('/projects', [
    {
      id: 'project.list',
      title: '全部项目',
      scope: 'system',
      customerOnly: true,
      group: '前往',
      icon: LayoutGrid,
      keywords: ['项目', '项目一览', '所有项目'],
      pinned: true,
      nav: true,
      permissions: ['project.project.read'],
      run: ({ go }) => go('/projects'),
    },
    {
      id: 'project.new',
      title: '新建项目',
      scope: 'system',
      customerOnly: true,
      group: '新建',
      icon: FolderPlus,
      keywords: ['创建项目', '新项目', '起项目'],
      pinned: true,
      permissions: ['project.project.create'],
      run: ({ go, query }) => go('/projects/new', { name: query.trim() || undefined }),
    },
  ]),
]
