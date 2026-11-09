/**
 * 现场求助（docs/现场求助与通话.md）：
 *
 * - 建单：终端经设备网关上行 assist.raise（Redis 流 zj:dev:up，kind = assist）。同设备同本地去重键只建一次（补发、网关重试都安全）；
 *   同设备 60 秒内重复按合并进那张还没关闭的单（presses + 1，不再通知）。设备位、底图位置、设备名在建单时拍快照。
 * - 通知：建单后按项目设置通知首批接收人（没配 = 本项目全部有 assist.request.handle 的成员），站内通知 + 实时事件；
 *   60 秒还没人接 → 升级（level 1）通知升级接收人与全部有处理权限的成员。通道可插拔（channels.ts），短信 / 微信只留接口。
 * - 处理：待接 → 处理中（接听视频 / 接听语音 / 回文字 / 我去现场）→ 已解决；待接、处理中都可标误报。每一步审计、发领域事件
 *   assist.request.updated（后台任何页面据此弹窗或收起），并经网关推 assist.ack 给终端；回文字推 assist.reply。
 * - 响应时长 = 接单（或直接标误报）− 后台收到；离线补发的单从「收到」算，游客等了多久另看 raisedAt。
 * - 通话信令：后台接单人经 signal 发给终端（assist.signal 下行）；终端的信令经网关上行，校验设备、单与接单人后
 *   发到实时频道（kind = signal）只推给接单人。callId、SDP、候选都不落库。接听视频 / 语音时下发的 ring 带 ICE 服务器。
 * - 所有读写都在 withTenant 里（RLS），后台调用再按数据范围限定项目。
 */
import {
  ASSIST_DEDUP_SECONDS,
  ASSIST_ESCALATE_SECONDS,
  type AssistHandling,
  type AssistRaisePayload,
  type AssistReason,
  type AssistRequest,
  type AssistSettings,
  type AssistSignalKind,
  type AssistSignalPayload,
  type AssistStats,
  type AssistStatus,
  type AssistTier,
  assistReasonLabels,
  canTransition,
  type DataScope,
  type Permission,
} from '@zhijing/contract'
import { buildCursorPage, decodeCursor, isUuidV7, uuidv7 } from '@zhijing/core'
import {
  type AssistRequestRow,
  and,
  appendToOutbox,
  assistEscalations,
  assistRequests,
  assistSettings,
  type Database,
  desc,
  deviceSlots,
  devices,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  memberships,
  ne,
  or,
  projects,
  type SQL,
  spaces,
  sql,
  type Transaction,
  users,
  withTenant,
} from '@zhijing/db'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import type { ProjectScope } from '../../context.js'
import { buildEvent } from '../../events.js'
import type { DeviceBus } from '../device/bus.js'
import type { NotifyDirectory } from '../notification/notifier.js'
import { projectScopeCondition } from '../project/repository.pg.js'
import { type AssistChannel, type AssistChannelResult, sendAll } from './channels.js'
import { type IceConfig, iceServersFor } from './ice.js'

export const HANDLE: Permission = 'assist.request.handle'

/** 后台调用者（与内容模块同形） */
export interface AssistActor {
  tenantId: string
  userId: string
  scope: ProjectScope | undefined
  ip?: string | undefined
  userAgent?: string | undefined
  traceId?: string | undefined
}

export interface AssistFilter {
  projectId?: string | undefined
  deviceId?: string | undefined
  status?: AssistStatus | undefined
  from?: string | undefined
  to?: string | undefined
}

export interface AssistLogger {
  info(obj: object, msg?: string): void
  warn(obj: object, msg?: string): void
}

export interface AssistDeps {
  db: Database
  bus: DeviceBus
  directory: NotifyDirectory
  channels: readonly AssistChannel[]
  /** 建单后排一个 60 秒后的升级检查（server.ts 接 pg-boss；单测不接，直接调 escalate） */
  scheduleEscalation?: ((job: { tenantId: string; requestId: string }) => Promise<void>) | undefined
  now?: () => Date
  log?: AssistLogger
  /** 通话 ICE 服务器（TURN 共享密钥只在内存里）；不传时 ring 与 ice-servers 返回空数组 */
  ice?: IceConfig | undefined
  /** 终端信令 → 实时频道（server.ts 接 Redis publish）；不传时终端信令只记日志 */
  publishSignal?: ((message: AssistSignalMessage) => Promise<void>) | undefined
}

/** 发到实时频道的终端信令：只推给 userId（接单人） */
export interface AssistSignalMessage {
  kind: 'signal'
  tenantId: string
  userId: string
  deviceId: string
  signal: AssistSignalPayload
}

/** 后台发的一条信令（ring 只由接单时的 api 发） */
export interface AssistSignalInput {
  callId: string
  kind: Exclude<AssistSignalKind, 'ring'>
  media: 'video' | 'voice'
  data: Record<string, unknown> | null
}

