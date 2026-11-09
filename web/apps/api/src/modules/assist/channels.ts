/**
 * 求助通知通道（可插拔）。求助单创建时通知首批接收人（level 0），60 秒无人接升级通知更多人（level 1）。
 * 本阶段只实现站内通知（铃铛 + 实时推送）；短信、微信只留接口——不接任何付费或要实名的服务，
 * 部署方接入时实现 AssistChannel 并在 server.ts 登记即可。
 */

import type { NotifySignal } from '../notification/notifier.js'
import type { NotificationRepository } from '../notification/repository.js'

export interface AssistNotice {
  tenantId: string
  projectId: string
  requestId: string
  /** 0 首批；1 起超时升级 */
  level: number
  /** 去重：同一张单同一级只发一次（站内通知的 event_id） */
  noticeId: string
  title: string
  body: string | null
  /** 后台内链接（求助记录并打开这张单） */
  link: string
  userIds: readonly string[]
}

export interface AssistChannelResult {
  channel: string
  delivered: number
  /** 没发的原因：not_configured 通道未接入；no_recipients 没有可通知的人；failed 出错 */
  skipped: 'not_configured' | 'no_recipients' | 'failed' | null
}

export interface AssistChannel {
  readonly key: string
  send(notice: AssistNotice): Promise<AssistChannelResult>
}

/** 站内通知：写 notifications（同一 noticeId 同一收件人只写一次）并在实时频道发信号 */
export class InAppAssistChannel implements AssistChannel {
  readonly key = 'inapp'
  readonly #repo: NotificationRepository
  readonly #signal: NotifySignal

  constructor(repo: NotificationRepository, signal: NotifySignal) {
    this.#repo = repo
    this.#signal = signal
  }

  async send(n: AssistNotice): Promise<AssistChannelResult> {
    if (n.userIds.length === 0) return { channel: this.key, delivered: 0, skipped: 'no_recipients' }
    const rows = await this.#repo.insertForEvent(
      n.tenantId,
      n.userIds.map((userId) => ({
        userId,
        category: 'device' as const,
        eventId: n.noticeId,
        eventType: n.level === 0 ? 'assist.request.raised' : 'assist.request.escalated',
        title: n.title,
        body: n.body,
        link: n.link,
      })),
    )
    if (rows.length) await this.#signal(n.tenantId, rows)
    return { channel: this.key, delivered: rows.length, skipped: null }
  }
}

/** 占位通道（短信、微信）：接口在、不发送，结果记 not_configured，升级记录里看得到「这个通道没接」 */
export class UnconfiguredAssistChannel implements AssistChannel {
  readonly key: string
  constructor(key: 'sms' | 'wechat') {
    this.key = key
  }
  async send(): Promise<AssistChannelResult> {
    return { channel: this.key, delivered: 0, skipped: 'not_configured' }
  }
}

/** 逐个通道发；单个通道出错不影响其他通道，也不让求助流程失败 */
export async function sendAll(
  channels: readonly AssistChannel[],
  enabled: readonly string[],
  notice: AssistNotice,
  onError: (channel: string, error: unknown) => void,
): Promise<AssistChannelResult[]> {
  const out: AssistChannelResult[] = []
  for (const c of channels) {
    if (!enabled.includes(c.key)) continue
    try {
      out.push(await c.send(notice))
    } catch (error) {
      onError(c.key, error)
      out.push({ channel: c.key, delivered: 0, skipped: 'failed' })
    }
  }
  return out
}
