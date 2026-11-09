import { createHmac } from 'node:crypto'
import type { AssistIceServer } from '@zhijing/contract'

/**
 * 通话 ICE 服务器配置（环境变量）：
 * - TURN_URLS：逗号分隔，如 turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349
 * - TURN_SECRET：与 coturn static-auth-secret 相同的共享密钥（只在内存里用，不入库、不打日志）
 * - TURN_TTL_SECONDS：短期凭据有效秒数，默认 3600
 * - STUN_URLS：可选，逗号分隔
 * TURN_URLS 与 TURN_SECRET 都配了才发 TURN；都没配时只返回 STUN（或空数组，浏览器只走主机候选）。
 */
export interface IceConfig {
  turnUrls: string[]
  turnSecret: string | null
  ttlSeconds: number
  stunUrls: string[]
}

export const DEFAULT_TURN_TTL_SECONDS = 3600

const list = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8)

export function loadIceConfig(env: NodeJS.ProcessEnv): IceConfig {
  const ttl = Number.parseInt(env.TURN_TTL_SECONDS ?? '', 10)
  return {
    turnUrls: list(env.TURN_URLS),
    turnSecret: env.TURN_SECRET?.trim() || null,
    ttlSeconds: Number.isFinite(ttl) && ttl > 0 ? ttl : DEFAULT_TURN_TTL_SECONDS,
    stunUrls: list(env.STUN_URLS),
  }
}

/**
 * TURN REST 短期凭据（draft-uberti-behave-turn-rest，coturn use-auth-secret）：
 * username = 过期 Unix 秒:主体，credential = base64(HMAC-SHA1(secret, username))。
 */
export function turnCredential(secret: string, subject: string, expiresAt: number) {
  const username = `${expiresAt}:${subject}`
  const credential = createHmac('sha1', secret).update(username).digest('base64')
  return { username, credential }
}

/** 给某个主体（后台用户 ID 或终端设备 ID）发一组 ICE 服务器 */
export function iceServersFor(
  config: IceConfig | undefined,
  subject: string,
  now: Date,
): { iceServers: AssistIceServer[]; ttlSeconds: number } {
  const ttlSeconds = config?.ttlSeconds ?? DEFAULT_TURN_TTL_SECONDS
  if (!config) return { iceServers: [], ttlSeconds }
  const iceServers: AssistIceServer[] = []
  if (config.stunUrls.length) iceServers.push({ urls: config.stunUrls })
  if (config.turnUrls.length && config.turnSecret) {
    const expiresAt = Math.floor(now.getTime() / 1000) + ttlSeconds
    iceServers.push({
      urls: config.turnUrls,
      ...turnCredential(config.turnSecret, subject, expiresAt),
    })
  }
  return { iceServers, ttlSeconds }
}
