import {
  DEVICE_REDIS_KEYS,
  deviceCommandAckSchema,
  deviceHeartbeatPayloadSchema,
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

  constructor(fleet: DeviceFleetService, log: UplinkLogger, ackListeners: AckListener[] = []) {
    this.#fleet = fleet
    this.#log = log
    this.#ackListeners = ackListeners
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
      case 'event':
        this.#log.info(
          { deviceId: entry.deviceId, tenantId: entry.tenantId, event: JSON.parse(entry.data) },
          '终端事件',
        )
        return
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
  set(key: string, value: string, options?: { NX?: boolean; EX?: number }): Promise<string | null>
}

type StreamReply = Array<{
  name: string
  messages: Array<{ id: string; message: Record<string, string> }>
}> | null

/**
 * Redis 流消费循环：消费组 api，多实例自动分摊；处理完 XACK；按条目 id 去重（1 小时）。
 * 处理出错的条目不确认，留在 PEL 里；M1 收尾补 XAUTOCLAIM 接管崩溃实例的未确认条目。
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

  async #run() {
    const { uplinkStream, uplinkGroup } = DEVICE_REDIS_KEYS
    while (this.#running) {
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
    try {
      const fresh = await this.#redis.set(`zj:dev:seen:${entry.id}`, '1', { NX: true, EX: 3600 })
      if (fresh === 'OK') await this.#processor.handle(entry)
      await this.#redis.xAck(uplinkStream, uplinkGroup, streamId)
    } catch (error) {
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
