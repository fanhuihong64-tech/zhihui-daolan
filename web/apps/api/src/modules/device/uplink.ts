import {
  ASSIST_SIGNAL_MAX_BYTES,
  type AssistRaisePayload,
  type AssistSignalPayload,
  assistRaisePayloadSchema,
  assistSignalPayloadSchema,
  DEVICE_REDIS_KEYS,
  type DeviceUsageBatch,
  deviceCommandAckSchema,
  deviceEventPayloadSchema,
  deviceHeartbeatPayloadSchema,
  deviceOfflineSummarySchema,
  deviceRolloutNoticeShownSchema,
  deviceUsageBatchSchema,
  type UplinkKind,
} from '@zhijing/contract'
import { isUuidV7 } from '@zhijing/core'
import type { DeviceFleetService } from './fleet.pg.js'
import type { HealthHistory } from './health.js'

/** 网关写进 zj:dev:up 的一条（字段都是字符串；data 为 JSON） */
export interface UplinkEntry {
  id: string
  kind: UplinkKind
  deviceId: string
  tenantId: string
  node: string
  at: string
  data: string
}

export interface UplinkLogger {
  info(obj: object, msg?: string): void
  warn(obj: object, msg?: string): void
  error(obj: object, msg?: string): void
}

/** 互动事件订阅方（数据统计模块幂等入库；返回实际入库条数供日志） */
export type UsageListener = (
  tenantId: string,
  deviceId: string,
  batch: DeviceUsageBatch,
) => Promise<{ inserted: number; duplicates: number }>

/** 回执的其他订阅方（发布模块按指令 ID 推进下发目标） */
export type AckListener = (
  tenantId: string,
  deviceId: string,
  ack: {
    commandId: string
    phase: string
    error: { code: string; message: string } | null
    result: Record<string, unknown> | null
  },
) => Promise<void>

/** 求助等其他上行的订阅方（现场求助模块）；不传时这类条目只记日志 */
export interface UplinkHooks {
  assist?: (
    tenantId: string,
    deviceId: string,
    payload: AssistRaisePayload,
    at: Date,
  ) => Promise<void>
  /** 通话信令（终端 → 接单人）：现场求助校验设备、单与接单人后发到实时频道 */
  signal?: (tenantId: string, deviceId: string, payload: AssistSignalPayload) => Promise<void>
  /** 设备上线（含重连）：现场求助据此把还没关闭的单的状态再推一次 */
  online?: (tenantId: string, deviceId: string) => Promise<void>
  /** 互动事件批量上报（数据统计模块幂等入库） */
  usage?: UsageListener
  /** 新 App 回「更新提示已显示」（发布模块把下发目标标成已显示） */
  noticeShown?: (tenantId: string, deviceId: string, rolloutId: string) => Promise<void>
}

const HOUR = 3_600_000
const SNAPSHOT_EVERY_MS = 5 * 60_000

/**
 * 上行处理：在线 / 离线 / 心跳 / 回执 / 终端事件。至少一次投递 → 按条目 id 去重（调用方给 seen）。
 * 健康规则需要的近 1 小时历史（重启、重连次数）在本进程内存里维护；多消费实例时同一设备的条目可能分到不同实例，
 * 历史会偏少（只会少报不会误报），M5 接 ClickHouse 后改为查询。
 */
export class UplinkProcessor {
  readonly #fleet: DeviceFleetService
  readonly #log: UplinkLogger
  readonly #reboots = new Map<string, number[]>()
  readonly #connects = new Map<string, number[]>()
  readonly #lastUptime = new Map<string, number>()
  readonly #lastSnapshot = new Map<string, number>()

  readonly #ackListeners: AckListener[]
  readonly #hooks: UplinkHooks

  constructor(
    fleet: DeviceFleetService,
    log: UplinkLogger,
    ackListeners: AckListener[] = [],
    hooks: UplinkHooks = {},
  ) {
    this.#fleet = fleet
    this.#log = log
    this.#ackListeners = ackListeners
    this.#hooks = hooks
  }

