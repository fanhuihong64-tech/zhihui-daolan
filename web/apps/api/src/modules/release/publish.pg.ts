/**
 * 待发布清单（B4-3 第一步）。
 *
 * 只做「按水位判定 + 人话摘要」：当前水位 ≠ 最近一次已完成发布的水位 = 有待发布改动。
 * 「改了什么」取上次发布之后的审计记录（appendAudit 已有），按 targetType / action 归模块。
 * 打包与下发仍走现有 release.create / build / rollout.create，这一步不改变任何打包行为。
 */

import {
  PUBLISH_MODULE_TITLES,
  PUBLISH_MODULES,
  type PublishModule,
  type PublishModuleMark,
  type PublishPending,
  type PublishPendingGroup,
} from '@zhijing/contract'
import {
  and,
  type Database,
  eq,
  isNull,
  projects,
  sql,
  type Transaction,
  withTenant,
} from '@zhijing/db'
import { contractError } from '../../auth/errors.js'
import { projectScopeCondition } from '../project/repository.pg.js'
import {
  type DeviceScopeInfo,
  devicesForScopes,
  dirtyCustomizationModules,
  type FleetDeviceInfo,
  pendingModules,
} from './publish-marks.js'
import { readLatestDonePublishes, readModuleMarks } from './publish-marks.pg.js'
import {
  groupAuditByModule,
  PENDING_ITEMS_LIMIT,
  type PublishAuditEvent,
  summarizeModule,
} from './publish-summary.js'
import type { ReleaseActor } from './service.pg.js'

const ONLINE_WINDOW = "interval '300 seconds'"
const AUDIT_LIMIT = 500

export interface PublishServiceOptions {
  db: Database
}

interface AuditRow {
  action: string
  target_type: string | null
  target_id: string | null
  target_label: string | null
  occurred_at: unknown
  actor: string | null
  after: Record<string, unknown> | null
}

/**
 * 上次发布之后的审计记录（从各模块水位里最早的那个时间开始读，按模块的精确下界在 TS 里过滤）。
 * 范围为项目本身 + 项目内的点位 / 文本 / 分类 / 空间 / 常用语 / 素材。
 */
async function readAudit(
  tx: Transaction,
  projectId: string,
  since: string,
): Promise<PublishAuditEvent[]> {
  const rows = (
    await tx.execute(sql`
      select a.action, a.target_type, a.target_id, a.target_label, a.occurred_at,
             u.display_name as actor, a.after
        from audit_events a
        left join users u on u.id = a.actor_user_id
       where a.occurred_at > ${since}::timestamptz
         and (
           (a.target_type = 'project' and a.target_id = ${projectId})
           or (a.target_type = 'poi' and a.target_id in (select id::text from pois where project_id = ${projectId}))
           or (a.target_type = 'poi_text' and a.target_id in (select id::text from poi_texts where project_id = ${projectId}))
           or (a.target_type = 'poi_type' and a.target_id in (select id::text from poi_types where project_id = ${projectId}))
           or (a.target_type = 'space' and a.target_id in (select id::text from spaces where project_id = ${projectId}))
           or (a.target_type = 'phrase' and a.target_id in (select id::text from phrases where project_id = ${projectId}))
           or (a.target_type = 'phrase_category' and a.target_id in (select id::text from phrase_categories where project_id = ${projectId}))
           or (a.target_type = 'media' and a.target_id in (select id::text from media_assets where project_id = ${projectId}))
         )
       order by a.occurred_at asc
       limit ${AUDIT_LIMIT}
    `)
  ).rows as unknown as AuditRow[]

  return rows.map((row) => ({
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    targetLabel: row.target_label,
    at: new Date(String(row.occurred_at)),
    actor: row.actor,
    after: (row.after ?? null) as Record<string, unknown> | null,
  }))
}

export class PublishService {
  readonly #db: Database

  constructor(options: PublishServiceOptions) {
    this.#db = options.db
  }

