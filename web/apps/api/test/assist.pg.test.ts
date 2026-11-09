import type { AddressInfo } from 'node:net'
import { type AssistRaisePayload, type DataScope, PERMISSIONS } from '@zhijing/contract'
import { createDatabase, createPool, type Database, sql, withTenant } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { createZhijingClient } from '@zhijing/sdk'
import type { FastifyInstance } from 'fastify'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app.js'
import { createPrincipal, projectScopeOf } from '../src/context.js'
import {
  type AssistChannel,
  InAppAssistChannel,
  UnconfiguredAssistChannel,
} from '../src/modules/assist/channels.js'
import {
  type AssistActor,
  AssistService,
  type AssistSignalMessage,
  scopeCovers,
} from '../src/modules/assist/service.pg.js'
import type { DeviceBus, NodeMessage } from '../src/modules/device/bus.js'
import { PgDeviceRepository } from '../src/modules/device/repository.pg.js'
import { UplinkProcessor } from '../src/modules/device/uplink.js'
import { PgNotifyDirectory } from '../src/modules/notification/notifier.js'
import { PgNotificationRepository } from '../src/modules/notification/repository.pg.js'
import { forSubscriber } from '../src/realtime/router.js'

const A = '019a5d00-0000-7000-8000-00000000a5a1'
const B = '019a5d00-0000-7000-8000-00000000a5b1'

/** 记下发给终端的每一条；online 控制「设备在不在线」 */
class FakeBus implements DeviceBus {
  sent: { deviceId: string; message: NodeMessage }[] = []
  online = true
  async routeOf() {
    return this.online ? 'node-1' : null
  }
  async send(deviceId: string, message: NodeMessage) {
    this.sent.push({ deviceId, message })
    return this.online
  }
  async markRevoked() {}
  types(deviceId: string) {
    return this.sent
      .filter((s) => s.deviceId === deviceId && s.message.op === 'command')
      .map(
        (s) =>
          (s.message as unknown as { envelope: { type: string; payload: Record<string, unknown> } })
            .envelope,
      )
  }
}

let seq = 0
const localId = () => `local-${Date.now().toString(36)}-${(seq++).toString().padStart(4, '0')}`

