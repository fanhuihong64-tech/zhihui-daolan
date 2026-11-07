import type { FastifyBaseLogger } from 'fastify'

/** 需要发给用户的消息：找回密码、邀请成员。 */
export interface OutboundMessage {
  kind: 'password_reset' | 'member_invite'
  /** 收件的手机号或邮箱 */
  to: string
  /** 带一次性令牌的链接 */
  link: string
  /** 邀请时的租户名 */
  tenantName?: string
}

/**
 * 发送通道抽象。开发环境写日志（不接真实短信、邮件），生产接短信 / 邮件服务时实现这个接口。
 */
export interface MessageChannel {
  send(message: OutboundMessage): Promise<void>
}

/** 开发通道：把链接写进日志，本地从终端复制即可。 */
export class LogMessageChannel implements MessageChannel {
  readonly #logger: FastifyBaseLogger
  readonly sent: OutboundMessage[] = []

  constructor(logger: FastifyBaseLogger) {
    this.#logger = logger
  }

  async send(message: OutboundMessage) {
    this.sent.push(message)
    if (this.sent.length > 100) this.sent.shift()
    this.#logger.info({ channel: 'log', ...message }, '开发通道：未真实发送，链接见日志')
  }
}

/** 生产环境未配置发送通道时：只记录"有一条消息没发出去"，不把令牌写进日志。 */
export class UnconfiguredMessageChannel implements MessageChannel {
  readonly #logger: FastifyBaseLogger

  constructor(logger: FastifyBaseLogger) {
    this.#logger = logger
  }

  async send(message: OutboundMessage) {
    this.#logger.warn({ kind: message.kind }, '未配置短信 / 邮件通道，消息未发送')
  }
}
