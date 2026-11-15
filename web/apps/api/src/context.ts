import {
  type DataScope,
  FEATURES,
  type Feature,
  PERMISSIONS,
  type Permission,
} from '@zhijing/contract'
import type { IdempotencyStore } from '@zhijing/db'
import type { FastifyBaseLogger, FastifyRequest } from 'fastify'
import type { AuthService, ResolvedSession } from './auth/service.js'

/**
 * 已认证的调用者，由会话解析（auth/service.ts）。租户、角色、权限一律来自会话，不信任入参。
 * permissions 已按租户套餐过滤；角色预览期间是被预览角色的权限。
 */
export interface Principal {
  userId: string
  tenantId: string
  /** 会话 ID；单测里直接构造的身份为 null */
  sessionId: string | null
  roleKey: string
  permissions: ReadonlySet<Permission>
  features: ReadonlySet<Feature>
  dataScope: DataScope
  /** 正在以哪个角色视角预览（只读）；null 表示没有 */
  previewRoleKey: string | null
  /** 当前所在的项目（二期 2B）：null = 系统层。由会话的 active_project_id 解析。 */
  activeProjectId: string | null
  /** 最近一次二次验证的时间 */
  stepUpAt: Date | null
  /** 以平台方身份进入的客户单位（不是这个单位的成员）；缺省 false */
  onBehalf?: boolean
}

/** 单测用：构造一个身份，缺省为全部权限、全部功能包、全部数据范围。 */
export function createPrincipal(partial: Partial<Principal> & { tenantId: string }): Principal {
  return {
    userId: '019a5d00-0000-7000-8000-0000000000aa',
    sessionId: null,
    roleKey: 'tenant.admin',
    permissions: new Set(PERMISSIONS),
    features: new Set(FEATURES),
    dataScope: { kind: 'all', projectIds: [], regions: [] },
    previewRoleKey: null,
    activeProjectId: null,
    stepUpAt: null,
    ...partial,
  }
}

/** 项目级数据范围（第 3 道闸）：仓储按它过滤。 */
export interface ProjectScope extends DataScope {
  userId: string
}

export function projectScopeOf(principal: Principal | null): ProjectScope | undefined {
  return principal ? { ...principal.dataScope, userId: principal.userId } : undefined
}

/** 本次请求的 Cookie 读写（auth 接口用来写会话 Cookie）。 */
export interface CookieJar {
  get(name: string): string | undefined
  set(name: string, value: string, maxAgeSeconds: number): void
  clear(name: string): void
}

/** 每个 oRPC 过程拿到的上下文。 */
export interface RequestContext {
  traceId: string
  logger: FastifyBaseLogger
  principal: Principal | null
  idempotencyKey: string | undefined
  /** 幂等键存储（PG：idempotency_keys）。未提供时幂等中间件不生效（仅限单测）。 */
  idempotency?: IdempotencyStore | undefined
  cookies: CookieJar
  ip: string
  userAgent: string | undefined
  /** 认证服务；未配置时 auth / member / role / audit 接口返回 SERVICE_UNAVAILABLE（仅限单测） */
  auth?: AuthService | undefined
  /** 本次请求解析出的会话（由 Cookie 解析；单测直接注入 principal 时为 null） */
  session?: ResolvedSession | null | undefined
}

export type ResolvePrincipal = (
  request: FastifyRequest,
) => Principal | null | Promise<Principal | null>
