import { createHash, createHmac } from 'node:crypto'

/**
 * AWS Signature Version 4（S3 用的那套）。只实现本驱动需要的部分：
 * 请求头签名、负载 SHA-256、路径按 S3 规则编码（不二次编码、保留 /）。
 * MinIO / Silo、阿里云 OSS、腾讯云 COS 的 S3 兼容接口都接受这种签名。
 */
export interface SigV4Credentials {
  accessKeyId: string
  secretAccessKey: string
  region: string
  service?: string
}

export interface SigV4Request {
  method: string
  url: URL
  headers: Record<string, string>
  /** 负载的 SHA-256 十六进制；空负载为 e3b0c442… */
  payloadHash: string
}

export const EMPTY_PAYLOAD_HASH = createHash('sha256').update('').digest('hex')

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex')
}

const hmac = (key: Uint8Array | string, data: string) =>
  createHmac('sha256', key).update(data).digest()

/** RFC 3986 编码，S3 规则：路径里保留 / */
export function encodeRfc3986(value: string, keepSlash = false): string {
  return encodeURIComponent(value)
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(keepSlash ? /%2F/g : /$^/, '/')
}

function canonicalQuery(url: URL): string {
  return [...url.searchParams.entries()]
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)] as const)
    .sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
}

/** 返回要加到请求上的 Authorization 头（调用方需已在 headers 里放好 host、x-amz-date、x-amz-content-sha256） */
export function signRequest(request: SigV4Request, credentials: SigV4Credentials, amzDate: string) {
  const service = credentials.service ?? 's3'
  const date = amzDate.slice(0, 8)
  const headers = Object.entries(request.headers)
    .map(([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, ' ')] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1))
  const signedHeaders = headers.map(([k]) => k).join(';')
  const canonical = [
    request.method,
    // URL.pathname 已是百分号编码形式；S3 不做二次编码
    request.url.pathname || '/',
    canonicalQuery(request.url),
    `${headers.map(([k, v]) => `${k}:${v}`).join('\n')}\n`,
    signedHeaders,
    request.payloadHash,
  ].join('\n')
  const scope = `${date}/${credentials.region}/${service}/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonical)].join('\n')
  const kDate = hmac(`AWS4${credentials.secretAccessKey}`, date)
  const kSigning = hmac(hmac(hmac(kDate, credentials.region), service), 'aws4_request')
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex')
  return {
    authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    signature,
    canonicalRequest: canonical,
  }
}

/** 20130524T000000Z 形式 */
export function toAmzDate(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
}
