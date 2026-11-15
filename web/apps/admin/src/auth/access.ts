import type { AccessView, Session } from '@zhijing/contract'

/**
 * 访问层（二期 2B）：会话里的 `access` 说清这个账号现在在哪一层、能不能回系统、
 * 能进哪些项目、登录该落到哪。这里只做判断，不碰界面与请求，便于单测。
 *
 * 兼容：`access` 是可选字段（旧服务端没有）。缺失时按旧逻辑走——
 * 平台方会话算系统层，客户单位会话算项目层，界面不报错。
 */

export type Layer = 'system' | 'project'

export interface Destination {
  to: string
  search?: Record<string, string>
}

export type LandingTarget =
  | ({ kind: 'system' } & Destination)
  | ({ kind: 'project' } & Destination)
  | { kind: 'empty' }

export function viewOf(session: Session): AccessView | undefined {
  return session.access
}

/** 当前所在层：优先用会话的 access.level，缺失时按旧逻辑（平台方=系统层）。 */
export function sessionLayer(session: Session): Layer {
  return session.access ? session.access.level : legacyLayer(session)
}

function legacyLayer(session: Session): Layer {
  return session.tenant.kind === 'platform' ? 'system' : 'project'
}

/** 能不能进系统层：有系统级权限点才为 true。缺失 access 时平台方会话可以。 */
export function canEnterSystem(session: Session): boolean {
  return session.access ? session.access.canEnterSystem : session.tenant.kind === 'platform'
}

/** 当前所在的项目；系统层为 undefined。 */
export function activeProjectId(session: Session): string | undefined {
  return session.access?.activeProjectId ?? undefined
}

/** 系统层首页：平台方是跨客户的项目总览，客户单位是本单位的项目总览。 */
export function systemHome(session: Session): Destination {
  return { to: session.tenant.kind === 'platform' ? '/platform' : '/projects' }
}

export function projectHome(projectId: string): Destination {
  return { to: '/', search: { p: projectId } }
}

/**
 * 登录（或刚拿到会话）该落到哪：优先 access.landing；
 * landing 为 null 说明没有任何可进入的项目，显示空状态；access 缺失时走旧逻辑。
 */
export function landingTarget(session: Session): LandingTarget {
  const access = session.access
  if (!access) {
    return session.tenant.kind === 'platform'
      ? { kind: 'system', ...systemHome(session) }
      : { kind: 'project', to: '/' }
  }
  if (!access.landing) return { kind: 'empty' }
  if (access.landing.kind === 'system') return { kind: 'system', ...systemHome(session) }
  return { kind: 'project', ...projectHome(access.landing.projectId) }
}

/**
 * 登录成功后真正要去的路由：平台总控的落地优先于 next——
 * 平台账号登录先落在平台总控系统层，不先闪一下项目页（next 指向项目也一样）。
 * 其他账号：带了站内 next 就去那里，否则按访问视图落地。
 */
export function loginTarget(session: Session, next: string | undefined): Destination {
  const target = landingTarget(session)
  if (target.kind === 'system' && session.tenant.kind === 'platform') {
    return { to: target.to, search: target.search }
  }
  if (next?.startsWith('/') && !next.startsWith('//')) return { to: next }
  if (target.kind === 'empty') return { to: '/' }
  return { to: target.to, search: target.search }
}

/**
 * 刷新、切租户、进入项目后该落在哪：看当前层而不是登录落地层——
 * 系统账号刷新时若正在某个项目里，保持原层，不被弹回系统首页。
 */
export function levelTarget(session: Session): LandingTarget {
  const access = session.access
  if (!access) {
    return session.tenant.kind === 'platform'
      ? { kind: 'system', ...systemHome(session) }
      : { kind: 'project', to: '/' }
  }
  if (access.level === 'system') return { kind: 'system', ...systemHome(session) }
  if (access.activeProjectId) return { kind: 'project', ...projectHome(access.activeProjectId) }
  return { kind: 'empty' }
}

/** 系统级菜单：只有在能进系统层、且当前就在系统层时显示。 */
export function showSystemNav(session: Session): boolean {
  const access = session.access
  if (!access) return session.tenant.kind === 'platform'
  return access.canEnterSystem && access.level === 'system'
}

/** 项目级菜单：有当前项目时显示。 */
export function showProjectNav(session: Session): boolean {
  const access = session.access
  if (!access) return session.tenant.kind !== 'platform'
  return access.activeProjectId !== null
}

/** 「返回系统」只在系统账号身处项目层、能回本单位系统层时为真。 */
export function canReturnToSystem(session: Session): boolean {
  return returnStep(session) === 'system'
}

/**
 * 「返回系统」逐级向上（全后台只留这一个返回入口）：
 * - 项目层 → 本单位系统层；
 * - 客户单位的系统层，且账号有平台身份 → 平台总控；
 * - 平台总控自身没有上一层；项目管理员没有系统层可回。
 * 平台成员在客户单位里只有项目级权限时，直接回平台总控。
 * 旧会话（没有 access）：平台身份在客户单位里可以直接回平台总控，其余没有上层。
 */
export type ReturnStep = 'system' | 'platform' | 'none'

export function returnStep(session: Session): ReturnStep {
  const access = session.access
  if (!access) {
    return session.platform && session.tenant.kind !== 'platform' ? 'platform' : 'none'
  }
  if (access.level === 'project') {
    if (access.canEnterSystem) return 'system'
    return session.platform && session.tenant.kind !== 'platform' ? 'platform' : 'none'
  }
  if (session.tenant.kind === 'customer' && session.platform) return 'platform'
  return 'none'
}

export function canReturnUp(session: Session): boolean {
  return returnStep(session) !== 'none'
}

/** 当前项目的名称（用 access.projects，不必再拉项目列表）。 */
export function currentProjectName(session: Session): string | undefined {
  const access = session.access
  if (!access?.activeProjectId) return undefined
  return access.projects.find((p) => p.id === access.activeProjectId)?.name
}

/**
 * 直接敲了系统层网址的项目管理员：页面要落「没有权限」而不是白屏或静默重定向。
 * 旧会话没有 access 时维持原来的外壳重定向，不在这里拦。
 */
export function deniedSystemRoute(session: Session, module: Layer): boolean {
  return Boolean(session.access) && module === 'system' && !canEnterSystem(session)
}
