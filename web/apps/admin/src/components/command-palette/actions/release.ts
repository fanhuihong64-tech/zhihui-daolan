import { ChartLine, HeartPulse, Megaphone, Palette, RotateCcw, Send } from 'lucide-react'
import { definePageActions, withScope } from '../registry.ts'

/** 发布、公告、终端定制与数据 */
export const releaseActions = withScope(
  [
    ...definePageActions('/release', [
      {
        id: 'release.open',
        title: '发布',
        group: '前往',
        icon: Send,
        keywords: ['发布', '版本', '上线', '下发'],
        pinned: true,
        nav: true,
        permissions: ['release.version.read'],
        run: ({ go, projectId }) => go('/release', {}, projectId),
      },
      {
        id: 'release.publish',
        title: '发布新版本',
        group: '操作',
        icon: Send,
        keywords: ['发布', '上线', '下发到大屏', '生成版本'],
        pinned: true,
        permissions: ['release.version.publish'],
        run: ({ go, projectId }) => go('/release', { publish: '1', all: '1' }, projectId),
      },
      {
        id: 'release.check',
        title: '发布前体检',
        group: '操作',
        icon: HeartPulse,
        keywords: ['体检', '检查', '健康检查', '发布前检查'],
        pinned: true,
        permissions: ['release.version.read', 'release.version.submit'],
        run: ({ go, projectId }) => go('/release', { publish: '1' }, projectId),
      },
      {
        id: 'release.rollback',
        title: '回滚上一版',
        group: '操作',
        icon: RotateCcw,
        keywords: ['回滚', '撤销发布', '退回', '恢复'],
        permissions: ['release.rollout.rollback'],
        run: ({ go, projectId }) => go('/release', { rollback: '1' }, projectId),
      },
    ]),
    ...definePageActions('/release/notices', [
      {
        id: 'notice.list',
        title: '公告',
        group: '前往',
        icon: Megaphone,
        keywords: ['公告', '通知', '闭园', '活动'],
        nav: true,
        permissions: ['release.notice.read'],
        run: ({ go, projectId }) => go('/release/notices', {}, projectId),
      },
      {
        id: 'notice.create',
        title: '新建公告',
        group: '新建',
        icon: Megaphone,
        keywords: ['公告', '通知', '闭园', '临时'],
        permissions: ['release.notice.manage'],
        run: ({ go, projectId }) => go('/release/notices', { create: '1' }, projectId),
      },
    ]),
    ...definePageActions('/customize', [
      {
        id: 'terminal.open',
        title: '终端定制',
        group: '前往',
        icon: Palette,
        keywords: ['外观', '主题', '换肤', '屏保', '终端样子'],
        pinned: true,
        nav: true,
        permissions: ['release.customize.edit'],
        run: ({ go, projectId }) => go('/customize', {}, projectId),
      },
    ]),
    ...definePageActions('/insight', [
      {
        id: 'insight.open',
        title: '数据',
        group: '前往',
        icon: ChartLine,
        keywords: ['数据', '统计', '使用次数', '热门点位'],
        pinned: true,
        nav: true,
        permissions: ['insight.stats.read'],
        run: ({ go, projectId }) => go('/insight', {}, projectId),
      },
    ]),
  ],
  'project',
)
