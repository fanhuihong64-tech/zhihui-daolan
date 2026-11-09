import type { Intent } from '@zhijing/contract'
import type { ThemePreference } from '@zhijing/tokens'
import type { MotionPreference } from '@zhijing/ui'

/**
 * 动作 → 执行。后台还没有对应功能的动作（M1–M3 上线）在面板里置灰并说明，不假装执行。
 */
export const UNAVAILABLE: Record<string, string> = {
  'poi.delete': '点位编辑随空间编辑器（M2）上线',
}

export interface ExecuteDeps {
  go: (to: string, search?: Record<string, string | undefined>, projectId?: string) => void
  switchProject: (id: string) => void
  openNotifications: (unreadOnly: boolean) => void
  markAllRead: () => void
  setTheme: (theme: ThemePreference) => void
  setMotion: (motion: MotionPreference) => void
  /** 远程重启（面板里已二次确认）：下发指令后打开那台设备看回执 */
  rebootDevice: (deviceId: string, name: string, projectId?: string) => void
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
      // 进入编辑器落点模式，名称预填；点一下底图放下（名称只能是底图上印着的，由人确认）
      deps.go('/space', { create: '1', name: s.name, space: s.space?.id }, project)
      return
    case 'poi.move':
      // 编辑器打开后执行移动（可撤销）；没说参照点时只选中它，等人拖
      deps.go('/space', s.near ? { move: s.poi?.id, near: s.near.id } : { poi: s.poi?.id }, project)
      return
    case 'device.list':
      deps.go('/devices', s.status ? { status: s.status } : {}, project)
      return
    case 'device.open':
      deps.go('/devices', { device: s.device?.id }, project)
      return
    case 'device.reboot':
      if (s.device) deps.rebootDevice(s.device.id, s.device.name, project)
      return
    case 'deviceSlot.create':
      // 激活码明文只出现一次，必须在向导里当场打印或导出，所以这里打开预填好的向导而不是直接建
      deps.go('/devices', { create: '1', count: s.count ? String(s.count) : undefined }, project)
      return
    case 'content.open':
      deps.go('/content', {}, project)
      return
    case 'content.import':
      deps.go('/content', { tab: 'import' }, project)
      return
    case 'voice.generate':
      // 打开语音面板并预选语种；生成前面板会给出条数、去重与额度估算，由人点「生成」
      deps.go('/content', { tab: 'voice', lang: s.value }, project)
      return
    case 'knowledge.open':
      deps.go('/knowledge', {}, project)
      return
    case 'knowledge.ask':
      // 打开问答试验台并带上问题：自动按第一个挂在路网上的设备位作为「您在这里」去问
      deps.go('/knowledge', { tab: 'ask', q: s.value }, project)
      return
    case 'assist.list':
      deps.go('/assist', {}, project)
      return
    case 'phrasebook.open':
      deps.go('/translate/phrases', {}, project)
      return
    case 'release.publish':
      // 打开发布框：先看发布前检查，「生成后下发到全部设备」默认勾上（面板里已确认过一次）
      deps.go('/release', { publish: '1', all: '1' }, project)
      return
    case 'release.rollback':
      // 危险操作：再弹一次回滚确认（写明回到哪一版、影响多少台）
      deps.go('/release', { rollback: '1' }, project)
      return
    case 'terminal.customize':
      // 打开外观编辑器，把这项设置填进草稿（定位到点名的那台设备）；看过预览后由人保存、发布
      deps.go('/customize', { set: s.value, device: s.device?.id }, project)
      return
    case 'terminal.open':
      deps.go('/customize', s.device ? { device: s.device.id } : {}, project)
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