interface StoredReply {
  id: string
  text: string
  at: string
  by: string | null
  byUserId: string
  delivered: boolean
}

type Joined = {
  r: AssistRequestRow
  projectName: string
  spaceName: { zh: string } | null
  handlerName: string | null
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)
const quiet: AssistLogger = { info() {}, warn() {} }

/** 响应时长：接单（或直接标误报的关闭时间）− 后台收到，秒 */
export function responseSecondsOf(
  r: Pick<AssistRequestRow, 'acceptedAt' | 'closedAt' | 'status' | 'receivedAt'>,
): number | null {
  const end = r.acceptedAt ?? (r.status === 'false_alarm' ? r.closedAt : null)
  if (!end) return null
  return Math.max(0, Math.round((end.getTime() - r.receivedAt.getTime()) / 1000))
}

function toRequest(j: Joined): AssistRequest {
  const r = j.r
  const replies = (r.replies as StoredReply[]).map(({ byUserId: _u, ...rest }) => rest)
  return {
    id: r.id,
    projectId: r.projectId,
    projectName: j.projectName,
    deviceId: r.deviceId,
    deviceName: r.deviceName,
    slotId: r.slotId,
    slotName: r.slotName,
    spaceId: r.spaceId,
    spaceName: j.spaceName?.zh ?? null,
    position: r.x !== null && r.y !== null ? { pixel: { x: r.x, y: r.y }, floor: r.floor } : null,
    reason: r.reason as AssistReason,
    tier: r.tier as AssistTier,
    status: r.status as AssistStatus,
    raisedAt: r.raisedAt.toISOString(),
    receivedAt: r.receivedAt.toISOString(),
    queued: r.queued,
    presses: r.presses,
    lang: r.lang,
    handling: (r.handling ?? null) as AssistHandling | null,
    handledBy: r.handledBy ? { userId: r.handledBy, name: j.handlerName } : null,
    acceptedAt: iso(r.acceptedAt),
    closedAt: iso(r.closedAt),
    responseSeconds: responseSecondsOf(r),
    escalationLevel: r.escalationLevel,
    escalatedAt: iso(r.escalatedAt),
    note: r.note,
    replies,
    version: r.version,
    updatedAt: r.updatedAt.toISOString(),
  }
}

/** 成员的数据范围是否覆盖这个项目 */
export function scopeCovers(
  scope: DataScope,
  userId: string,
  project: { id: string; region: string | null; createdBy: string | null },
): boolean {
  if (scope.kind === 'all') return true
  if (scope.kind === 'projects') return scope.projectIds.includes(project.id)
  if (scope.kind === 'regions')
    return project.region !== null && scope.regions.includes(project.region)
  return project.createdBy === userId
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null
  const idx = (sorted.length - 1) * p
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  const a = sorted[lo] as number
  const b = sorted[hi] as number
  return Math.round((a + (b - a) * (idx - lo)) * 10) / 10
}

export class AssistService {
  readonly #db: Database
  readonly #bus: DeviceBus
  readonly #dir: NotifyDirectory
  readonly #channels: readonly AssistChannel[]
  readonly #now: () => Date
  readonly #log: AssistLogger
  readonly #ice: IceConfig | undefined
  readonly #publishSignal: AssistDeps['publishSignal']
  scheduleEscalation: AssistDeps['scheduleEscalation']

  constructor(deps: AssistDeps) {
    this.#db = deps.db
    this.#bus = deps.bus
    this.#dir = deps.directory
    this.#channels = deps.channels
    this.#now = deps.now ?? (() => new Date())
    this.#log = deps.log ?? quiet
    this.#ice = deps.ice
    this.#publishSignal = deps.publishSignal
    this.scheduleEscalation = deps.scheduleEscalation
  }

  // ───────────────────────── 查询 ─────────────────────────

