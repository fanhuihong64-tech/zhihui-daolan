import { X509Certificate } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { connect } from 'node:tls'
import type { CertificateStatus, PlatformCertificate } from '@zhijing/contract'

/** 页面上 30 天内转朱砂、14 天内发站内通知 */
export const CERT_WARN_DAYS = 30
export const CERT_ALERT_DAYS = 14

const DAY_MS = 86_400_000

export interface CertificateTarget {
  host: string
  port: number
}

/** 对外地址里能握手的主机与端口；不是 https 时返回 null（http 没有证书可读） */
export function tlsTargetOf(url: string): CertificateTarget | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  const port = parsed.port ? Number.parseInt(parsed.port, 10) : 443
  if (!Number.isFinite(port)) return null
  return { host: parsed.hostname, port }
}

/** 地址里的主机名（不要求 https），展示用；URL 不合法时为 null */
export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname || null
  } catch {
    return null
  }
}

/** 剩余天数与状态：没过期向上取整（不到一天算还有 1 天），已过期为负数 */
export function classify(
  expiresAt: Date,
  now: Date,
): {
  daysLeft: number
  status: CertificateStatus
} {
  const left = expiresAt.getTime() - now.getTime()
  // 没过期向上取整（不到一天算还有 1 天）；已过期向下取整（刚过期也算过期 1 天）
  if (left <= 0) return { daysLeft: Math.floor(left / DAY_MS), status: 'expired' }
  const daysLeft = Math.ceil(left / DAY_MS)
  if (daysLeft <= CERT_ALERT_DAYS) return { daysLeft, status: 'critical' }
  if (daysLeft <= CERT_WARN_DAYS) return { daysLeft, status: 'expiring' }
  return { daysLeft, status: 'ok' }
}

/**
 * 对端证书：只握手读证书，不校验证书链（过期、自签也要能读出到期日，
 * 否则「证书已过期」反而显示成「无法读取」）。
 */
function readTls(host: string, port: number, timeoutMs: number): Promise<Date> {
  return new Promise((resolve, reject) => {
    const socket = connect({
      host,
      port,
      // SNI 只认域名；直接用 IP 访问时不发 SNI
      ...(isIP(host) ? {} : { servername: host }),
      rejectUnauthorized: false,
      timeout: timeoutMs,
    })
    const fail = (error: Error) => {
      socket.destroy()
      reject(error)
    }
    socket.once('timeout', () => fail(new Error(`握手超过 ${Math.round(timeoutMs / 1000)} 秒`)))
    socket.once('error', (error) => fail(error))
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate()
      socket.end()
      if (!cert?.valid_to) {
        reject(new Error('对端没有返回证书'))
        return
      }
      resolve(new Date(cert.valid_to))
    })
  })
}

/** 读 PEM 证书文件的第一张证书 */
async function readPemFile(path: string): Promise<Date> {
  const cert = new X509Certificate(await readFile(path, 'utf8'))
  return new Date(cert.validTo)
}

export interface CertificateMonitorOptions {
  /** 后台对外地址（ADMIN_URL）：优先对它握手 */
  adminUrl: string
  /** API 对外地址（API_PUBLIC_URL）：后台地址不是 https 时兜底 */
  apiPublicUrl: string
  /** 配置的证书路径（CERT_FILE）：配置后读文件，不再握手 */
  certFile: string | null
  /** 进程内保留多久，默认 10 分钟（不每次开页面都握手） */
  ttlMs?: number
  /** 握手超时，默认 5 秒 */
  timeoutMs?: number
  now?: () => Date
  /** 单测注入：真实握手 / 读文件 */
  readTls?: (host: string, port: number, timeoutMs: number) => Promise<Date>
  readPemFile?: (path: string) => Promise<Date>
}

/**
 * 读对外证书的实际到期日。读不到不抛错，返回 status=unknown 并在 detail 里写原因，
 * 系统状态页照常打开。结果在进程内缓存，避免每次开页面都做一次握手。
 */
export class CertificateMonitor {
  readonly #opts: CertificateMonitorOptions
  readonly #now: () => Date
  #cached: { at: number; value: PlatformCertificate } | undefined

  constructor(options: CertificateMonitorOptions) {
    this.#opts = options
    this.#now = options.now ?? (() => new Date())
  }

  async read(): Promise<PlatformCertificate> {
    const now = this.#now()
    if (this.#cached && now.getTime() - this.#cached.at < (this.#opts.ttlMs ?? 600_000))
      return this.#cached.value
    const value = await this.#probe(now)
    this.#cached = { at: now.getTime(), value }
    return value
  }

  async #probe(now: Date): Promise<PlatformCertificate> {
    const certFile = this.#opts.certFile
    const target = tlsTargetOf(this.#opts.adminUrl) ?? tlsTargetOf(this.#opts.apiPublicUrl) ?? null
    const host = target?.host ?? hostOf(this.#opts.adminUrl) ?? hostOf(this.#opts.apiPublicUrl)
    if (!certFile && !target) return unknown(host, '对外地址不是 https（http），没有可读的证书')
    let expiresAt: Date
    try {
      expiresAt = certFile
        ? await (this.#opts.readPemFile ?? readPemFile)(certFile)
        : await this.#handshake(target as CertificateTarget)
    } catch (error) {
      return unknown(host, `无法读取：${error instanceof Error ? error.message : String(error)}`)
    }
    if (Number.isNaN(expiresAt.getTime())) return unknown(host, '无法读取：证书到期日不是有效时间')
    const { daysLeft, status } = classify(expiresAt, now)
    return {
      host,
      source: certFile ? 'file' : 'tls',
      expiresAt: expiresAt.toISOString(),
      daysLeft,
      status,
      detail: certFile
        ? `读取证书文件 ${certFile}`
        : `对 ${target?.host}:${target?.port} 做 TLS 握手读取`,
    }
  }

  #handshake(target: CertificateTarget): Promise<Date> {
    return (this.#opts.readTls ?? readTls)(target.host, target.port, this.#opts.timeoutMs ?? 5_000)
  }
}

function unknown(host: string | null, detail: string): PlatformCertificate {
  return { host, source: null, expiresAt: null, daysLeft: null, status: 'unknown', detail }
}