  async #project(tx: Transaction, actor: ReleaseActor, projectId: string) {
    const [row] = await tx
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          isNull(projects.deletedAt),
          projectScopeCondition(actor.scope),
        ),
      )
    if (!row) throw contractError('PROJECT_NOT_FOUND', { projectId })
    return row
  }

  async #fleet(tx: Transaction, projectId: string) {
    const devices = (
      await tx.execute(sql`
        select d.id, d.slot_id, s.device_type_id,
               (d.last_seen_at > now() - ${sql.raw(ONLINE_WINDOW)}) as online
          from devices d
          left join device_slots s on s.id = d.slot_id
         where d.project_id = ${projectId} and d.deleted_at is null and d.lifecycle = 'active'
      `)
    ).rows as unknown as Array<{
      id: string
      slot_id: string | null
      device_type_id: string | null
      online: boolean
    }>
    const groups = (
      await tx.execute(sql`
        select id, device_ids from device_groups
         where project_id = ${projectId} and deleted_at is null
      `)
    ).rows as unknown as Array<{ id: string; device_ids: string[] }>
    return {
      devices: devices.map<FleetDeviceInfo>((row) => ({
        id: row.id,
        slotId: row.slot_id,
        deviceTypeId: row.device_type_id,
        online: Boolean(row.online),
      })),
      groups: groups.map((row) => ({ id: row.id, deviceIds: row.device_ids ?? [] })),
    }
  }

  /** 每个模块脏的终端定制范围（影响面按范围算，而不是整个项目） */
  async #dirtyScopes(
    tx: Transaction,
    projectId: string,
  ): Promise<Record<'appearance' | 'standby', DeviceScopeInfo[]>> {
    const rows = (
      await tx.execute(sql`
        select scope_kind, scope_group_id, scope_device_type_id, scope_slot_id, scope_device_id,
               draft, published, template_id, published_template_id
          from terminal_customizations
         where project_id = ${projectId}
      `)
    ).rows as unknown as Array<{
      scope_kind: DeviceScopeInfo['kind']
      scope_group_id: string | null
      scope_device_type_id: string | null
      scope_slot_id: string | null
      scope_device_id: string | null
      draft: Record<string, unknown> | null
      published: Record<string, unknown> | null
      template_id: string | null
      published_template_id: string | null
    }>
    const out: Record<'appearance' | 'standby', DeviceScopeInfo[]> = {
      appearance: [],
      standby: [],
    }
    for (const row of rows) {
      const dirty = dirtyCustomizationModules(
        row.draft ?? {},
        row.published,
        row.template_id,
        row.published_template_id,
      )
      const scope: DeviceScopeInfo = {
        kind: row.scope_kind,
        groupId: row.scope_group_id,
        deviceTypeId: row.scope_device_type_id,
        slotId: row.scope_slot_id,
        deviceId: row.scope_device_id,
      }
      if (dirty.appearance) out.appearance.push(scope)
      if (dirty.standby) out.standby.push(scope)
    }
    return out
  }

  async pending(actor: ReleaseActor, projectId: string): Promise<PublishPending> {
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      await this.#project(tx, actor, projectId)
      const [marksMap, baselineMap, fleet, dirtyScopes] = await Promise.all([
        readModuleMarks(tx, [projectId]),
        readLatestDonePublishes(tx, [projectId]),
        this.#fleet(tx, projectId),
        this.#dirtyScopes(tx, projectId),
      ])
      const marks = marksMap.get(projectId)
      if (!marks) throw contractError('PROJECT_NOT_FOUND', { projectId })
      const baseline = baselineMap.get(projectId) ?? null

      // 上次发布之后（含打包期间的改动：宁可多报，不静默漏报）
      const since = baseline?.createdAt.toISOString() ?? '1970-01-01T00:00:00.000Z'
      const events = await readAudit(tx, projectId, since)
      const byModule = groupAuditByModule(events)
      const pending = new Set<PublishModule>(pendingModules(marks, baseline?.marks ?? null))

      const allDevices = fleet.devices
      const onlineIds = new Set(allDevices.filter((device) => device.online).map((d) => d.id))
      const projectDevices = { total: allDevices.length, online: onlineIds.size }

      const groups: PublishPendingGroup[] = PUBLISH_MODULES.map((module) => {
        const moduleEvents = byModule.get(module) ?? []
        const summary = summarizeModule(module, moduleEvents)
        const mark: PublishModuleMark = marks[module]
        const isPending = pending.has(module)
        const scopes = module === 'appearance' || module === 'standby' ? dirtyScopes[module] : []
        const affected =
          (module === 'appearance' || module === 'standby') && scopes.length > 0
            ? devicesForScopes(scopes, allDevices, fleet.groups)
            : null
        const devices = affected
          ? {
              total: affected.size,
              online: [...affected].filter((id) => onlineIds.has(id)).length,
            }
          : projectDevices
        return {
          module,
          title: PUBLISH_MODULE_TITLES[module],
          pending: isPending,
          summary: isPending ? summary.summary || fallbackSummary(module, mark) : '',
          changedAt: summary.changedAt ?? mark.at,
          changedBy: summary.changedBy,
          devices,
          items: summary.items.slice(-PENDING_ITEMS_LIMIT),
        }
      })

      const devices = groups.find((group) => group.pending)?.devices ?? projectDevices
      return {
        projectId,
        hasBaseline: baseline !== null,
        baselineAt: baseline ? (baseline.finishedAt ?? baseline.createdAt).toISOString() : null,
        groups,
        totals: {
          modules: groups.filter((group) => group.pending).length,
          items: groups
            .filter((group) => group.pending)
            .reduce((sum, group) => sum + group.items.length, 0),
          devices,
        },
      }
    })
  }
}

function fallbackSummary(module: PublishModule, mark: PublishModuleMark): string {
  if ((module === 'appearance' || module === 'standby') && mark.dirty > 0)
    return `改了 ${mark.dirty} 处${PUBLISH_MODULE_TITLES[module]}`
  return '有改动未发布'
}