describe.skipIf(!hasTestDatabase())(
  '现场求助：建单、去重、状态机、超时升级、租户隔离（PostgreSQL）',
  () => {
    let database: TestDatabase
    let admin: pg.Client
    let pool: pg.Pool
    let db: Database
    let service: AssistService
    const bus = new FakeBus()
    let clock = new Date('2026-11-08T08:00:00.000Z')
    const ids: Record<string, string> = {}
    const notified: string[][] = []
    const published: AssistSignalMessage[] = []

    const actor = (userId: string, tenantId = A, scope?: DataScope): AssistActor => ({
      tenantId,
      userId,
      scope: projectScopeOf(
        createPrincipal({
          tenantId,
          userId,
          ...(scope ? { dataScope: scope } : {}),
        }),
      ),
    })

    const raise = (deviceId: string, over: Partial<AssistRaisePayload> = {}, tenantId = A) =>
      service.raise(
        tenantId,
        deviceId,
        {
          localId: localId(),
          reason: 'lost',
          tier: 'text',
          raisedAt: clock.toISOString(),
          queued: false,
          lang: 'zh-Hans',
          capabilities: null,
          ...over,
        },
        clock,
      )

    async function q<T = Record<string, unknown>>(text: string, params: unknown[] = []) {
      return (await admin.query(text, params)).rows as T[]
    }

    async function user(email: string, tenantId: string, roleKey: string, scope?: DataScope) {
      const [u] = await q<{ id: string }>(
        `insert into users (email, display_name) values ($1, $2) returning id`,
        [email, email.split('@')[0]],
      )
      await admin.query(
        `insert into memberships (tenant_id, user_id, role_key, data_scope) values ($1, $2, $3, $4)`,
        [
          tenantId,
          u?.id,
          roleKey,
          JSON.stringify(scope ?? { kind: 'all', projectIds: [], regions: [] }),
        ],
      )
      return u?.id as string
    }

    beforeAll(async () => {
      database = await createTestDatabase({ prefix: 'zhijing_assist' })
      admin = new pg.Client({ connectionString: database.adminUrl })
      await admin.connect()
      for (const [id, slug] of [
        [A, 'assist-a'],
        [B, 'assist-b'],
      ] as const)
        await admin.query(
          `insert into tenants (id, name, slug, kind, features) values ($1, $2, $3, 'customer', '{}')`,
          [id, `租户 ${slug}`, slug],
        )
      const project = async (tenantId: string, code: string) =>
        (
          await q<{ id: string }>(
            `insert into projects (tenant_id, name, code) values ($1, $2, $3) returning id`,
            [tenantId, `测试项目 ${code}`, code],
          )
        )[0]?.id as string
      ids.p1 = await project(A, 'P1')
      ids.p2 = await project(A, 'P2')
      ids.pb = await project(B, 'PB')
      const device = async (tenantId: string, projectId: string, name: string) =>
        (
          await q<{ id: string }>(
            `insert into devices (tenant_id, project_id, name, x, y, floor) values ($1, $2, $3, 120, 80, 0) returning id`,
            [tenantId, projectId, name],
          )
        )[0]?.id as string
      ids.d1 = await device(A, ids.p1, '测试设备 1')
      ids.d2 = await device(A, ids.p2, '测试设备 2')
      ids.db = await device(B, ids.pb, '测试设备 B')
      ids.admin = await user('admin@assist.test', A, 'tenant.admin')
      ids.maint = await user('maint@assist.test', A, 'field.maintainer', {
        kind: 'projects',
        projectIds: [ids.p1],
        regions: [],
      })
      ids.editor = await user('editor@assist.test', A, 'tenant.editor')
      ids.adminB = await user('admin@assist-b.test', B, 'tenant.admin')

      pool = createPool({ url: database.appUrl })
      db = createDatabase(pool)
      const record: AssistChannel = {
        key: 'inapp',
        send: async (n) => {
          notified.push([...n.userIds])
          return inapp.send(n)
        },
      }
      const inapp = new InAppAssistChannel(new PgNotificationRepository(db), async () => {})
      service = new AssistService({
        db,
        bus,
        directory: new PgNotifyDirectory(db),
        channels: [record, new UnconfiguredAssistChannel('sms')],
        now: () => clock,
        ice: {
          turnUrls: ['turn:turn.test:3478'],
          turnSecret: 'test-turn-secret',
          ttlSeconds: 600,
          stunUrls: ['stun:stun.test:3478'],
        },
        publishSignal: async (m) => {
          published.push(m)
        },
      })
    }, 60_000)

    afterAll(async () => {
      await pool?.end()
      await admin?.end()
      await database?.drop()
    })

    it('建单：快照设备位置，审计与事件同事务，回执给终端，首批通知本项目有处理权限的人', async () => {
      const r = await raise(ids.d1 as string, { reason: 'unwell', tier: 'video' })
      expect(r?.created).toBe(true)
      const req = r?.request
      expect(req).toMatchObject({
        status: 'pending',
        reason: 'unwell',
        tier: 'video',
        deviceName: '测试设备 1',
        position: { pixel: { x: 120, y: 80 }, floor: 0 },
        presses: 1,
        escalationLevel: 0,
        responseSeconds: null,
      })
      const acks = bus.types(ids.d1 as string)
      expect(acks.at(-1)).toMatchObject({
        type: 'assist.ack',
        payload: { status: 'pending', merged: false },
      })
      expect(
        await q(
          `select type from outbox where type = 'assist.request.raised' and payload->>'requestId' = $1`,
          [req?.id],
        ),
      ).toHaveLength(1)
      expect(
        await q(
          `select 1 from audit_events where action = 'assist.request.raised' and target_id = $1`,
          [req?.id],
        ),
      ).toHaveLength(1)
      // 管理员（全部范围）+ 维保（只管 P1）都收到；内容编辑没有处理权限，不收
      expect(new Set(notified.at(-1))).toEqual(new Set([ids.admin, ids.maint]))
      const [esc] = await q<{
        level: number
        cause: string
        channels: { channel: string; skipped: string | null }[]
      }>(`select level, cause, channels from assist_escalations where request_id = $1`, [req?.id])
      expect(esc).toMatchObject({ level: 0, cause: 'initial' })
      // 项目没配通道时只走站内；短信占位通道没启用就不出现
      expect(esc?.channels).toEqual([{ channel: 'inapp', delivered: 2, skipped: null }])
      expect(
        await q(`select user_id from notifications where link like $1`, [`%request=${req?.id}`]),
      ).toHaveLength(2)
      await service.markFalseAlarm(actor(ids.admin as string), req?.id as string)
    })

    it('去重：同一本地去重键只算一次；60 秒内换键重复按合并进同一张单', async () => {
      const key = localId()
      const first = await raise(ids.d2 as string, { localId: key })
      const replay = await raise(ids.d2 as string, { localId: key })
      expect(replay).toMatchObject({ created: false, merged: false })
      expect(replay?.request.id).toBe(first?.request.id)
      clock = new Date(clock.getTime() + 30_000)
      const again = await raise(ids.d2 as string)
      expect(again).toMatchObject({ created: false, merged: true })
      expect(again?.request.presses).toBe(2)
      // 合并的按压也有自己的回执（终端据此清本地排队）
      expect(bus.types(ids.d2 as string).at(-1)?.payload).toMatchObject({ merged: true })
      const rows = await q(`select id from assist_requests where device_id = $1`, [ids.d2])
      expect(rows).toHaveLength(1)
      clock = new Date(clock.getTime() + 61_000)
      const late = await raise(ids.d2 as string)
      expect(late?.created).toBe(true)
      await service.markFalseAlarm(actor(ids.admin as string), late?.request.id as string)
      await service.markFalseAlarm(actor(ids.admin as string), first?.request.id as string)
    })

    it('断网补发：保留原始时间，标记补发，响应时长从后台收到算', async () => {
      const raisedAt = new Date(clock.getTime() - 10 * 60_000).toISOString()
      const r = await raise(ids.d2 as string, { raisedAt, queued: true })
      expect(r?.request).toMatchObject({ raisedAt, queued: true, receivedAt: clock.toISOString() })
      clock = new Date(clock.getTime() + 20_000)
      const accepted = await service.accept(
        actor(ids.admin as string),
        r?.request.id as string,
        'onsite',
      )
      expect(accepted.responseSeconds).toBe(20)
      await service.resolve(actor(ids.admin as string), accepted.id, '测试文本：已到现场')
    })

    it('状态机：接单 → 解决；重复接单、解决后回复、待接直接解决都拒绝；接听视频发响铃信令占位', async () => {
      const r = await raise(ids.d1 as string, { tier: 'video' })
      const id = r?.request.id as string
      await expect(service.resolve(actor(ids.admin as string), id)).rejects.toMatchObject({
        code: 'ASSIST_TRANSITION_INVALID',
      })
      const accepted = await service.accept(
        actor(ids.maint as string, A, {
          kind: 'projects',
          projectIds: [ids.p1 as string],
          regions: [],
        }),
        id,
        'video',
      )
      expect(accepted).toMatchObject({
        status: 'handling',
        handling: 'video',
        handledBy: { userId: ids.maint },
      })
      const sent = bus.types(ids.d1 as string)
      expect(sent.at(-2)).toMatchObject({
        type: 'assist.ack',
        payload: { status: 'handling', handling: 'video' },
      })
      expect(sent.at(-1)).toMatchObject({
        type: 'assist.signal',
        payload: { kind: 'ring', media: 'video' },
      })
      await expect(service.accept(actor(ids.admin as string), id, 'voice')).rejects.toMatchObject({
        code: 'ASSIST_TRANSITION_INVALID',
      })
      const done = await service.resolve(actor(ids.admin as string), id, '测试文本：已处理')
      expect(done).toMatchObject({ status: 'resolved', note: '测试文本：已处理' })
      expect(done.closedAt).not.toBeNull()
      await expect(
        service.reply(actor(ids.admin as string), id, '测试文本：你好'),
      ).rejects.toMatchObject({
        code: 'ASSIST_TRANSITION_INVALID',
      })
      await expect(service.markFalseAlarm(actor(ids.admin as string), id)).rejects.toMatchObject({
        code: 'ASSIST_TRANSITION_INVALID',
      })
      const actions = await q<{ action: string }>(
        `select action from audit_events where target_id = $1 order by occurred_at, id`,
        [id],
      )
      expect(actions.map((a) => a.action)).toEqual([
        'assist.request.raised',
        'assist.request.accepted',
        'assist.request.resolved',
      ])
    })

    it('回文字：待接时回文字即接单；推 assist.reply；设备在线时记为已送达，离线不算', async () => {
      const r = await raise(ids.d1 as string)
      const id = r?.request.id as string
      const after = await service.reply(actor(ids.admin as string), id, '测试文本：请在原地稍候')
      expect(after).toMatchObject({ status: 'handling', handling: 'text' })
      expect(after.replies).toEqual([
        expect.objectContaining({ text: '测试文本：请在原地稍候', by: 'admin', delivered: true }),
      ])
      expect(bus.types(ids.d1 as string).at(-1)).toMatchObject({
        type: 'assist.reply',
        payload: { requestId: id, text: '测试文本：请在原地稍候' },
      })
      bus.online = false
      const second = await service.reply(actor(ids.admin as string), id, '测试文本：第二条')
      expect(second.replies.at(-1)?.delivered).toBe(false)
      bus.online = true
      // 重连：还没关闭的单的状态与回复再推一次
      bus.sent = []
      expect(await service.resync(A, ids.d1 as string)).toBe(1)
      expect(bus.types(ids.d1 as string).map((e) => e.type)).toEqual([
        'assist.ack',
        'assist.reply',
        'assist.reply',
      ])
      await service.markFalseAlarm(actor(ids.admin as string), id, '测试文本：误触')
    })

    it('超时升级：60 秒内不升级；超时仍待接 → 升级一次并通知更多人；已接单的不升级', async () => {
      await service.saveSettings(actor(ids.admin as string), {
        projectId: ids.p1 as string,
        rescuePhone: '0731-0000000',
        primaryUserIds: [ids.maint as string],
        escalationUserIds: [ids.admin as string],
      })
      const r = await raise(ids.d1 as string)
      const id = r?.request.id as string
      expect(notified.at(-1)).toEqual([ids.maint])
      clock = new Date(clock.getTime() + 30_000)
      expect(await service.escalate(A, id)).toBe(false)
      clock = new Date(clock.getTime() + 31_000)
      expect(await service.escalate(A, id)).toBe(true)
      expect(new Set(notified.at(-1))).toEqual(new Set([ids.admin, ids.maint]))
      expect(await service.escalate(A, id)).toBe(false)
      const req = await service.get(actor(ids.admin as string), id)
      expect(req).toMatchObject({ escalationLevel: 1 })
      expect(
        await q(`select level from assist_escalations where request_id = $1 order by level`, [id]),
      ).toEqual([{ level: 0 }, { level: 1 }])
      expect(
        await q(
          `select 1 from outbox where type = 'assist.request.escalated' and payload->>'requestId' = $1`,
          [id],
        ),
      ).toHaveLength(1)

      const handled = await raise(ids.d1 as string)
      clock = new Date(clock.getTime() + 2_000)
      await service.accept(actor(ids.admin as string), handled?.request.id as string, 'voice')
      clock = new Date(clock.getTime() + 120_000)
      expect(await service.escalateOverdue(A)).toBe(0)
      await service.markFalseAlarm(actor(ids.admin as string), id)
      await service.resolve(actor(ids.admin as string), handled?.request.id as string)
    })

    it('兜底扫描：队列任务丢了也会升级', async () => {
      const r = await raise(ids.d2 as string)
      clock = new Date(clock.getTime() + 65_000)
      expect(await service.escalateOverdue(A)).toBe(1)
      expect(await service.escalateOverdue(A)).toBe(0)
      await service.markFalseAlarm(actor(ids.admin as string), r?.request.id as string)
    })

    it('租户隔离与数据范围：别的单位看不到；只管 P1 的人看不到 P2；RLS 兜底', async () => {
      const b = await raise(ids.db as string, {}, B)
      const bId = b?.request.id as string
      await expect(service.get(actor(ids.admin as string), bId)).rejects.toMatchObject({
        code: 'ASSIST_REQUEST_NOT_FOUND',
      })
      await expect(service.accept(actor(ids.admin as string), bId, 'text')).rejects.toMatchObject({
        code: 'ASSIST_REQUEST_NOT_FOUND',
      })
      const listB = await service.list(actor(ids.adminB as string, B), { limit: 50 })
      expect(listB.items.map((i) => i.id)).toEqual([bId])
      // 设备不在本租户：求助被丢弃，不会建到别人那里
      expect(await raise(ids.db as string, {}, A)).toBeNull()
      const leaked = await withTenant(db, A, (tx) =>
        tx.execute(sql`select id from assist_requests where id = ${bId}`),
      )
      expect(leaked.rows).toHaveLength(0)

      const scope: DataScope = { kind: 'projects', projectIds: [ids.p1 as string], regions: [] }
      const p2 = await raise(ids.d2 as string)
      const mine = await service.list(actor(ids.maint as string, A, scope), { limit: 100 })
      expect(mine.items.every((i) => i.projectId === ids.p1)).toBe(true)
      await expect(
        service.get(actor(ids.maint as string, A, scope), p2?.request.id as string),
      ).rejects.toMatchObject({ code: 'ASSIST_REQUEST_NOT_FOUND' })
      const active = await service.active(actor(ids.admin as string))
      expect(active.map((i) => i.id)).toContain(p2?.request.id)
      await service.markFalseAlarm(actor(ids.admin as string), p2?.request.id as string)
      await service.markFalseAlarm(actor(ids.adminB as string, B), bId)
    })

    it('统计：按筛选算各状态与响应时长', async () => {
      const stats = await service.stats(actor(ids.admin as string), { projectId: ids.p1 as string })
      expect(stats.total).toBeGreaterThan(0)
      expect(stats.byStatus.pending + stats.byStatus.handling).toBe(0)
      expect(stats.responded).toBe(stats.total)
      expect(stats.escalated).toBe(1)
      expect(stats.medianResponseSeconds).not.toBeNull()
      const byDevice = await service.stats(actor(ids.admin as string), {
        deviceId: ids.d2 as string,
        status: 'resolved',
      })
      expect(byDevice.total).toBe(1)
      expect(byDevice.avgResponseSeconds).toBe(20)
    })

    it('项目设置：接收人必须有处理权限；救援电话随包；版本冲突', async () => {
      await expect(
        service.saveSettings(actor(ids.admin as string), {
          projectId: ids.p1 as string,
          rescuePhone: null,
          primaryUserIds: [ids.editor as string],
          escalationUserIds: [],
        }),
      ).rejects.toMatchObject({ code: 'ASSIST_RECIPIENT_INVALID' })
      // 只管 P1 的维保不能当 P2 的接收人
      await expect(
        service.saveSettings(actor(ids.admin as string), {
          projectId: ids.p2 as string,
          rescuePhone: null,
          primaryUserIds: [ids.maint as string],
          escalationUserIds: [],
        }),
      ).rejects.toMatchObject({ code: 'ASSIST_RECIPIENT_INVALID' })
      const s = await service.settings(actor(ids.admin as string), ids.p1 as string)
      expect(s).toMatchObject({ rescuePhone: '0731-0000000', version: 0, channels: ['inapp'] })
      expect(s.candidates.map((c) => c.userId).sort()).toEqual([ids.admin, ids.maint].sort())
      await expect(
        service.saveSettings(actor(ids.admin as string), {
          projectId: ids.p1 as string,
          rescuePhone: '0731-1111111',
          primaryUserIds: [],
          escalationUserIds: [],
          expectedVersion: 5,
        }),
      ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
    })

    it('设备能力：心跳写入的能力在设备上显示为求助档', async () => {
      await admin.query(`update devices set capabilities = $1 where id = $2`, [
        JSON.stringify({
          camera: 'uvc',
          cameraCount: 1,
          microphone: 'usb',
          speaker: true,
          board: { soc: 'rk3568', key: 'rk3568', name: 'RK3568', notes: [] },
          tier: 'video',
          detectedAt: '2026-11-08T08:00:00.000Z',
        }),
        ids.d1,
      ])
      const repo = new PgDeviceRepository(db)
      expect((await repo.get(A, ids.d1 as string))?.assistTier).toBe('video')
      expect((await repo.get(A, ids.d2 as string))?.assistTier).toBeNull()
    })

    it('通话信令（后台 → 终端）：只有接单人在视频 / 语音处理中能发；ring 带 ICE；callId 不落库', async () => {
      const scoped: DataScope = { kind: 'projects', projectIds: [ids.p1 as string], regions: [] }
      const maint = actor(ids.maint as string, A, scoped)
      const admin = actor(ids.admin as string)
      const r = await raise(ids.d1 as string, { tier: 'video' })
      const id = r?.request.id as string
      const callId = '019a5d00-0000-7000-8000-0000000000f1'
      const offer = {
        callId,
        kind: 'offer' as const,
        media: 'video' as const,
        data: { type: 'offer', sdp: 'v=0' },
      }
      // 待接：谁都不能通话
      await expect(service.signal(admin, id, offer)).rejects.toMatchObject({
        code: 'ASSIST_CALL_FORBIDDEN',
      })
      await service.accept(maint, id, 'video')
      const ring = bus.types(ids.d1 as string).at(-1)
      expect(ring).toMatchObject({
        type: 'assist.signal',
        payload: { kind: 'ring', media: 'video' },
      })
      const ringData = ring?.payload.data as {
        iceServers: { urls: string[]; username?: string }[]
        ttlSeconds: number
      }
      expect(ringData.ttlSeconds).toBe(600)
      expect(ringData.iceServers[0]).toEqual({ urls: ['stun:stun.test:3478'] })
      // 终端的 TURN 凭据主体是设备 ID
      expect(ringData.iceServers[1]?.username).toBe(
        `${Math.floor(clock.getTime() / 1000) + 600}:${ids.d1}`,
      )
      // 接单人能发；别人（哪怕是管理员）不能；后台不能发 ring
      expect(await service.signal(maint, id, offer)).toEqual({ delivered: true })
      expect(bus.types(ids.d1 as string).at(-1)).toMatchObject({
        type: 'assist.signal',
        payload: { requestId: id, callId, kind: 'offer', data: { sdp: 'v=0' } },
      })
      await expect(service.signal(admin, id, offer)).rejects.toMatchObject({
        code: 'ASSIST_CALL_FORBIDDEN',
      })
      await expect(
        service.signal(maint, id, { ...offer, kind: 'ring' as never }),
      ).rejects.toMatchObject({ code: 'ASSIST_CALL_FORBIDDEN' })
      // 设备离线：照样通过校验，只是没送达
      bus.online = false
      expect(await service.signal(maint, id, { ...offer, kind: 'hangup', data: null })).toEqual({
        delivered: false,
      })
      bus.online = true
      // callId、SDP 不落库
      expect(
        await q(
          `select 1 from assist_requests where id = $1 and (row_to_json(assist_requests))::text like $2`,
          [id, `%${callId}%`],
        ),
      ).toHaveLength(0)
      // 方式是「我去现场」的单不能通话
      const onsite = await raise(ids.d2 as string)
      await service.accept(admin, onsite?.request.id as string, 'onsite')
      await expect(
        service.signal(admin, onsite?.request.id as string, offer),
      ).rejects.toMatchObject({ code: 'ASSIST_CALL_FORBIDDEN' })
      // 范围外：只管 P1 的人看不到 P2 的单
      await expect(
        service.signal(maint, onsite?.request.id as string, offer),
      ).rejects.toMatchObject({ code: 'ASSIST_REQUEST_NOT_FOUND' })
      // 关闭后不能再发
      await service.resolve(admin, id)
      await expect(service.signal(maint, id, offer)).rejects.toMatchObject({
        code: 'ASSIST_CALL_FORBIDDEN',
      })
      await service.resolve(admin, onsite?.request.id as string)
    })

    it('通话信令（终端 → 后台）：校验设备、单与接单人后只发给接单人；别的设备、别的租户、关闭的单、ring 都丢弃', async () => {
      const admin = actor(ids.admin as string)
      const r = await raise(ids.d1 as string, { tier: 'voice' })
      const id = r?.request.id as string
      const answer = (requestId: string, kind: 'answer' | 'ring' = 'answer') => ({
        requestId,
        callId: '019a5d00-0000-7000-8000-0000000000f2',
        kind,
        media: 'voice' as const,
        data: { type: 'answer', sdp: 'v=0' },
      })
      // 还没接单：丢弃
      expect(await service.deviceSignal(A, ids.d1 as string, answer(id))).toBe(false)
      await service.accept(admin, id, 'voice')
      published.length = 0
      expect(await service.deviceSignal(A, ids.d1 as string, answer(id))).toBe(true)
      expect(published).toEqual([
        {
          kind: 'signal',
          tenantId: A,
          userId: ids.admin,
          deviceId: ids.d1,
          signal: answer(id),
        },
      ])
      // 别的设备冒用这张单、别的租户、终端发 ring：丢弃
      expect(await service.deviceSignal(A, ids.d2 as string, answer(id))).toBe(false)
      expect(await service.deviceSignal(B, ids.db as string, answer(id))).toBe(false)
      expect(await service.deviceSignal(A, ids.d1 as string, answer(id, 'ring'))).toBe(false)
      await service.resolve(admin, id)
      expect(await service.deviceSignal(A, ids.d1 as string, answer(id))).toBe(false)
      expect(published).toHaveLength(1)
    })

    it('接口：没有 assist.request.handle 的角色被拒；有权限的能列', async () => {
      const make = async (permissions: Set<(typeof PERMISSIONS)[number]>) => {
        const instance: FastifyInstance = await buildApp({
          logger: false,
          assist: service,
          resolvePrincipal: () =>
            createPrincipal({ tenantId: A, userId: ids.admin as string, permissions }),
        })
        await instance.listen({ host: '127.0.0.1', port: 0 })
        return {
          instance,
          client: createZhijingClient({
            baseUrl: `http://127.0.0.1:${(instance.server.address() as AddressInfo).port}`,
          }),
        }
      }
      const denied = await make(new Set(PERMISSIONS.filter((p) => !p.startsWith('assist.'))))
      await expect(denied.client.assist.active()).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      })
      await expect(denied.client.assist.iceServers()).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      })
      await denied.instance.close()
      const allowed = await make(new Set(PERMISSIONS))
      const page = await allowed.client.assist.list({ projectId: ids.p1 as string, limit: 5 })
      expect(page.items.length).toBeGreaterThan(0)
      // ICE：管理员的 TURN 凭据主体是自己的用户 ID
      const ice = await allowed.client.assist.iceServers()
      expect(ice.ttlSeconds).toBe(600)
      expect(ice.iceServers[1]?.username).toMatch(new RegExp(`^\\d+:${ids.admin}$`))
      // 不是接单人：403 ASSIST_CALL_FORBIDDEN；后台发 ring 在入参校验就被拒
      const r = await raise(ids.d1 as string)
      const id = r?.request.id as string
      const signal = {
        id,
        callId: '019a5d00-0000-7000-8000-0000000000f3',
        kind: 'offer' as const,
        media: 'video' as const,
        data: { type: 'offer', sdp: 'v=0' },
      }
      await expect(allowed.client.assist.signal(signal)).rejects.toMatchObject({
        code: 'ASSIST_CALL_FORBIDDEN',
        status: 403,
      })
      await expect(
        allowed.client.assist.signal({ ...signal, kind: 'ring' as never }),
      ).rejects.toMatchObject({ status: 400 })
      await expect(
        allowed.client.assist.signal({ ...signal, data: { sdp: 'x'.repeat(40_000) } }),
      ).rejects.toMatchObject({ status: 400 })
      await service.accept(actor(ids.admin as string), id, 'video')
      expect(await allowed.client.assist.signal(signal)).toEqual({ delivered: true })
      await service.resolve(actor(ids.admin as string), id)
      await allowed.instance.close()
    })
  },
)

