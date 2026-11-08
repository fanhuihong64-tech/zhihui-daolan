import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { Readable } from 'node:stream'
import { isUuidV7 } from '@zhijing/core'
import { type Database, eq, releaseArtifacts, withTenant } from '@zhijing/db'
import type { ObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'

/** 下载路由（不走 oRPC：要流式输出与 Range）。 */
export const ARTIFACT_DOWNLOAD_PATH = '/v1/device/artifacts/:id'
const CHUNK = 4 * 1024 * 1024

/**
 * 包下载的限时签名链接：HMAC(租户.产物.设备.过期时间)。链接绑定到一台设备，过期时间 = 指令有效期，
 * 换成 CDN 时只需把签名规则换成 CDN 的 URL 鉴权（地址仍由这里生成）。
 */
export class DownloadSigner {
  readonly #key: Buffer
  readonly #baseUrl: string

  constructor(secret: string, baseUrl: string) {
    this.#key = createHash('sha256').update(`zhijing-download:${secret}`).digest()
    this.#baseUrl = baseUrl.replace(/\/$/, '')
  }

  #mac(tenantId: string, artifactId: string, deviceId: string, exp: number) {
    return createHmac('sha256', this.#key)
      .update(`${tenantId}.${artifactId}.${deviceId}.${exp}`)
      .digest('base64url')
  }

  url(tenantId: string, artifactId: string, deviceId: string, expiresAt: Date) {
    const exp = Math.floor(expiresAt.getTime() / 1000)
    const q = new URLSearchParams({
      t: tenantId,
      d: deviceId,
      e: String(exp),
      s: this.#mac(tenantId, artifactId, deviceId, exp),
    })
    return `${this.#baseUrl}${ARTIFACT_DOWNLOAD_PATH.replace(':id', artifactId)}?${q}`
  }

  verify(
    artifactId: string,
    q: Record<string, string | undefined>,
    now = Date.now(),
  ): { tenantId: string; deviceId: string } | null {
    const { t, d, e, s } = q
    if (!t || !d || !e || !s || !isUuidV7(t) || !isUuidV7(d) || !isUuidV7(artifactId)) return null
    const exp = Number(e)
    if (!Number.isInteger(exp) || exp * 1000 < now) return null
    const expected = Buffer.from(this.#mac(t, artifactId, d, exp))
    const given = Buffer.from(s)
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
    return { tenantId: t, deviceId: d }
  }
}

/** 解析单段 Range：bytes=a-b / bytes=a- / bytes=-n。不支持多段（终端只用单段续传）。 */
export function parseRange(header: string | undefined, size: number) {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m) return 'invalid' as const
  const [, a, b] = m
  let start: number
  let end: number
  if (a === '' && b === '') return 'invalid' as const
  if (a === '') {
    const n = Number(b)
    start = Math.max(0, size - n)
    end = size - 1
  } else {
    start = Number(a)
    end = b === '' ? size - 1 : Math.min(Number(b), size - 1)
  }
  if (start > end || start >= size) return 'invalid' as const
  return { start, end }
}

export async function* chunks(storage: ObjectStorage, key: string, start: number, end: number) {
  let at = start
  while (at <= end) {
    const length = Math.min(CHUNK, end - at + 1)
    const part = await storage.getRange(key, at, length)
    if (!part || part.length === 0) return
    yield Buffer.from(part)
    at += part.length
  }
}

export function registerArtifactDownloads(
  app: FastifyInstance,
  deps: { db: Database; storage: ObjectStorage; signer: DownloadSigner },
) {
  app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>(
    ARTIFACT_DOWNLOAD_PATH,
    { logLevel: 'warn' },
    async (request, reply) => {
      const ok = deps.signer.verify(request.params.id, request.query)
      if (!ok)
        return reply
          .code(403)
          .send({ code: 'DOWNLOAD_LINK_INVALID', message: '下载链接无效或已过期' })
      const [artifact] = await withTenant(deps.db, ok.tenantId, (tx) =>
        tx
          .select({
            storageKey: releaseArtifacts.storageKey,
            size: releaseArtifacts.size,
            sha256: releaseArtifacts.sha256,
          })
          .from(releaseArtifacts)
          .where(eq(releaseArtifacts.id, request.params.id)),
      )
      if (!artifact) return reply.code(404).send({ code: 'NOT_FOUND', message: '产物不存在' })
      const size = artifact.size
      reply.header('accept-ranges', 'bytes')
      reply.header('etag', `"${artifact.sha256}"`)
      reply.header('content-type', 'application/zip')
      reply.header('cache-control', 'private, max-age=0')
      const range = parseRange(request.headers.range, size)
      if (range === 'invalid')
        return reply.code(416).header('content-range', `bytes */${size}`).send()
      const start = range?.start ?? 0
      const end = range?.end ?? size - 1
      reply.header('content-length', String(end - start + 1))
      if (range) reply.code(206).header('content-range', `bytes ${start}-${end}/${size}`)
      if (request.method === 'HEAD' || size === 0) return reply.send()
      return reply.send(Readable.from(chunks(deps.storage, artifact.storageKey, start, end)))
    },
  )
}
