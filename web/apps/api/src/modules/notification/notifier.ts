import type { DomainEvent, NotificationCategory, Permission } from '@zhijing/contract'
import type { OutboxEvent } from '@zhijing/db'
import { and, type Database, eq, inArray, memberships, ne, users, withTenant } from '@zhijing/db'
import { effectivePermissions, readTenant, resolveRole } from '../../auth/access.js'
import type { NotificationDraft, NotificationRepository } from './repository.js'

/** 生成通知要查的目录信息（Pg 实现见下方；单测可注入内存实现） */
export interface NotifyDirectory {
  /** 本租户内有效成员中，生效权限含 permission 的账号 */
  usersWithPermission(tenantId: string, permission: Permission): Promise<string[]>
  displayName(tenantId: string, userId: string): Promise<string | null>
  roleName(tenantId: string, roleKey: string): Promise<string>
}

/** 新通知写入后发信号（Redis 频道 zhijing:events:<tenant>），实时通道转给收件人 */
export type NotifySignal = (
  tenantId: string,
  rows: { id: string; userId: string; category: NotificationCategory }[],
) => Promise<void>

type Payload<T extends DomainEvent['type']> = Extract<DomainEvent, { type: T }>['payload']

const AUDITORS: Permission = 'identity.audit.read'

/**
 * 领域事件 → 通知。只由真实事件生成，不造模拟通知。
 * 收件人：本单位有「查看审计日志」权限的人（管理员）+ 被操作的那个人；操作人自己不收。
 * 至少一次投递：(event_id, user_id) 唯一，重复处理不重复发。
 */
export class Notifier {
  readonly #repo: NotificationRepository
  readonly #dir: NotifyDirectory
  readonly #signal: NotifySignal

  constructor(repo: NotificationRepository, dir: NotifyDirectory, signal: NotifySignal) {
    this.#repo = repo
    this.#dir = dir
    this.#signal = signal
  }

  /** 处理的事件类型（server.ts 用它在领域事件总线上登记） */
  static readonly EVENT_TYPES = [
    'identity.member.invited',
    'identity.member.role_changed',
    'identity.member.disabled',
    'identity.role.created',
    'identity.role.updated',
    'device.unit.activated',
    'device.unit.revoked',
    'device.unit.retired',
    'device.unit.health_changed',
    'system.certificate.expiring',
  ] as const

  readonly handle = async (event: OutboxEvent): Promise<void> => {
    const drafts = await this.draftsFor(event)
    const inserted = await this.#repo.insertForEvent(event.tenantId, drafts)
    if (inserted.length) await this.#signal(event.tenantId, inserted)
  }

