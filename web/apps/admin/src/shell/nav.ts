import type { Feature, Intent, Permission, Session } from '@zhijing/contract'
import { featureCatalog, permissionCatalog } from '@zhijing/contract'
import {
  BookOpenText,
  Building2,
  ChartLine,
  Cpu,
  FileText,
  Languages,
  LayoutDashboard,
  LayoutGrid,
  LayoutTemplate,
  LifeBuoy,
  MapPinned,
  MonitorSmartphone,
  Palette,
  ScrollText,
  Send,
  Shapes,
  Tags,
  Server,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { showSystemNav } from '../auth/access.ts'

export type ModuleId =
  | 'home'
  | 'project'
  | 'space'
  | 'poi-types'
  | 'poi-icons'
  | 'content'
  | 'knowledge'
  | 'translate'
  | 'device'
  | 'assist'
  | 'release'
  | 'customize'
  | 'insight'
  | 'settings'
  | 'platform'
  | 'platform-customers'
  | 'platform-devices'
  | 'platform-types'
  | 'platform-templates'
  | 'platform-system'

export type AppPath =
  | '/'
  | '/projects'
  | '/space'
  | '/poi-types'
  | '/poi-icons'
  | '/content'
  | '/knowledge'
  | '/translate/phrases'
  | '/devices'
  | '/assist'
  | '/release'
  | '/customize'
  | '/insight'
  | '/settings/members'
  | '/settings/roles'
  | '/settings/audit'
  | '/settings/org'
  | '/platform'
  | '/platform/customers'
  | '/platform/devices'
  | '/platform/device-types'
  | '/platform/templates'
  | '/platform/system'

export interface NavDef {
  id: ModuleId | 'members' | 'roles' | 'audit' | 'org'
  label: string
  /** 手机底部导航用的短名 */
  short?: string
  icon: typeof LayoutDashboard
  to: AppPath
  /** 套餐功能包：没开通的模块整个不出现 */
  feature?: Feature
  /** 需要的权限点（任一）：没有时侧栏不显示（直接输入地址时页面说明缺哪个权限） */
  anyOf?: readonly Permission[]
  /** 侧栏里挂在哪个入口下面（子项缩进显示），如知识库挂在「内容与讲解」下 */
  parent?: ModuleId
  /** 还没做完的页面：侧栏不显示，路由仍可达并显示明确的空状态 */
  unfinished?: boolean
}

/**
 * 项目工作区侧栏：最上面是「全部项目」（本单位项目一览），然后按做事顺序 概览 → 空间与点位 → 内容与讲解（知识库挂在下面）→ 设备 → 终端定制 → 发布 → 数据；
 * 设置在底部。项目在顶栏切换，不占侧栏。
 * 「实时翻译」（feat/voice-translate）加在「内容与讲解」组下：{ parent: 'content', … }，排在知识库后面。
 */
export const NAV: readonly NavDef[] = [
  {
    id: 'project',
    label: '全部项目',
    short: '项目',
    icon: LayoutGrid,
    to: '/projects',
    anyOf: ['project.project.read'],
  },
  { id: 'home', label: '概览', icon: LayoutDashboard, to: '/' },
  {
    id: 'space',
    label: '空间与点位',
    short: '空间',
    icon: MapPinned,
    to: '/space',
    anyOf: ['space.space.read'],
  },
  // 「内容与讲解」已并入空间与点位（点位的介绍、图片、讲解都在右侧栏直接改）；
  // 知识库与实时翻译提为一级入口
  {
    id: 'knowledge',
    label: '知识库',
    icon: BookOpenText,
    to: '/knowledge',
    anyOf: ['content.knowledge.read'],
  },
  {
    id: 'translate',
    label: '实时翻译',
    short: '翻译',
    icon: Languages,
    to: '/translate/phrases',
    feature: 'voice',
    anyOf: ['ai.livetranslate.use'],
  },
  {
    id: 'poi-types',
    label: '分类',
    short: '分类',
    icon: Tags,
    to: '/poi-types',
    anyOf: ['space.space.read'],
    parent: 'space',
  },
  {
    id: 'poi-icons',
    label: '点位图标',
    short: '图标',
    icon: Shapes,
    to: '/poi-icons',
    anyOf: ['space.space.read'],
    parent: 'space',
  },
  { id: 'device', label: '设备', icon: Cpu, to: '/devices', anyOf: ['device.unit.read'] },
  // 现场求助（feat/assist-call）：求助记录与项目求助设置；告警弹窗在外壳里，任何页面都会弹
  {
    id: 'assist',
    label: '求助记录',
    short: '求助',
    icon: LifeBuoy,
    to: '/assist',
    anyOf: ['assist.request.handle'],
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
  {
    id: 'release',
    label: '发布',
    icon: Send,
    to: '/release',
    feature: 'release',
    anyOf: ['release.version.read', 'release.version.submit', 'release.version.publish'],
  },
  // 数据统计（feat/insight）：终端匿名互动的按天汇总，有查看权限才显示
  { id: 'insight', label: '数据', icon: ChartLine, to: '/insight', anyOf: ['insight.stats.read'] },
]

/** 本单位的项目一览（也在侧栏最上面），给命令面板与顶栏项目切换器的「全部项目」用 */
export const PROJECTS_NAV: NavDef = {
  id: 'project',
  label: '全部项目',
  icon: LayoutGrid,
  to: '/projects',
  anyOf: ['project.project.read'],
}

/** 平台总控侧栏（系统主人登录后默认落地；会话租户是平台方时显示） */
export const PLATFORM_NAV: readonly NavDef[] = [
  {
    id: 'platform',
    label: '项目一览',
    icon: LayoutGrid,
    to: '/platform',
    anyOf: ['platform.tenant.read'],
  },
  {
    id: 'platform-customers',
    label: '客户与项目',
    short: '客户',
    icon: Building2,
    to: '/platform/customers',
    anyOf: ['platform.tenant.read'],
  },
  {
    id: 'platform-devices',
    label: '设备总表',
    short: '设备',
    icon: Cpu,
    to: '/platform/devices',
    anyOf: ['platform.tenant.read'],
  },
  {
    id: 'platform-types',
    label: '设备类型',
    short: '类型',
    icon: MonitorSmartphone,
    to: '/platform/device-types',
    anyOf: ['platform.tenant.read'],
  },
  {
    id: 'platform-templates',
    label: '模板库',
    short: '模板',
    icon: LayoutTemplate,
    to: '/platform/templates',
    anyOf: ['platform.tenant.read'],
  },
  {
    id: 'platform-system',
    label: '系统',
    icon: Server,
    to: '/platform/system',
    anyOf: ['platform.tenant.read'],
  },
]

/** 手机底部常用入口（平台总控） */
export const MOBILE_PLATFORM: readonly ModuleId[] = [
  'platform',
  'platform-customers',
  'platform-devices',
  'platform-types',
]

/** 手机底部常用入口（客户单位在系统层）：项目总览 + 设置里常用的三项 */
export const MOBILE_SYSTEM: readonly string[] = ['project', 'members', 'roles', 'audit']

/**
 * 项目级入口（层内导航用）：全部项目现在是系统层入口，不在其中。
 * 菜单怎么分层：系统层显示系统菜单，项目层只在有当前项目时显示项目菜单（见 auth/access.ts）。
 */
export const PROJECT_NAV: readonly NavDef[] = NAV.filter((d) => d.id !== 'project')

/** 模块属于哪一层：项目总览、设置、平台总控都是系统层；其余页面都在某个项目里。 */
export function moduleLayer(module: ModuleId): 'system' | 'project' {
  return module === 'project' || module === 'settings' || module.startsWith('platform')
    ? 'system'
    : 'project'
}

/** 当前会话在平台总控（会话租户是平台方） */
export function isPlatformSession(session: Session): boolean {
  return session.tenant.kind === 'platform'
}

/** 侧栏里显示的入口：没开通、没权限、没做完的都不显示 */
export function visibleNav(session: Session, defs: readonly NavDef[]): NavDef[] {
  return defs.filter((d) => !d.unfinished && accessOf(session, d).state === 'ok')
}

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
/** 平台总控的导航项（只在平台方会话里出现，没有对应的 ⌘K 意图） */
export type PlatformNavId = Extract<ModuleId, `platform${string}`>
export function isPlatformNavId(id: NavDef['id']): id is PlatformNavId {
  return id === 'platform' || id.startsWith('platform-')
}

export const NAV_INTENTS: Record<
  Exclude<NavDef['id'], 'settings' | PlatformNavId>,
  readonly [string, Intent['object']]
> = {
  home: ['home.open', 'home'],
  project: ['project.list', 'project'],
  space: ['space.open', 'space'],
  'poi-types': ['space.open', 'space'],
  'poi-icons': ['space.open', 'space'],
  content: ['content.open', 'content'],
  knowledge: ['knowledge.open', 'knowledge'],
  translate: ['phrasebook.open', 'phrasebook'],
  device: ['device.list', 'device'],
  assist: ['assist.list', 'assist'],
  release: ['release.list', 'release'],
  customize: ['terminal.open', 'terminal'],
  insight: ['insight.open', 'insight'],
  members: ['member.list', 'member'],
  roles: ['role.list', 'role'],
  audit: ['audit.list', 'audit'],
  org: ['org.open', 'org'],
}

/** 手机底部常用入口名单（底栏最多露 4 个，其余进"更多"，见 splitMobileNav） */
export const MOBILE_PRIMARY: readonly ModuleId[] = ['home', 'space', 'device', 'release']

/** 底栏格数上限 5（含「更多」一格），故常用入口最多露出的个数 */
export const MOBILE_PRIMARY_MAX = 4

/**
 * 手机底栏与「更多」面板共用同一份切分：可见导航里按常用名单顺序取前
 * MOBILE_PRIMARY_MAX 个进底栏，其余进「更多」——两处各算各的会让名单第 5 个入口两边都到不了。
 */
export function splitMobileNav<T extends { id: string }>(
  shown: readonly T[],
  primaryIds: readonly string[],
): { primary: T[]; rest: T[] } {
  const wanted = primaryIds
    .map((id) => shown.find((n) => n.id === id))
    .filter((d): d is T => Boolean(d))
  const primary = wanted.slice(0, MOBILE_PRIMARY_MAX)
  const rest = shown.filter((d) => !primary.includes(d))
  return { primary, rest }
}

export type Access = { state: 'ok' } | { state: 'hidden' } | { state: 'denied'; reason: string }

/**
 * 侧栏 / 底栏按层取菜单：系统层给系统菜单（平台总控或本单位的项目总览）+ 设置，
 * 项目层只给项目菜单；项目管理员（canEnterSystem=false）在任何页面都拿不到系统菜单。
 */
export function navForLayer(session: Session): {
  system: boolean
  items: readonly NavDef[]
  settings: readonly NavDef[]
} {
  if (showSystemNav(session)) {
    return {
      system: true,
      items: isPlatformSession(session) ? PLATFORM_NAV : [PROJECTS_NAV],
      settings: SETTINGS_NAV,
    }
  }
  return { system: false, items: PROJECT_NAV, settings: [] }
}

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
