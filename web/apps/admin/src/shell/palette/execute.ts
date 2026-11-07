import type { Intent } from '@zhijing/contract'
import type { ThemePreference } from '@zhijing/tokens'
import type { MotionPreference } from '@zhijing/ui'

/**
 * 动作 → 执行。后台还没有对应功能的动作（M1–M3 上线）在面板里置灰并说明，不假装执行。
 */
export const UNAVAILABLE: Record<string, string> = {
  'poi.delete': '点位编辑随空间编辑器（M2）上线',
  'device.reboot': '远程重启随设备网关（M1）上线',
  'release.publish': '发布审批随发布模块（M3）上线',
}

export interface ExecuteDeps {
  go: (to: string, search?: Record<string, string | undefined>, projectId?: string) => void
  switchProject: (id: string) => void
  openNotifications: (unreadOnly: boolean) => void
  markAllRead: () => void
  setTheme: (theme: ThemePreference) => void
  setMotion: (motion: MotionPreference) => void
}

export function execute(intent: Intent, deps: ExecuteDeps): void {
  const s = intent.slots
  const project = s.project?.id
  const range = s.timeRange
    ? { from: s.timeRange.from, to: s.timeRange.to, range: s.timeRange.label }
    : {}
  switch (intent.action) {
    case 'home.open':
      deps.go('/', {}, project)
      return
    case 'project.list':
      deps.go('/projects')
      return
    case 'project.switch':
      if (project) deps.switchProject(project)
      return
    case 'space.open':
    case 'poi.list':
      deps.go('/space', {}, project)
      return
    case 'poi.open':
      deps.go('/space', { poi: s.poi?.id }, project)
      return
    case 'poi.create':
      deps.go('/space', { create: '1' }, project)
      return
    case 'device.list':
      deps.go('/devices', s.status ? { status: s.status } : {}, project)
      return
    case 'device.open':
      deps.go('/devices', { device: s.device?.id }, project)
      return
    case 'content.open':
      deps.go('/content', {}, project)
      return
    case 'release.list':
      deps.go('/release', range, project)
      return
    case 'insight.open':
      deps.go('/insight', range, project)
      return
    case 'member.list':
      deps.go('/settings/members')
      return
    case 'member.open':
      deps.go('/settings/members', { member: s.member?.id })
      return
    case 'member.invite':
      deps.go('/settings/members', { invite: '1', role: s.role?.id })
      return
    case 'member.assignRole':
      deps.go('/settings/members', { member: s.member?.id, role: s.role?.id })
      return
    case 'member.disable':
      deps.go('/settings/members', { member: s.member?.id, action: 'disable' })
      return
    case 'role.list':
      deps.go('/settings/roles')
      return
    case 'audit.list':
      deps.go('/settings/audit', { ...range, actor: undefined })
      return
    case 'org.open':
      deps.go('/settings/org')
      return
    case 'notification.open':
      deps.openNotifications(s.status === 'unread')
      return
    case 'notification.markRead':
      deps.markAllRead()
      return
    case 'theme.set':
      if (s.value === 'dark' || s.value === 'light' || s.value === 'system') deps.setTheme(s.value)
      return
    case 'motion.set':
      if (s.value === 'reduce' || s.value === 'full') deps.setMotion(s.value)
      return
    default:
      return
  }
}