  #recent(map: Map<string, number[]>, deviceId: string, now: number, add = false) {
    const list = (map.get(deviceId) ?? []).filter((t) => now - t < HOUR)
    if (add) list.push(now)
    map.set(deviceId, list)
    return list.length
  }

  async handle(entry: UplinkEntry): Promise<void> {
    // 毒消息（ID 不合法、时间不合法）直接丢弃并确认，不让它在待确认列表里反复出现
    if (
      !isUuidV7(entry.deviceId) ||
      !isUuidV7(entry.tenantId) ||
      Number.isNaN(Date.parse(entry.at))
    ) {
      this.#log.warn({ kind: entry.kind, deviceId: entry.deviceId }, '上行条目不合法，已丢弃')
      return
    }
    const at = new Date(entry.at)
    const now = at.getTime()
    switch (entry.kind) {
      case 'online':
        this.#recent(this.#connects, entry.deviceId, now, true)
        await this.#fleet.deviceOnline(entry.tenantId, entry.deviceId, entry.node, at)
        await this.#hooks.online?.(entry.tenantId, entry.deviceId)
        return
      case 'offline': {
        const data = JSON.parse(entry.data || '{}') as { reason?: string }
        await this.#fleet.deviceOffline(entry.tenantId, entry.deviceId, data.reason ?? null, at)
        return
      }
      case 'heartbeat': {
        const parsed = deviceHeartbeatPayloadSchema.safeParse(JSON.parse(entry.data))
        if (!parsed.success) {
          this.#log.warn(
            { deviceId: entry.deviceId, issues: parsed.error.issues.length },
            '心跳格式不对，已丢弃',
          )
          return
        }
        const prev = this.#lastUptime.get(entry.deviceId)
        if (prev !== undefined && parsed.data.uptimeSeconds < prev)
          this.#recent(this.#reboots, entry.deviceId, now, true)
        this.#lastUptime.set(entry.deviceId, parsed.data.uptimeSeconds)
        const history: HealthHistory = {
          rebootsLastHour: this.#recent(this.#reboots, entry.deviceId, now),
          connectsLastHour: this.#recent(this.#connects, entry.deviceId, now),
        }
        const last = this.#lastSnapshot.get(entry.deviceId) ?? 0
        const snapshot = now - last >= SNAPSHOT_EVERY_MS
        if (snapshot) this.#lastSnapshot.set(entry.deviceId, now)
        await this.#fleet.heartbeat(
          entry.tenantId,
          entry.deviceId,
          parsed.data,
          at,
          history,
          snapshot,
        )
        return
      }
      case 'ack': {
        const parsed = deviceCommandAckSchema.safeParse(JSON.parse(entry.data))
        if (!parsed.success) {
          this.#log.warn({ deviceId: entry.deviceId }, '回执格式不对，已丢弃')
          return
        }
        await this.#fleet.commandAck(entry.tenantId, entry.deviceId, parsed.data)
        for (const listener of this.#ackListeners)
          await listener(entry.tenantId, entry.deviceId, parsed.data)
        return
      }
      case 'assist': {
        const parsed = assistRaisePayloadSchema.safeParse(JSON.parse(entry.data))
        if (!parsed.success) {
          this.#log.warn({ deviceId: entry.deviceId }, '求助格式不对，已丢弃')
          return
        }
        if (!this.#hooks.assist) {
          this.#log.warn({ deviceId: entry.deviceId }, '没有登记求助处理，求助只记日志')
          return
        }
        await this.#hooks.assist(entry.tenantId, entry.deviceId, parsed.data, at)
        return
      }
      case 'signal': {
        // 通话信令：超过上限或格式不对丢弃；其余交给现场求助校验后转给接单人（SDP、候选不打日志）
        if (Buffer.byteLength(entry.data ?? '') > ASSIST_SIGNAL_MAX_BYTES) {
          this.#log.warn({ deviceId: entry.deviceId }, '通话信令过大，已丢弃')
          return
        }
        const parsed = assistSignalPayloadSchema.safeParse(JSON.parse(entry.data))
        if (!parsed.success) {
          this.#log.warn({ deviceId: entry.deviceId }, '通话信令格式不对，已丢弃')
          return
        }
        if (!this.#hooks.signal) {
          this.#log.warn(
            { deviceId: entry.deviceId, kind: parsed.data.kind },
            '没有登记信令处理，信令只记日志',
          )
          return
        }
        await this.#hooks.signal(entry.tenantId, entry.deviceId, parsed.data)
        return
      }
      case 'event': {
        const event = deviceEventPayloadSchema.safeParse(JSON.parse(entry.data))
        if (event.success && event.data.kind === 'usageBatch') {
          const batch = deviceUsageBatchSchema.safeParse(event.data.data)
          if (!batch.success) {
            this.#log.warn({ deviceId: entry.deviceId }, '互动事件批量上报格式不对，已丢弃')
            return
          }
          if (this.#hooks.usage) {
            const r = await this.#hooks.usage(entry.tenantId, entry.deviceId, batch.data)
            if (r.duplicates > 0)
              this.#log.info(
                { deviceId: entry.deviceId, tenantId: entry.tenantId, ...r },
                '互动事件入库（含重复，已去重）',
              )
          }
          return
        }
        // B3-5：新 App 收到 rollout.notice 后回「提示已显示」；旧 App 不回，后台据此区分已送达与已显示
        if (event.success && event.data.kind === 'rollout_notice_shown') {
          const shown = deviceRolloutNoticeShownSchema.safeParse(event.data.data)
          if (!shown.success) {
            this.#log.warn({ deviceId: entry.deviceId }, '更新提示已显示事件格式不对，已丢弃')
            return
          }
          await this.#hooks.noticeShown?.(entry.tenantId, entry.deviceId, shown.data.rolloutId)
          return
        }
        if (event.success && event.data.kind === 'offlineSummary') {
          const summary = deviceOfflineSummarySchema.safeParse(event.data.data)
          if (!summary.success) {
            this.#log.warn({ deviceId: entry.deviceId }, '离线心跳补报格式不对，已丢弃')
            return
          }
          const r = await this.#fleet.offlineSummary(entry.tenantId, entry.deviceId, summary.data)
          this.#log.info(
            {
              deviceId: entry.deviceId,
              tenantId: entry.tenantId,
              offlineFrom: summary.data.offlineFrom,
              offlineTo: summary.data.offlineTo,
              dropped: summary.data.dropped,
              reboots: summary.data.reboots,
              ...r,
            },
            '离线心跳补报',
          )
          return
        }
        this.#log.info(
          { deviceId: entry.deviceId, tenantId: entry.tenantId, event: JSON.parse(entry.data) },
          '终端事件',
        )
        return
      }
    }
  }
}