  async draftsFor(event: OutboxEvent): Promise<NotificationDraft[]> {
    const t = event.tenantId
    const actorId = (event.payload as { actorUserId?: string | null }).actorUserId ?? null
    const actor = actorId ? await this.#dir.displayName(t, actorId) : null
    const by = actor ? `操作人：${actor}` : null
    const auditors = await this.#dir.usersWithPermission(t, AUDITORS)
    const drafts: NotificationDraft[] = []
    const add = (
      userIds: Iterable<string>,
      category: NotificationCategory,
      title: string,
      body: string | null,
      link: string,
    ) => {
      for (const userId of new Set(userIds)) {
        if (userId === actorId) continue
        drafts.push({
          userId,
          category,
          eventId: event.id,
          eventType: event.type,
          title,
          body,
          link,
        })
      }
    }

    switch (event.type) {
      case 'identity.member.invited': {
        const p = event.payload as Payload<'identity.member.invited'>
        const role = await this.#dir.roleName(t, p.roleKey)
        add(
          auditors,
          'system',
          `已邀请「${p.displayName}」加入`,
          join(`角色：${role}`, by),
          '/settings/members',
        )
        break
      }
      case 'identity.member.role_changed': {
        const p = event.payload as Payload<'identity.member.role_changed'>
        const [from, to] = await Promise.all([
          this.#dir.roleName(t, p.fromRoleKey),
          this.#dir.roleName(t, p.toRoleKey),
        ])
        add(
          auditors.filter((u) => u !== p.userId),
          'audit',
          `「${p.displayName}」的角色改为「${to}」`,
          join(`原角色：${from}`, by),
          '/settings/members',
        )
        add(
          [p.userId],
          'audit',
          `你的角色已改为「${to}」`,
          '新的权限已生效，可用的菜单可能有变化',
          '/',
        )
        break
      }
      case 'identity.member.disabled': {
        const p = event.payload as Payload<'identity.member.disabled'>
        add(
          auditors,
          'system',
          `成员「${p.displayName}」已停用`,
          join('对方在本单位的会话已全部下线', by),
          '/settings/members',
        )
        break
      }
      case 'identity.role.created': {
        const p = event.payload as Payload<'identity.role.created'>
        add(auditors, 'audit', `新建了角色「${p.name}」`, by, '/settings/roles')
        break
      }
      case 'identity.role.updated': {
        const p = event.payload as Payload<'identity.role.updated'>
        const what = p.changed.includes('permissions') ? '权限' : '信息'
        add(auditors, 'audit', `角色「${p.name}」的${what}已修改`, by, '/settings/roles')
        break
      }
      // 设备（M1）：发给能管设备的人（有 device.slot.manage）；上线 / 离线只走实时推送，不发通知以免刷屏
      case 'device.unit.activated': {
        const p = event.payload as Payload<'device.unit.activated'>
        const managers = await this.#dir.usersWithPermission(t, 'device.slot.manage')
        const how = p.method === 'device_code' ? '设备码认领' : '终端输入激活码'
        add(
          managers,
          'device',
          `设备位「${p.name}」已激活`,
          join(how, p.replacedDeviceId ? '已替换旧设备' : null, by),
          `/devices/${p.deviceId}`,
        )
        break
      }
      case 'device.unit.revoked':
      case 'device.unit.retired': {
        const p = event.payload as Payload<'device.unit.retired'>
        const managers = await this.#dir.usersWithPermission(t, 'device.slot.manage')
        const what = event.type === 'device.unit.revoked' ? '凭据已吊销' : '已退役'
        add(managers, 'device', `设备「${p.name}」${what}`, by, `/devices/${p.deviceId}`)
        break
      }
      case 'device.unit.health_changed': {
        const p = event.payload as Payload<'device.unit.health_changed'>
        if (p.to !== 'critical') break
        const watchers = await this.#dir.usersWithPermission(t, 'device.unit.read')
        add(
          watchers,
          'device',
          `设备「${p.name}」健康异常`,
          p.issues.join('、') || null,
          `/devices/${p.deviceId}`,
        )
        break
      }
      // 系统（平台方）：对外证书 14 天内到期，发给能看平台总控的人；同一张证书只发一次（发送前已在设置里记过）
      case 'system.certificate.expiring': {
        const p = event.payload as Payload<'system.certificate.expiring'>
        const admins = await this.#dir.usersWithPermission(t, 'platform.tenant.read')
        const expiresOn = new Date(p.expiresAt).toISOString().slice(0, 10)
        add(
          admins,
          'system',
          p.daysLeft > 0 ? `对外证书还有 ${p.daysLeft} 天到期` : '对外证书已过期',
          join(p.host ? `域名：${p.host}` : null, `到期日：${expiresOn}`, '请尽快更换证书'),
          '/platform/system',
        )
        break
      }
      default:
        break
    }
    return drafts
  }
}

const join = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ') || null

/** NotifyDirectory 的 PostgreSQL 实现（在 withTenant 里查，RLS 生效） */
export class PgNotifyDirectory implements NotifyDirectory {
  readonly #db: Database

  constructor(db: Database) {
    this.#db = db
  }

  usersWithPermission(tenantId: string, permission: Permission) {
    return withTenant(this.#db, tenantId, async (tx) => {
      const tenant = await readTenant(tx, tenantId)
      if (!tenant) return []
      const rows = await tx
        .select({ userId: memberships.userId, roleKey: memberships.roleKey })
        .from(memberships)
        .where(and(eq(memberships.tenantId, tenantId), ne(memberships.status, 'disabled')))
      const allowed = new Map<string, boolean>()
      const out: string[] = []
      for (const r of rows) {
        if (!allowed.has(r.roleKey)) {
          const role = await resolveRole(tx, tenant, r.roleKey)
          allowed.set(
            r.roleKey,
            Boolean(role && effectivePermissions(role, tenant).includes(permission)),
          )
        }
        if (allowed.get(r.roleKey)) out.push(r.userId)
      }
      return out
    })
  }

  displayName(tenantId: string, userId: string) {
    return withTenant(this.#db, tenantId, async (tx) => {
      const [row] = await tx
        .select({ name: users.displayName })
        .from(users)
        .where(inArray(users.id, [userId]))
      return row?.name ?? null
    })
  }

  roleName(tenantId: string, roleKey: string) {
    return withTenant(this.#db, tenantId, async (tx) => {
      const tenant = await readTenant(tx, tenantId)
      const role = tenant ? await resolveRole(tx, tenant, roleKey) : null
      return role?.name ?? '已删除的角色'
    })
  }
}
