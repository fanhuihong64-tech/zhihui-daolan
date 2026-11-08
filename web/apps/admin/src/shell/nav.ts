import type { Feature, Intent, Permission, Session } from '@zhijing/contract'
import { featureCatalog, permissionCatalog } from '@zhijing/contract'
import {
  BookOpenText,
  Building2,
  ChartLine,
  Cpu,
  FileText,
  FolderKanban,
  LayoutDashboard,
  MapPinned,
  Palette,
  ScrollText,
  Send,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react'

export type ModuleId =
  | 'home'
  | 'project'
  | 'space'
  | 'content'
  | 'knowledge'
  | 'device'
  | 'release'
  | 'customize'
  | 'insight'
  | 'settings'

export type AppPath =
  | '/'
  | '/projects'
  | '/space'
  | '/content'
  | '/knowledge'
  | '/devices'
  | '/release'
  | '/customize'
  | '/insight'
  | '/settings/members'
  | '/settings/roles'
  | '/settings/audit'
  | '/settings/org'

export interface NavDef {
  id: ModuleId | 'members' | 'roles' | 'audit' | 'org'
  label: string
  /** 手机底部导航用的短名 */
  short?: string
  icon: typeof LayoutDashboard
  to: AppPath
  /** 套餐功能包：没开通的模块整个不出现 */
  feature?: Feature
  /** 需要的权限点（任一）：没有时置灰并说明原因 */
  anyOf?: readonly Permission[]
}

export const NAV: readonly NavDef[] = [
  { id: 'home', label: '工作台', icon: LayoutDashboard, to: '/' },
  {
    id: 'project',
    label: '项目',
    icon: FolderKanban,
    to: '/projects',
    anyOf: ['project.project.read'],
  },
  {
    id: 'space',
    label: '空间与点位',
    short: '空间',
    icon: MapPinned,
    to: '/space',
    anyOf: ['space.space.read'],
  },
  {
    id: 'content',
    label: '内容',
    icon: FileText,
    to: '/content',
    anyOf: ['content.asset.read', 'content.translation.read'],
  },
  {
    id: 'knowledge',
    label: '知识库',
    icon: BookOpenText,
    to: '/knowledge',
    anyOf: ['content.knowledge.read'],
  },
  { id: 'device', label: '设备', icon: Cpu, to: '/devices', anyOf: ['device.unit.read'] },
  {
    id: 'release',
    label: '发布',
    icon: Send,
    to: '/release',
    feature: 'release',
    anyOf: ['release.version.read', 'release.version.submit', 'release.version.publish'],
  },
  {
    id: 'customize',
    label: '终端定制',
    short: '定制',
    icon: Palette,
    to: '/customize',
    feature: 'release',
    anyOf: ['release.version.read', 'release.customize.edit'],
  },
  { id: 'insight', label: '数据', icon: ChartLine, to: '/insight' },
]

export const SETTINGS_NAV: readonly NavDef[] = [
  {
    id: 'members',
    label: '成员',
    icon: Users,
    to: '/settings/members',
    anyOf: ['identity.member.read'],
  },
  {
    id: 'roles',
    label: '角色与权限',
    icon: ShieldCheck,
    to: '/settings/roles',
    anyOf: ['identity.role.read'],
  },
  {
    id: 'audit',
    label: '审计日志',
    icon: ScrollText,
    to: '/settings/audit',
    anyOf: ['identity.audit.read'],
  },
  {
    id: 'org',
    label: '单位信息',
    icon: Building2,
    to: '/settings/org',
    anyOf: ['identity.organization.read'],
  },
]

export const SETTINGS_ROOT: NavDef = {
  id: 'settings',
  label: '设置',
  icon: Settings,
  to: '/settings/members',
}

/**
 * ⌘K 空输入时每个入口对应的"打开"意图（动作 id、对象）。按入口 id 穷举：
 * 新加侧栏入口不在这里登记，类型检查就会报错，避免入口在建议列表里漏掉（之前漏过知识库）。
 */
export const NAV_INTENTS: Record<
  Exclude<NavDef['id'], 'settings'>,
  readonly [string, Intent['object']]
> = {
  home: ['home.open', 'home'],
  project: ['project.list', 'project'],
  space: ['space.open', 'space'],
  content: ['content.open', 'content'],
  knowledge: ['knowledge.open', 'knowledge'],
  device: ['device.list', 'device'],
  release: ['release.list', 'release'],
  customize: ['terminal.open', 'terminal'],
  insight: ['insight.open', 'insight'],
  members: ['member.list', 'member'],
  roles: ['role.list', 'role'],
  audit: ['audit.list', 'audit'],
  org: ['org.open', 'org'],
}

/** 手机底部 5 个常用入口（其余进"更多"） */
export const MOBILE_PRIMARY: readonly ModuleId[] = ['home', 'space', 'device', 'content', 'release']

export type Access = { state: 'ok' } | { state: 'hidden' } | { state: 'denied'; reason: string }

/** 导航项的可见性：功能包没开通 → 不出现；没有权限点 → 置灰并说明 */
export function accessOf(session: Session, def: NavDef): Access {
  if (def.feature && !session.features.includes(def.feature)) return { state: 'hidden' }
  if (!def.anyOf || def.anyOf.some((p) => session.permissions.includes(p))) return { state: 'ok' }
  const first = def.anyOf[0] as Permission
  return {
    state: 'denied',
    reason: `当前角色没有「${permissionCatalog[first]}」权限，请联系单位管理员`,
  }
}

/** 设置分组里第一个可进的页面；一个都没有时设置入口置灰 */
export function settingsEntry(session: Session): { def: NavDef; access: Access } {
  const first = SETTINGS_NAV.find((d) => accessOf(session, d).state === 'ok')
  if (first) return { def: { ...SETTINGS_ROOT, to: first.to }, access: { state: 'ok' } }
  return {
    def: SETTINGS_ROOT,
    access: { state: 'denied', reason: '当前角色没有查看成员、角色、审计或单位信息的权限' },
  }
}

export function featureName(feature: Feature): string {
  return featureCatalog[feature]
}
