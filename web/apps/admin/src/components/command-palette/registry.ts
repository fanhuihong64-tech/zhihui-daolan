/**
 * 动作注册表：每个页面在自己的 actions/*.ts 里声明「这个页面能做什么」，
 * 搜索框只负责收集、按权限过滤、排序与执行。新增页面动作时改对应文件，不改面板。
 */
import type { Permission } from '@zhijing/contract'
import type { LucideIcon } from 'lucide-react'

export interface PaletteIo {
  projectId?: string | undefined
  query: string
  go: (
    to: string,
    search?: Record<string, string | number | undefined>,
    projectId?: string,
    params?: Record<string, string>,
  ) => void
  switchProject: (id: string) => void
  setTheme: (theme: 'light' | 'dark' | 'system') => void
  setMotion: (motion: 'reduce' | 'full') => void
}

export type PaletteScope = 'any' | 'project' | 'system' | 'platform'

export interface PaletteAction {
  id: string
  /** 声明这个动作的页面（路由模板）；'*' 表示与页面无关 */
  page: string
  /** 在哪个层出现；默认 any（外观类），和侧栏 navForLayer 同口径 */
  scope?: PaletteScope
  /** 只给客户单位会话（平台总控里不出现） */
  customerOnly?: boolean
  title: string
  /** 搜索无输入时的分组，也是"要做的事"的分类 */
  group: string
  icon: LucideIcon
  keywords?: readonly string[]
  /** 需要的权限点（任一）；没有就任何登录账号都能看到 */
  permissions?: readonly Permission[]
  /** 只在平台方会话里出现 */
  platformOnly?: boolean
  /** 空输入时是否作为常用动作列出 */
  pinned?: boolean
  /** 是不是这一页的入口（最近访问按路由记它） */
  nav?: boolean
  run: (io: PaletteIo) => void
}

export interface PaletteAccess {
  permissions: ReadonlySet<string>
  platform: boolean
  /** 当前在系统层（showSystemNav） */
  system: boolean
  /** 能不能进系统层（canEnterSystem） */
  canEnterSystem: boolean
  projectId?: string | undefined
}

type ActionInput = Omit<PaletteAction, 'page'>

/** 在页面文件里用：给一组动作补上所属页面 */
export function definePageActions(page: string, actions: readonly ActionInput[]): PaletteAction[] {
  return actions.map((action) => ({ ...action, page }))
}

/** 给一组页面动作标上所属层（项目层/系统层/任何层），和侧栏同口径 */
export function withScope(actions: readonly PaletteAction[], scope: PaletteScope): PaletteAction[] {
  return actions.map((action) => ({ ...action, scope }))
}

/** 只保留当前账号能用的动作：越权、平台专属项直接不出现 */
export function visibleActions(
  actions: readonly PaletteAction[],
  access: PaletteAccess,
): PaletteAction[] {
  return actions.filter((action) => {
    if (action.platformOnly && !access.platform) return false
    if (action.customerOnly && access.platform) return false
    if (action.scope === 'platform' && !access.platform) return false
    if (action.scope === 'system' && (!access.system || !access.canEnterSystem)) return false
    if (action.scope === 'project' && access.system) return false
    return (
      !action.permissions?.length ||
      action.permissions.some((permission) => access.permissions.has(permission))
    )
  })
}

/** 当前路由对应的页面入口（最长前缀匹配，/devices/abc 记成 /devices） */
export function navActionForPath(
  actions: readonly PaletteAction[],
  pathname: string,
): PaletteAction | undefined {
  return actions
    .filter(
      (action) =>
        action.nav &&
        (pathname === action.page ||
          (action.page !== '/' && pathname.startsWith(`${action.page}/`))),
    )
    .sort((a, b) => b.page.length - a.page.length)[0]
}