describe('现场求助：实时推送过滤（无数据库）', () => {
  const event = (projectId: string) => ({
    kind: 'event' as const,
    event: {
      id: '019a5d00-0000-7000-8000-0000000000e9',
      tenantId: A,
      type: 'assist.request.raised',
      occurredAt: '2026-11-08T08:00:00.000Z',
      payload: { projectId, requestId: 'x', deviceId: 'y' },
    },
  })
  const P1 = '019a5d00-0000-7000-8000-0000000000c1'
  const P2 = '019a5d00-0000-7000-8000-0000000000c2'

  it('只管指定项目的人只收自己项目的告警；没有处理权限的不收', () => {
    const scoped = createPrincipal({
      tenantId: A,
      dataScope: { kind: 'projects', projectIds: [P1], regions: [] },
    })
    expect(forSubscriber(scoped, event(P1) as never)).toHaveLength(1)
    expect(forSubscriber(scoped, event(P2) as never)).toHaveLength(0)
    const all = createPrincipal({ tenantId: A })
    expect(forSubscriber(all, event(P2) as never)).toHaveLength(1)
    const none = createPrincipal({
      tenantId: A,
      permissions: new Set(PERMISSIONS.filter((p) => p !== 'assist.request.handle')),
    })
    expect(forSubscriber(none, event(P1) as never)).toHaveLength(0)
    const otherTenant = createPrincipal({ tenantId: B })
    expect(forSubscriber(otherTenant, event(P1) as never)).toHaveLength(0)
  })

  it('数据范围判定', () => {
    const project = { id: P1, region: '华中', createdBy: 'u1' }
    expect(scopeCovers({ kind: 'all', projectIds: [], regions: [] }, 'x', project)).toBe(true)
    expect(scopeCovers({ kind: 'projects', projectIds: [P2], regions: [] }, 'x', project)).toBe(
      false,
    )
    expect(scopeCovers({ kind: 'regions', projectIds: [], regions: ['华中'] }, 'x', project)).toBe(
      true,
    )
    expect(scopeCovers({ kind: 'own', projectIds: [], regions: [] }, 'u1', project)).toBe(true)
  })
})