/** node-redis v5 里用到的最小子集（消费连接必须是独占连接：XREADGROUP 会阻塞） */
export interface StreamRedis {
  isReady: boolean
  xGroupCreate(
    key: string,
    group: string,
    id: string,
    options?: { MKSTREAM?: boolean },
  ): Promise<unknown>
  xReadGroup(
    group: string,
    consumer: string,
    streams: { key: string; id: string },
    options?: { COUNT?: number; BLOCK?: number },
  ): Promise<unknown>
  xAck(key: string, group: string, id: string | string[]): Promise<number>
  xAutoClaim(
    key: string,
    group: string,
    consumer: string,
    minIdleTime: number,
    start: string,
    options?: { COUNT?: number },
  ): Promise<{
    nextId: string
    messages: Array<{ id: string; message: Record<string, string> } | null>
    deletedMessages: string[]
  }>
  xPendingRange(
    key: string,
    group: string,
    start: string,
    end: string,
    count: number,
    options?: { consumer?: string },
  ): Promise<Array<{ id: string; deliveriesCounter: number }>>
  set(key: string, value: string, options?: { NX?: boolean; EX?: number }): Promise<string | null>
  del(key: string | string[]): Promise<number>
}

/** XAUTOCLAIM：未确认超过这个时长（毫秒）的条目视为原消费者已崩溃或卡住，由本实例接管 */
export const UPLINK_CLAIM_IDLE_MS = 60_000
/** 接管扫描间隔（毫秒） */
export const UPLINK_CLAIM_EVERY_MS = 30_000
/** 投递次数到这个数仍处理失败 → 毒消息：记错误日志后确认丢弃，不再反复接管 */
export const UPLINK_MAX_DELIVERIES = 5

type StreamReply = Array<{
  name: string
  messages: Array<{ id: string; message: Record<string, string> }>
}> | null

/**
 * Redis 流消费循环：消费组 api，多实例自动分摊；处理完 XACK；按条目 id 去重（1 小时）。
 * 处理出错的条目不确认，留在 PEL 里；每 30 秒用 XAUTOCLAIM 接管空闲超过 60 秒的未确认条目
 * （崩溃实例的、自己处理失败的都算），投递满 5 次仍失败的确认丢弃并记错误日志。
 */
export class UplinkConsumer {
  readonly #redis: StreamRedis
  readonly #processor: UplinkProcessor
  readonly #consumer: string
  readonly #log: UplinkLogger
  #running = false
  #loop: Promise<void> | null = null

