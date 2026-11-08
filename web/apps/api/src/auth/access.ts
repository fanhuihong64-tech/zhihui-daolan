import { AsyncLocalStorage } from 'node:async_hooks'
import {
  type AuditEvent,
  type DataScope,
  dataScopeSchema,
  type Feature,
  filterByFeatures,
  isFeature,
  isPermission,
  type Permission,
  ROLE_TEMPLATE_BY_KEY,
  type RoleLevel,
  type TenantKind,
  templatesForTenant,
} from '@zhijing/contract'
import { isUuidV7 } from '@zhijing/core'
import { and, auditEvents, eq, isNull, roles, type Transaction, tenants } from '@zhijing/db'

/** 租户的套餐信息（在 withTenant 事务里读，RLS 只放行当前租户这一行）。 */
export interface TenantInfo {
  id: string
  name: string
  kind: TenantKind
  features: Feature[]
}

export async function readTenant(tx: Transaction, tenantId: string): Promise<TenantInfo | null> {
  const [row] = await tx
    .select({ id: tenants.id, name: tenants.name, kind: tenants.kind, features: tenants.features })
    .from(tenants)
    .where(and(eq(tenants.id, tenantId), eq(tenants.status, 'active'), isNull(tenants.deletedAt)))
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as TenantKind,
    features: row.features.filter(isFeature),
  }
}

/** 解析后的角色：内置模板或本租户的自定义角色。 */
export interface ResolvedRole {
  key: string
  name: string
  description: string
  level: RoleLevel
  builtIn: boolean
  /** 角色本身登记的权限点（未按套餐过滤） */
  permissions: Permission[]
  defaultScope: DataScope['kind']
  version: number | null
}

/** 某租户可用的角色：该租户类型可用的模板，或本租户未删除的自定义角色。 */
export async function resolveRole(
  tx: Transaction,
  tenant: TenantInfo,
  roleKey: string,
): Promise<ResolvedRole | null> {
  const template = ROLE_TEMPLATE_BY_KEY.get(roleKey)
  if (template) {
    if (!templatesForTenant(tenant.kind).some((t) => t.key === roleKey)) return null
    return {
      key: template.key,
      name: template.name,
      description: template.description,
      level: template.level,
      builtIn: true,
      permissions: [...template.permissions],
      defaultScope: template.defaultScope,
      version: null,
    }
  }
  if (!isUuidV7(roleKey)) return null
  const [row] = await tx
    .select()
    .from(roles)
    .where(and(eq(roles.tenantId, tenant.id), eq(roles.id, roleKey), isNull(roles.deletedAt)))
  if (!row) return null
  return {
    key: row.id,
    name: row.name,
    description: row.description,
    level: tenant.kind === 'platform' ? 'platform' : tenant.kind === 'agent' ? 'agent' : 'tenant',
    builtIn: false,
    permissions: row.permissions.filter(isPermission),
    defaultScope: row.defaultScope as DataScope['kind'],
    version: row.version,
  }
}

/** 生效权限 = 角色权限点 ∩ 租户已开通功能包（第 1、2 道闸合并）。 */
export function effectivePermissions(role: ResolvedRole, tenant: TenantInfo): Permission[] {
  return filterByFeatures(role.permissions, tenant.features).sort()
}

export function parseDataScope(value: unknown): DataScope {
  const parsed = dataScopeSchema.safeParse(value)
  return parsed.success ? parsed.data : { kind: 'own', projectIds: [], regions: [] }
}

/**
 * 本次请求是否为平台方「代客户操作」：请求入口按会话设置，appendAudit 没显式给 onBehalf 时取它，
 * 这样各业务模块写的审计不用逐个改，就能在客户单位的审计里标出「平台代操作」。
 */
export const auditScope = new AsyncLocalStorage<{ onBehalf: boolean }>()

/** 一条要写入的审计事件。 */
export interface AuditEntry {
  tenantId: string | null
  actorUserId: string | null
  action: AuditEvent['action']
  targetType?: string
  targetId?: string
  targetLabel?: string
  before?: Record<string, unknown>
  after?: Record<string, unknown>
  ip?: string
  userAgent?: string | undefined
  traceId?: string
  onBehalf?: boolean
}

/**
 * 写审计（只追加）。租户事件必须在该租户的 withTenant 事务里写（RLS WITH CHECK）；
 * tenant_id 为空的账号级事件可以在任意事务里写。不用 RETURNING：账号级事件对租户不可见。
 */
export async function appendAudit(tx: Transaction, entry: AuditEntry): Promise<void> {
  await tx.insert(auditEvents).values({
    tenantId: entry.tenantId,
    actorUserId: entry.actorUserId,
    action: entry.action,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    targetLabel: entry.targetLabel ?? null,
    before: entry.before ?? null,
    after: entry.after ?? null,
    ip: entry.ip ?? null,
    userAgent: entry.userAgent?.slice(0, 300) ?? null,
    traceId: entry.traceId ?? null,
    onBehalf: entry.onBehalf ?? auditScope.getStore()?.onBehalf ?? false,
  })
}