describe('现场求助：上行条目（无数据库）', () => {
  it('assist 条目解析后交给求助处理；格式不对丢弃；没登记信令处理时 signal 只记日志', async () => {
    const calls: unknown[][] = []
    const logs: string[] = []
    const log = {
      info: (_: object, msg?: string) => logs.push(msg ?? ''),
      warn: (_: object, msg?: string) => logs.push(msg ?? ''),
      error: (_: object, msg?: string) => logs.push(msg ?? ''),
    }
    const proc = new UplinkProcessor({} as never, log, [], {
      assist: async (...args) => {
        calls.push(args)
      },
    })
    const base = {
      id: '019a5d00-0000-7000-8000-0000000000d1',
      deviceId: '019a5d00-0000-7000-8000-0000000000d2',
      tenantId: A,
      node: 'node-1',
      at: '2026-11-08T08:00:05.000Z',
    }
    const payload = {
      localId: 'local-uplink-0001',
      reason: 'directions',
      tier: 'voice',
      raisedAt: '2026-11-08T08:00:00.000Z',
      queued: false,
      lang: null,
      capabilities: null,
    }
    await proc.handle({ ...base, kind: 'assist', data: JSON.stringify(payload) })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.[2]).toMatchObject({ localId: 'local-uplink-0001', reason: 'directions' })
    expect((calls[0]?.[3] as Date | undefined)?.toISOString()).toBe(base.at)
    await proc.handle({
      ...base,
      kind: 'assist',
      data: JSON.stringify({ ...payload, reason: 'x' }),
    })
    expect(calls).toHaveLength(1)
    expect(logs).toContain('求助格式不对，已丢弃')
    await proc.handle({ ...base, kind: 'signal', data: JSON.stringify({ kind: 'ring' }) })
    expect(logs).toContain('通话信令格式不对，已丢弃')
    await proc.handle({
      ...base,
      kind: 'signal',
      data: JSON.stringify({
        requestId: '019a5d00-0000-7000-8000-0000000000d3',
        callId: '019a5d00-0000-7000-8000-0000000000d4',
        kind: 'answer',
        media: 'voice',
        data: { type: 'answer', sdp: 'v=0' },
      }),
    })
    expect(logs).toContain('没有登记信令处理，信令只记日志')
  })
})