  #select(tx: Transaction) {
    return tx
      .select({
        r: assistRequests,
        projectName: projects.name,
        spaceName: spaces.name,
        handlerName: users.displayName,
      })
      .from(assistRequests)
      .innerJoin(projects, eq(projects.id, assistRequests.projectId))
      .leftJoin(spaces, eq(spaces.id, assistRequests.spaceId))
      .leftJoin(users, eq(users.id, assistRequests.handledBy))
  }

  #where(tenantId: string, scope: ProjectScope | undefined, filter: AssistFilter = {}): SQL[] {
    const out: SQL[] = [eq(assistRequests.tenantId, tenantId), isNull(projects.deletedAt)]
    const scoped = projectScopeCondition(scope)
    if (scoped) out.push(scoped)
    if (filter.projectId) out.push(eq(assistRequests.projectId, filter.projectId))
    if (filter.deviceId) out.push(eq(assistRequests.deviceId, filter.deviceId))
    if (filter.status) out.push(eq(assistRequests.status, filter.status))
    if (filter.from) out.push(gte(assistRequests.receivedAt, new Date(filter.from)))
    if (filter.to) out.push(lt(assistRequests.receivedAt, new Date(filter.to)))
    return out
  }

  async #load(tx: Transaction, tenantId: string, id: string, scope?: ProjectScope) {
    const [row] = await this.#select(tx).where(
      and(...this.#where(tenantId, scope), eq(assistRequests.id, id)),
    )
    return row as Joined | undefined
  }

  async get(actor: AssistActor, id: string): Promise<AssistRequest> {
    const row = await withTenant(this.#db, actor.tenantId, (tx) =>
      this.#load(tx, actor.tenantId, id, actor.scope),
    )
    if (!row) throw contractError('ASSIST_REQUEST_NOT_FOUND', { requestId: id })
    return toRequest(row)
  }

  async list(
    actor: AssistActor,
    query: AssistFilter & { cursor?: string | undefined; limit: number },
  ) {
    let after: string | undefined
    if (query.cursor !== undefined) {
      const decoded = decodeCursor<{ id: string }>(query.cursor)
      if (!decoded.ok || !isUuidV7(decoded.value?.id)) throw contractError('INVALID_CURSOR')
      after = decoded.value.id
    }
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      this.#select(tx)
        .where(
          and(
            ...this.#where(actor.tenantId, actor.scope, query),
            ...(after ? [lt(assistRequests.id, after)] : []),
          ),
        )
        .orderBy(desc(assistRequests.id))
        .limit(query.limit + 1),
    )
    return buildCursorPage((rows as Joined[]).map(toRequest), query.limit, (last) => ({
      id: last.id,
    }))
  }

  /** 进行中的单（待接在前、越早越前），后台外壳弹窗用 */
  async active(actor: AssistActor): Promise<AssistRequest[]> {
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      this.#select(tx)
        .where(
          and(
            ...this.#where(actor.tenantId, actor.scope),
            inArray(assistRequests.status, ['pending', 'handling']),
          ),
        )
        .orderBy(
          sql`case when ${assistRequests.status} = 'pending' then 0 else 1 end`,
          assistRequests.receivedAt,
        )
        .limit(50),
    )
    return (rows as Joined[]).map(toRequest)
  }

  async stats(actor: AssistActor, filter: AssistFilter): Promise<AssistStats> {
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select({
          status: assistRequests.status,
          receivedAt: assistRequests.receivedAt,
          acceptedAt: assistRequests.acceptedAt,
          closedAt: assistRequests.closedAt,
          escalationLevel: assistRequests.escalationLevel,
        })
        .from(assistRequests)
        .innerJoin(projects, eq(projects.id, assistRequests.projectId))
        .where(and(...this.#where(actor.tenantId, actor.scope, filter))),
    )
    const byStatus: Record<AssistStatus, number> = {
      pending: 0,
      handling: 0,
      resolved: 0,
      false_alarm: 0,
    }
    const times: number[] = []
    let escalated = 0
    for (const r of rows) {
      byStatus[r.status as AssistStatus] += 1
      if (r.escalationLevel > 0) escalated += 1
      const s = responseSecondsOf(r)
      if (s !== null) times.push(s)
    }
    times.sort((a, b) => a - b)
    return {
      total: rows.length,
      byStatus,
      responded: times.length,
      avgResponseSeconds: times.length
        ? Math.round((times.reduce((a, b) => a + b, 0) / times.length) * 10) / 10
        : null,
      medianResponseSeconds: percentile(times, 0.5),
      p90ResponseSeconds: percentile(times, 0.9),
      escalated,
    }
  }

  // ───────────────────────── 终端求助（网关上行） ─────────────────────────

  /**
   * 处理一条 assist.raise。返回 null 表示设备不存在或已退役（丢弃）。
   * created：新建了单；merged：合并进 60 秒内的同一张单；都为 false 表示同一本地去重键的重放。
   */
  async raise(
    tenantId: string,
    deviceId: string,
    payload: AssistRaisePayload,
    receivedAt: Date = this.#now(),
  ): Promise<{ request: AssistRequest; created: boolean; merged: boolean } | null> {
    const raisedAt = new Date(payload.raisedAt)
    const result = await withTenant(this.#db, tenantId, async (tx) => {
      const [device] = await tx
        .select({
          d: devices,
          slotName: deviceSlots.name,
          slotX: deviceSlots.x,
          slotY: deviceSlots.y,
        })
        .from(devices)
        .leftJoin(deviceSlots, eq(deviceSlots.id, devices.slotId))
        .where(and(eq(devices.id, deviceId), isNull(devices.deletedAt)))
      if (!device || device.d.lifecycle !== 'active') return null
      // 1. 同一本地去重键：重放，原样回执
      const [same] = await tx
        .select({ id: assistRequests.id })
        .from(assistRequests)
        .where(
          and(
            eq(assistRequests.deviceId, deviceId),
            or(
              eq(assistRequests.localId, payload.localId),
              sql`${payload.localId} = any(${assistRequests.mergedLocalIds})`,
            ),
          ),
        )
      if (same) return { id: same.id, created: false, merged: false }
      // 2. 60 秒内同设备还没关闭的单：合并
      const windowStart = new Date(raisedAt.getTime() - ASSIST_DEDUP_SECONDS * 1000)
      const [open] = await tx
        .select()
        .from(assistRequests)
        .where(
          and(
            eq(assistRequests.deviceId, deviceId),
            inArray(assistRequests.status, ['pending', 'handling']),
            gte(assistRequests.lastPressAt, windowStart),
          ),
        )
        .orderBy(desc(assistRequests.lastPressAt))
        .limit(1)
        .for('update')
      if (open) {
        const last = open.lastPressAt > raisedAt ? open.lastPressAt : raisedAt
        await tx
          .update(assistRequests)
          .set({
            presses: open.presses + 1,
            mergedLocalIds: [...open.mergedLocalIds, payload.localId],
            lastPressAt: last,
            version: open.version + 1,
          })
          .where(eq(assistRequests.id, open.id))
        await appendAudit(tx, {
          tenantId,
          actorUserId: null,
          action: 'assist.request.merged',
          targetType: 'assist_request',
          targetId: open.id,
          targetLabel: open.deviceName,
          after: { presses: open.presses + 1, localId: payload.localId },
        })
        await appendToOutbox(tx, [
          buildEvent('assist.request.updated', {
            tenantId,
            payload: {
              requestId: open.id,
              projectId: open.projectId,
              deviceId,
              status: open.status,
              version: open.version + 1,
              changed: ['presses'],
              actorUserId: null,
            },
          }),
        ])
        return { id: open.id, created: false, merged: true }
      }
      // 3. 新单：设备位位置优先，没有时用设备自己的位置
      const d = device.d
      const x = device.slotX ?? d.x
      const y = device.slotY ?? d.y
      const [created] = await tx
        .insert(assistRequests)
        .values({
          tenantId,
          projectId: d.projectId,
          deviceId,
          slotId: d.slotId,
          spaceId: d.spaceId,
          deviceName: d.name,
          slotName: device.slotName,
          x: x !== null && y !== null ? x : null,
          y: x !== null && y !== null ? y : null,
          floor: d.floor,
          reason: payload.reason,
          tier: payload.tier,
          localId: payload.localId,
          raisedAt,
          lastPressAt: raisedAt,
          receivedAt,
          queued: payload.queued,
          lang: payload.lang,
        })
        .returning()
      const row = created as AssistRequestRow
      await appendAudit(tx, {
        tenantId,
        actorUserId: null,
        action: 'assist.request.raised',
        targetType: 'assist_request',
        targetId: row.id,
        targetLabel: d.name,
        after: {
          reason: payload.reason,
          tier: payload.tier,
          raisedAt: payload.raisedAt,
          queued: payload.queued,
        },
      })
      await appendToOutbox(tx, [
        buildEvent('assist.request.raised', {
          tenantId,
          payload: {
            requestId: row.id,
            projectId: row.projectId,
            deviceId,
            reason: payload.reason,
            tier: payload.tier,
            raisedAt: payload.raisedAt,
            queued: payload.queued,
          },
        }),
      ])
      return { id: row.id, created: true, merged: false }
    })
    if (!result) {
      this.#log.warn({ tenantId, deviceId }, '求助来自不存在或已退役的设备，已丢弃')
      return null
    }
    const request = await this.#internal(tenantId, result.id)
    await this.#ack(request, payload.localId, result.merged)
    if (result.created) {
      await this.#notify(tenantId, request, 0)
      await this.scheduleEscalation?.({ tenantId, requestId: request.id })
    }
    return { request, ...result }
  }

  async #internal(tenantId: string, id: string): Promise<AssistRequest> {
    const row = await withTenant(this.#db, tenantId, (tx) => this.#load(tx, tenantId, id))
    if (!row) throw contractError('ASSIST_REQUEST_NOT_FOUND', { requestId: id })
    return toRequest(row)
  }

  /** 终端重连：把它还没关闭的单的当前状态再推一次（离线期间的接单、回复不丢） */
  async resync(tenantId: string, deviceId: string): Promise<number> {
    const rows = await withTenant(this.#db, tenantId, (tx) =>
      this.#select(tx).where(
        and(
          eq(assistRequests.tenantId, tenantId),
          eq(assistRequests.deviceId, deviceId),
          inArray(assistRequests.status, ['pending', 'handling']),
        ),
      ),
    )
    for (const j of rows as Joined[]) {
      const req = toRequest(j)
      await this.#ack(req, j.r.localId, false)
      for (const reply of j.r.replies as StoredReply[])
        await this.#sendReply(req, j.r.localId, reply)
    }
    return rows.length
  }

  // ───────────────────────── 下行（经网关推给终端） ─────────────────────────

  #envelope(type: string, payload: Record<string, unknown>) {
    return { v: 1, id: uuidv7(), type, ts: this.#now().toISOString(), payload }
  }

  async #push(deviceId: string, type: string, payload: Record<string, unknown>) {
    try {
      return await this.#bus.send(deviceId, {
        op: 'command',
        deviceId,
        envelope: this.#envelope(type, payload),
      })
    } catch (error) {
      this.#log.warn({ err: error, deviceId, type }, '求助下行推送失败')
      return false
    }
  }

  async #ack(req: AssistRequest, localId: string, merged: boolean) {
    return this.#push(req.deviceId, 'assist.ack', {
      localId,
      requestId: req.id,
      status: req.status,
      handling: req.handling,
      merged,
      at: this.#now().toISOString(),
    })
  }

  async #sendReply(req: AssistRequest, localId: string, reply: StoredReply) {
    return this.#push(req.deviceId, 'assist.reply', {
      requestId: req.id,
      localId,
      replyId: reply.id,
      text: reply.text,
      at: reply.at,
    })
  }

  // ───────────────────────── 通知与升级 ─────────────────────────

  /** 本项目全部有处理权限、数据范围覆盖这个项目的有效成员 */
  async handlers(tenantId: string, projectId: string): Promise<string[]> {
    const withPermission = await this.#dir.usersWithPermission(tenantId, HANDLE)
    if (withPermission.length === 0) return []
    return withTenant(this.#db, tenantId, async (tx) => {
      const [project] = await tx
        .select({ id: projects.id, region: projects.region, createdBy: projects.createdBy })
        .from(projects)
        .where(eq(projects.id, projectId))
      if (!project) return []
      const rows = await tx
        .select({ userId: memberships.userId, scope: memberships.dataScope })
        .from(memberships)
        .where(
          and(
            eq(memberships.tenantId, tenantId),
            inArray(memberships.userId, withPermission),
            ne(memberships.status, 'disabled'),
          ),
        )
      return rows
        .filter((r) => scopeCovers(r.scope as DataScope, r.userId, project))
        .map((r) => r.userId)
    })
  }

  async #settingsRow(tenantId: string, projectId: string) {
    return withTenant(this.#db, tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(assistSettings)
        .where(eq(assistSettings.projectId, projectId))
      return row
    })
  }

  async #notify(
    tenantId: string,
    req: AssistRequest,
    level: number,
  ): Promise<AssistChannelResult[]> {
    const [settings, all] = await Promise.all([
      this.#settingsRow(tenantId, req.projectId),
      this.handlers(tenantId, req.projectId),
    ])
    const allowed = new Set(all)
    const configured =
      level === 0 ? (settings?.primaryUserIds ?? []) : (settings?.escalationUserIds ?? [])
    const chosen = configured.filter((u) => allowed.has(u))
    // 首批：配了用配置的（还在项目里、有权限的），没配通知全部处理人；升级：升级接收人 + 全部处理人
    const userIds = level === 0 ? (chosen.length ? chosen : all) : [...new Set([...chosen, ...all])]
    const where = [req.spaceName, req.slotName ?? req.deviceName].filter(Boolean).join(' · ')
    const notice = {
      tenantId,
      projectId: req.projectId,
      requestId: req.id,
      level,
      noticeId: uuidv7(),
      title:
        level === 0
          ? `现场求助：${assistReasonLabels[req.reason]}`
          : `求助已等待超过 ${ASSIST_ESCALATE_SECONDS} 秒无人接`,
      body: `${req.projectName} · ${where}`,
      link: `/assist?p=${req.projectId}&request=${req.id}`,
      userIds,
    }
    const results = await sendAll(this.#channels, settings?.channels ?? ['inapp'], notice, (c, e) =>
      this.#log.warn({ err: e, channel: c, requestId: req.id }, '求助通知通道出错'),
    )
    await withTenant(this.#db, tenantId, (tx) =>
      tx
        .insert(assistEscalations)
        .values({
          tenantId,
          projectId: req.projectId,
          requestId: req.id,
          level,
          cause: level === 0 ? 'initial' : 'timeout',
          notifiedUserIds: userIds,
          channels: results,
        })
        .onConflictDoNothing(),
    )
    return results
  }

  /**
   * 升级检查（建单 60 秒后由队列触发，设备维护每分钟也兜底扫一次）：仍待接且没升级过 → 升级并通知更多人。
   * 返回 true 表示这次升级了。并发安全：锁行后检查 escalation_level。
   */
  async escalate(tenantId: string, requestId: string): Promise<boolean> {
    const now = this.#now()
    const due = await withTenant(this.#db, tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(assistRequests)
        .where(eq(assistRequests.id, requestId))
        .for('update')
      if (!row || row.status !== 'pending' || row.escalationLevel > 0) return false
      if (now.getTime() - row.receivedAt.getTime() < ASSIST_ESCALATE_SECONDS * 1000) return false
      await tx
        .update(assistRequests)
        .set({ escalationLevel: 1, escalatedAt: now, version: row.version + 1 })
        .where(eq(assistRequests.id, requestId))
      await appendAudit(tx, {
        tenantId,
        actorUserId: null,
        action: 'assist.request.escalated',
        targetType: 'assist_request',
        targetId: requestId,
        targetLabel: row.deviceName,
        after: {
          level: 1,
          waitedSeconds: Math.round((now.getTime() - row.receivedAt.getTime()) / 1000),
        },
      })
      return true
    })
    if (!due) return false
    const req = await this.#internal(tenantId, requestId)
    const results = await this.#notify(tenantId, req, 1)
    await withTenant(this.#db, tenantId, (tx) =>
      appendToOutbox(tx, [
        buildEvent('assist.request.escalated', {
          tenantId,
          payload: {
            requestId,
            projectId: req.projectId,
            deviceId: req.deviceId,
            level: 1,
            notified: results.reduce((a, r) => a + r.delivered, 0),
          },
        }),
      ]),
    )
    return true
  }

  /** 兜底：扫出该升级还没升级的单（队列丢任务、api 重启时） */
  async escalateOverdue(tenantId: string): Promise<number> {
    const cutoff = new Date(this.#now().getTime() - ASSIST_ESCALATE_SECONDS * 1000)
    const rows = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ id: assistRequests.id })
        .from(assistRequests)
        .where(
          and(
            eq(assistRequests.status, 'pending'),
            eq(assistRequests.escalationLevel, 0),
            lt(assistRequests.receivedAt, cutoff),
          ),
        ),
    )
    let n = 0
    for (const r of rows) if (await this.escalate(tenantId, r.id)) n += 1
    return n
  }

  // ───────────────────────── 后台处理 ─────────────────────────

  async #mutate(
    actor: AssistActor,
    id: string,
    to: AssistStatus | 'reply',
    apply: (row: AssistRequestRow, tx: Transaction) => Promise<Partial<AssistRequestRow>>,
    audit: {
      action:
        | 'assist.request.accepted'
        | 'assist.request.replied'
        | 'assist.request.resolved'
        | 'assist.request.false_alarm'
      after: Record<string, unknown>
    },
    changed: string[],
  ) {
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const found = await this.#load(tx, actor.tenantId, id, actor.scope)
      if (!found) throw contractError('ASSIST_REQUEST_NOT_FOUND', { requestId: id })
      const [row] = await tx
        .select()
        .from(assistRequests)
        .where(eq(assistRequests.id, id))
        .for('update')
      const current = row as AssistRequestRow
      const status = current.status as AssistStatus
      const ok =
        to === 'reply' ? status === 'pending' || status === 'handling' : canTransition(status, to)
      if (!ok) throw contractError('ASSIST_TRANSITION_INVALID', { from: status, to })
      const patch = await apply(current, tx)
      await tx
        .update(assistRequests)
        .set({ ...patch, version: current.version + 1 })
        .where(eq(assistRequests.id, id))
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: audit.action,
        targetType: 'assist_request',
        targetId: id,
        targetLabel: current.deviceName,
        before: { status },
        after: { status: patch.status ?? status, ...audit.after },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      await appendToOutbox(tx, [
        buildEvent('assist.request.updated', {
          tenantId: actor.tenantId,
          traceId: actor.traceId,
          payload: {
            requestId: id,
            projectId: current.projectId,
            deviceId: current.deviceId,
            status: patch.status ?? status,
            version: current.version + 1,
            changed,
            actorUserId: actor.userId,
          },
        }),
      ])
    })
    return this.get(actor, id)
  }

  async #localIdOf(tenantId: string, id: string) {
    return withTenant(this.#db, tenantId, async (tx) => {
      const [row] = await tx
        .select({ localId: assistRequests.localId })
        .from(assistRequests)
        .where(eq(assistRequests.id, id))
      return row?.localId ?? null
    })
  }

  async accept(actor: AssistActor, id: string, handling: AssistHandling): Promise<AssistRequest> {
    const now = this.#now()
    const req = await this.#mutate(
      actor,
      id,
      'handling',
      async () => ({ status: 'handling', handling, handledBy: actor.userId, acceptedAt: now }),
      { action: 'assist.request.accepted', after: { handling } },
      ['status', 'handling'],
    )
    const localId = await this.#localIdOf(actor.tenantId, id)
    if (localId) await this.#ack(req, localId, false)
    // 接听视频 / 语音：给终端响铃，带它用的 ICE 服务器（TURN 凭据主体 = 设备 ID）；后台随后经 signal 发 offer
    if (handling === 'video' || handling === 'voice')
      await this.#push(req.deviceId, 'assist.signal', {
        requestId: id,
        callId: uuidv7(),
        kind: 'ring',
        media: handling,
        data: iceServersFor(this.#ice, req.deviceId, this.#now()),
      })
    return req
  }

  async reply(actor: AssistActor, id: string, text: string): Promise<AssistRequest> {
    const now = this.#now()
    const name = await this.#dir.displayName(actor.tenantId, actor.userId)
    const reply: StoredReply = {
      id: uuidv7(),
      text,
      at: now.toISOString(),
      by: name,
      byUserId: actor.userId,
      delivered: false,
    }
    const req = await this.#mutate(
      actor,
      id,
      'reply',
      async (row) => ({
        // 待接时回文字也算接单
        ...(row.status === 'pending'
          ? { status: 'handling', handling: 'text', handledBy: actor.userId, acceptedAt: now }
          : {}),
        replies: [...(row.replies as StoredReply[]), reply],
      }),
      { action: 'assist.request.replied', after: { replyId: reply.id, length: text.length } },
      ['replies'],
    )
    const localId = await this.#localIdOf(actor.tenantId, id)
    if (!localId) return req
    if (req.status === 'handling' && req.handling === 'text' && req.replies.length === 1)
      await this.#ack(req, localId, false)
    const delivered = await this.#sendReply(req, localId, reply)
    if (!delivered) return req
    // 只改送达标记，不算版本变化（不打扰正在看这张单的其他人）
    await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .update(assistRequests)
        .set({
          replies: sql`(select jsonb_agg(case when e->>'id' = ${reply.id} then jsonb_set(e, '{delivered}', 'true') else e end) from jsonb_array_elements(${assistRequests.replies}) e)`,
        })
        .where(eq(assistRequests.id, id)),
    )
    return this.get(actor, id)
  }

  async resolve(actor: AssistActor, id: string, note?: string): Promise<AssistRequest> {
    return this.#close(actor, id, 'resolved', note)
  }

  async markFalseAlarm(actor: AssistActor, id: string, note?: string): Promise<AssistRequest> {
    return this.#close(actor, id, 'false_alarm', note)
  }

  async #close(actor: AssistActor, id: string, to: 'resolved' | 'false_alarm', note?: string) {
    const now = this.#now()
    const req = await this.#mutate(
      actor,
      id,
      to,
      async (row) => ({
        status: to,
        closedAt: now,
        note: note?.trim() || null,
        // 待接直接标误报：记下是谁标的（handledBy），方便追溯
        ...(row.handledBy ? {} : { handledBy: actor.userId }),
      }),
      {
        action: to === 'resolved' ? 'assist.request.resolved' : 'assist.request.false_alarm',
        after: note?.trim() ? { note: note.trim() } : {},
      },
      ['status'],
    )
    const localId = await this.#localIdOf(actor.tenantId, id)
    if (localId) await this.#ack(req, localId, false)
    return req
  }

  // ───────────────────────── 通话信令 ─────────────────────────

  /** 后台用的 ICE 服务器（TURN 凭据主体 = 用户 ID） */
  iceServers(actor: AssistActor) {
    return iceServersFor(this.#ice, actor.userId, this.#now())
  }

  /** 能不能在这张单上通话：处理中、方式为接听视频或语音、接单人是这个人 */
  static canCall(
    r: Pick<AssistRequestRow, 'status' | 'handling' | 'handledBy'>,
    userId: string,
  ): boolean {
    return (
      r.status === 'handling' &&
      (r.handling === 'video' || r.handling === 'voice') &&
      r.handledBy === userId
    )
  }

  /** 后台接单人 → 终端（经网关）。不在范围或别的租户 → ASSIST_REQUEST_NOT_FOUND；不是能通话的接单人 → ASSIST_CALL_FORBIDDEN */
  async signal(
    actor: AssistActor,
    id: string,
    input: AssistSignalInput,
  ): Promise<{ delivered: boolean }> {
    const row = await withTenant(this.#db, actor.tenantId, (tx) =>
      this.#load(tx, actor.tenantId, id, actor.scope),
    )
    if (!row) throw contractError('ASSIST_REQUEST_NOT_FOUND', { requestId: id })
    if ((input.kind as AssistSignalKind) === 'ring' || !AssistService.canCall(row.r, actor.userId))
      throw contractError('ASSIST_CALL_FORBIDDEN', { requestId: id })
    const delivered = await this.#push(row.r.deviceId, 'assist.signal', {
      requestId: id,
      callId: input.callId,
      kind: input.kind,
      media: input.media,
      data: input.data,
    })
    return { delivered }
  }

  /**
   * 终端 → 接单人（网关上行 kind = signal）。校验：设备在本租户且在用、单属于这台设备、单子能通话、不是 ring。
   * 通过后发到实时频道，只推给接单人。返回是否转发。
   */
  async deviceSignal(
    tenantId: string,
    deviceId: string,
    payload: AssistSignalPayload,
  ): Promise<boolean> {
    if (payload.kind === 'ring') {
      this.#log.warn({ tenantId, deviceId }, '终端不能发 ring 信令，已丢弃')
      return false
    }
    const row = await withTenant(this.#db, tenantId, async (tx) => {
      const [found] = await tx
        .select({
          deviceId: assistRequests.deviceId,
          status: assistRequests.status,
          handling: assistRequests.handling,
          handledBy: assistRequests.handledBy,
          lifecycle: devices.lifecycle,
        })
        .from(assistRequests)
        .innerJoin(devices, eq(devices.id, assistRequests.deviceId))
        .where(
          and(
            eq(assistRequests.tenantId, tenantId),
            eq(assistRequests.id, payload.requestId),
            isNull(devices.deletedAt),
          ),
        )
      return found
    })
    if (
      !row ||
      row.deviceId !== deviceId ||
      row.lifecycle !== 'active' ||
      !row.handledBy ||
      !AssistService.canCall(row, row.handledBy)
    ) {
      this.#log.warn(
        { tenantId, deviceId, requestId: payload.requestId, kind: payload.kind },
        '终端信令不属于一张正在通话的单，已丢弃',
      )
      return false
    }
    if (!this.#publishSignal) {
      this.#log.warn({ tenantId, deviceId }, '没有登记信令发布，终端信令只记日志')
      return false
    }
    await this.#publishSignal({
      kind: 'signal',
      tenantId,
      userId: row.handledBy,
      deviceId,
      signal: payload,
    })
    return true
  }

  // ───────────────────────── 项目设置 ─────────────────────────

  async #project(actor: AssistActor, projectId: string) {
    const [row] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.id, projectId),
            isNull(projects.deletedAt),
            ...(projectScopeCondition(actor.scope)
              ? [projectScopeCondition(actor.scope) as SQL]
              : []),
          ),
        ),
    )
    if (!row) throw contractError('PROJECT_NOT_FOUND', { projectId })
  }

  async settings(actor: AssistActor, projectId: string): Promise<AssistSettings> {
    await this.#project(actor, projectId)
    const [row, handlerIds] = await Promise.all([
      this.#settingsRow(actor.tenantId, projectId),
      this.handlers(actor.tenantId, projectId),
    ])
    const people = handlerIds.length
      ? await withTenant(this.#db, actor.tenantId, (tx) =>
          tx
            .select({
              userId: users.id,
              name: users.displayName,
              email: users.email,
              phone: users.phone,
            })
            .from(users)
            .where(inArray(users.id, handlerIds)),
        )
      : []
    return {
      projectId,
      rescuePhone: row?.rescuePhone ?? null,
      primaryUserIds: row?.primaryUserIds ?? [],
      escalationUserIds: row?.escalationUserIds ?? [],
      channels: row?.channels ?? ['inapp'],
      candidates: people
        .map((p) => ({ userId: p.userId, name: p.name, identifier: p.phone ?? p.email ?? null }))
        .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'zh-Hans')),
      version: row?.version ?? 0,
      updatedAt: iso(row?.updatedAt ?? null),
    }
  }

  async saveSettings(
    actor: AssistActor,
    input: {
      projectId: string
      rescuePhone: string | null
      primaryUserIds: string[]
      escalationUserIds: string[]
      expectedVersion?: number | undefined
    },
  ): Promise<AssistSettings> {
    await this.#project(actor, input.projectId)
    const allowed = new Set(await this.handlers(actor.tenantId, input.projectId))
    const invalid = [...input.primaryUserIds, ...input.escalationUserIds].filter(
      (u) => !allowed.has(u),
    )
    if (invalid.length)
      throw contractError('ASSIST_RECIPIENT_INVALID', { userIds: [...new Set(invalid)] })
    const primary = [...new Set(input.primaryUserIds)]
    const escalation = [...new Set(input.escalationUserIds)]
    const phone = input.rescuePhone?.trim() || null
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(assistSettings)
        .where(eq(assistSettings.projectId, input.projectId))
        .for('update')
      if (row && input.expectedVersion !== undefined && input.expectedVersion !== row.version)
        throw contractError('VERSION_CONFLICT', {
          currentVersion: row.version,
          updatedAt: row.updatedAt.toISOString(),
          updatedBy: row.updatedBy,
        })
      if (row)
        await tx
          .update(assistSettings)
          .set({
            rescuePhone: phone,
            primaryUserIds: primary,
            escalationUserIds: escalation,
            version: row.version + 1,
            updatedBy: actor.userId,
          })
          .where(eq(assistSettings.id, row.id))
      else
        await tx.insert(assistSettings).values({
          tenantId: actor.tenantId,
          projectId: input.projectId,
          rescuePhone: phone,
          primaryUserIds: primary,
          escalationUserIds: escalation,
          updatedBy: actor.userId,
        })
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'assist.settings.saved',
        targetType: 'project',
        targetId: input.projectId,
        before: row
          ? {
              rescuePhone: row.rescuePhone,
              primary: row.primaryUserIds.length,
              escalation: row.escalationUserIds.length,
            }
          : {},
        after: { rescuePhone: phone, primary: primary.length, escalation: escalation.length },
        ...(actor.ip ? { ip: actor.ip } : {}),
        userAgent: actor.userAgent,
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
    })
    return this.settings(actor, input.projectId)
  }
}