  constructor(redis: StreamRedis, processor: UplinkProcessor, consumer: string, log: UplinkLogger) {
    this.#redis = redis
    this.#processor = processor
    this.#consumer = consumer
    this.#log = log
  }

  async start() {
    const { uplinkStream, uplinkGroup } = DEVICE_REDIS_KEYS
    try {
      await this.#redis.xGroupCreate(uplinkStream, uplinkGroup, '0', { MKSTREAM: true })
    } catch (error) {
      if (!String((error as Error).message).includes('BUSYGROUP')) throw error
    }
    this.#running = true
    this.#loop = this.#run()
  }

  /**
   * 接管一轮：从 0-0 扫到底（nextId 回到 0-0 为止），接管到的条目照常处理；
   * 已被修剪掉的条目（deletedMessages）Redis 已从 PEL 移除，无需确认。返回接管条数。
   */
  async reclaim(minIdleMs = UPLINK_CLAIM_IDLE_MS): Promise<number> {
    const { uplinkStream, uplinkGroup } = DEVICE_REDIS_KEYS
    let start = '0-0'
    let claimed = 0
    for (let round = 0; round < 100; round++) {
      const reply = await this.#redis.xAutoClaim(
        uplinkStream,
        uplinkGroup,
        this.#consumer,
        minIdleMs,
        start,
        { COUNT: 100 },
      )
      const messages = reply.messages.filter(
        (m): m is { id: string; message: Record<string, string> } => m !== null,
      )
      if (messages.length) {
        claimed += messages.length
        const first = (messages[0] as { id: string }).id
        const last = (messages[messages.length - 1] as { id: string }).id
        const pending = await this.#redis.xPendingRange(
          uplinkStream,
          uplinkGroup,
          first,
          last,
          messages.length,
          { consumer: this.#consumer },
        )
        const deliveries = new Map(pending.map((p) => [p.id, p.deliveriesCounter]))
        for (const { id, message } of messages) {
          if ((deliveries.get(id) ?? 0) > UPLINK_MAX_DELIVERIES) {
            this.#log.error(
              { streamId: id, kind: message.kind, deviceId: message.deviceId },
              '上行条目多次处理失败，已确认丢弃',
            )
            await this.#redis.xAck(uplinkStream, uplinkGroup, id)
            continue
          }
          await this.processOne(id, message as unknown as UplinkEntry)
        }
      }
      if (reply.nextId === '0-0') break
      start = reply.nextId
    }
    if (claimed) this.#log.warn({ claimed }, '已接管未确认的上行条目')
    return claimed
  }

  async #run() {
    const { uplinkStream, uplinkGroup } = DEVICE_REDIS_KEYS
    let lastClaim = 0
    while (this.#running) {
      if (Date.now() - lastClaim >= UPLINK_CLAIM_EVERY_MS) {
        lastClaim = Date.now()
        try {
          await this.reclaim()
        } catch (error) {
          if (!this.#running) break
          this.#log.warn({ err: error }, '接管未确认的上行条目失败，下一轮再试')
        }
      }
      try {
        const reply = (await this.#redis.xReadGroup(
          uplinkGroup,
          this.#consumer,
          { key: uplinkStream, id: '>' },
          { COUNT: 500, BLOCK: 1000 },
        )) as StreamReply
        for (const stream of reply ?? []) {
          for (const { id, message } of stream.messages) {
            await this.processOne(id, message as unknown as UplinkEntry)
          }
        }
      } catch (error) {
        if (!this.#running) break
        this.#log.warn({ err: error }, '读取上行流失败，1 秒后重试')
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
    }
  }

  async processOne(streamId: string, entry: UplinkEntry) {
    const { uplinkStream, uplinkGroup } = DEVICE_REDIS_KEYS
    const seenKey = `zj:dev:seen:${entry.id}`
    let marked = false
    try {
      const fresh = await this.#redis.set(seenKey, '1', { NX: true, EX: 3600 })
      marked = fresh === 'OK'
      if (marked) await this.#processor.handle(entry)
      await this.#redis.xAck(uplinkStream, uplinkGroup, streamId)
    } catch (error) {
      // 处理失败要撤掉去重标记，否则接管后会被当成「已处理」直接确认，条目就丢了
      if (marked) await this.#redis.del(seenKey).catch(() => 0)
      this.#log.error(
        { err: error, kind: entry.kind, deviceId: entry.deviceId },
        '处理上行条目失败',
      )
    }
  }

  async stop() {
    this.#running = false
    await this.#loop
  }
}
