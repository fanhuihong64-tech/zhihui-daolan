import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { Readable } from 'node:stream'
import { isUuidV7 } from '@zhijing/core'
import { type Database, eq, releaseArtifacts, withTenant } from '@zhijing/db'
import { readZip } from '@zhijing/pack'
import type { ObjectStorage } from '@zhijing/storage'
import type { FastifyInstance } from 'fastify'

/** 下载路由（不走 oRPC：要流式输出与 Range）。 */
export const ARTIFACT_DOWNLOAD_PATH = '/v1/device/artifacts/:id'
const CHUNK = 4 * 1024 * 1024

/**
 * 设备层覆盖的「合并整包」（F2）：改位覆盖的期望哈希是覆盖目标哈希，终端走整包回退时
 * 必须拿到清单即覆盖目标的整包，否则装完校验必然 HASH_MISMATCH。合并整包不能落
 * release_artifacts 行——0009 的 release_artifacts_full_key 唯一索引（一版一行 full）、
 * base_check（kind='full' 当且仅当 base 为空）与 kind_check（只许 full/delta）三重约束
 * 挡死，所以本体放对象存储，元信息（目标哈希/本体键/大小/sha256）放侧车 JSON；
 * 下载借覆盖差分产物的签名链接加变体参数 v=full 寻址（变体进 MAC，防篡改）。
 *
 * 按代写键（G3b）：覆盖三件（差分、合并整包、侧车）的键都带代号——覆盖目标哈希的
 * 前 16 位，内容寻址、每代不可变。重建时先把新一代三件全写完，最后才切产物行
 * （差分的指针）到新一代；读端按产物行找到差分、由差分里的目标哈希推出侧车键，
 * 再由侧车找到整包——任何中间窗口读到的要么是完整旧代、要么是完整新代，
 * 不会拼出混合字节，也不会出现「差分已是新代、侧车还是旧代」的错代整包
 * （侧车与差分的目标哈希还要再对一次，对不上当作没有整包）。
 *
 * 链接绑定代号（H3）：覆盖相关的下载链接在签名里带 g=代号，服务端按代号取对象，
 * 不再经产物行现推——终端限速分段下载期间又改位，行指针切到新一代，本次下载仍
 * 把旧代完整读完、校验通过，装完旧坐标后由新指令再更新。旧代被取代后进保留期
 * （代际登记 layer-overlay-index.json 记到期时间），到期且无未完结指令引用才删；
 * 无代号的旧链接维持按行推代的老口径。
 */
export const layerOverlayGen = (targetContentHash: string) => targetContentHash.slice(0, 16)
export const layerOverlayKey = (tenantId: string, releaseId: string, gen: string) =>
  `t/${tenantId}/releases/${releaseId}/layer-overlay-${gen}.zip`
export const layerOverlayFullKey = (tenantId: string, releaseId: string, gen: string) =>
  `t/${tenantId}/releases/${releaseId}/layer-overlay-full-${gen}.zip`
export const layerOverlayFullMetaKey = (tenantId: string, releaseId: string, gen: string) =>
  `t/${tenantId}/releases/${releaseId}/layer-overlay-full-${gen}.json`
/**
 * 覆盖代际登记（H3）：一个版本一份，记当前代与每一代的差分大小/哈希、保留到期时间。
 * 下载按代寻址要查旧代差分的元信息（产物行只存当前代），旧代保留与回收也以它为准。
 */
export const layerOverlayIndexKey = (tenantId: string, releaseId: string) =>
  `t/${tenantId}/releases/${releaseId}/layer-overlay-index.json`
export interface LayerOverlayGeneration {
  targetContentHash: string
  deltaSize: number
  deltaSha256: string
  /** 保留到期（ISO）；null = 当前代，常驻不删 */
  retainUntil: string | null
}
export interface LayerOverlayIndex {
  current: string | null
  generations: Record<string, LayerOverlayGeneration>
}
/** F2 时期的固定键（无代号）：重建/清理时顺手删掉，免得旧数据残留 */
export const layerOverlayLegacyKeys = (tenantId: string, releaseId: string) => [
  `t/${tenantId}/releases/${releaseId}/layer-overlay.zip`,
  `t/${tenantId}/releases/${releaseId}/layer-overlay-full.zip`,
  `t/${tenantId}/releases/${releaseId}/layer-overlay-full.json`,
]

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

  #mac(
    tenantId: string,
    artifactId: string,
    deviceId: string,
    exp: number,
    variant?: 'full',
    gen?: string,
  ) {
    return createHmac('sha256', this.#key)
      .update(
        `${tenantId}.${artifactId}.${deviceId}.${exp}${variant ? `.${variant}` : ''}${gen ? `.${gen}` : ''}`,
      )
      .digest('base64url')
  }

  url(
    tenantId: string,
    artifactId: string,
    deviceId: string,
    expiresAt: Date,
    variant?: 'full',
    gen?: string,
  ) {
    const exp = Math.floor(expiresAt.getTime() / 1000)
    const q = new URLSearchParams({
      t: tenantId,
      d: deviceId,
      e: String(exp),
      s: this.#mac(tenantId, artifactId, deviceId, exp, variant, gen),
      ...(variant ? { v: variant } : {}),
      ...(gen ? { g: gen } : {}),
    })
    return `${this.#baseUrl}${ARTIFACT_DOWNLOAD_PATH.replace(':id', artifactId)}?${q}`
  }

  verify(
    artifactId: string,
    q: Record<string, string | undefined>,
    now = Date.now(),
  ): { tenantId: string; deviceId: string; variant: 'full' | null; gen: string | null } | null {
    const { t, d, e, s } = q
    if (!t || !d || !e || !s || !isUuidV7(t) || !isUuidV7(d) || !isUuidV7(artifactId)) return null
    const variant = q.v === undefined ? null : q.v === 'full' ? 'full' : undefined
    if (variant === undefined) return null
    const gen = q.g
    if (gen !== undefined && !/^[0-9a-f]{16}$/.test(gen)) return null
    const exp = Number(e)
    if (!Number.isInteger(exp) || exp * 1000 < now) return null
    const expected = Buffer.from(this.#mac(t, artifactId, d, exp, variant ?? undefined, gen))
    const given = Buffer.from(s)
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
    return { tenantId: t, deviceId: d, variant, gen: gen ?? null }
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
            kind: releaseArtifacts.kind,
            baseReleaseId: releaseArtifacts.baseReleaseId,
            releaseId: releaseArtifacts.releaseId,
          })
          .from(releaseArtifacts)
          .where(eq(releaseArtifacts.id, request.params.id)),
      )
      if (!artifact) return reply.code(404).send({ code: 'NOT_FOUND', message: '产物不存在' })
      let serving = artifact
      const isOverlayDelta =
        artifact.kind === 'delta' &&
        !!artifact.baseReleaseId &&
        artifact.baseReleaseId === artifact.releaseId
      if (ok.variant === 'full') {
        // 变体只对覆盖差分产物（kind=delta 且基线是版本自身）成立：给的是同版本的合并整包。
        if (!isOverlayDelta)
          return reply.code(404).send({ code: 'NOT_FOUND', message: '产物不存在' })
        try {
          if (ok.gen) {
            // 按代寻址（H3）：链接里就带着代号，直接取这一代的侧车——产物行后来切到
            // 新一代也不影响本次下载，分段续传拿到的始终是同一代的字节。
            const metaStored = await deps.storage.get(
              layerOverlayFullMetaKey(ok.tenantId, artifact.releaseId, ok.gen),
            )
            if (!metaStored) throw new Error('侧车不存在')
            const meta = JSON.parse(new TextDecoder().decode(metaStored.body)) as {
              targetContentHash: string
              key: string
              size: number
              sha256: string
            }
            if (layerOverlayGen(meta.targetContentHash) !== ok.gen)
              throw new Error('侧车与链接不同代')
            serving = { ...artifact, storageKey: meta.key, size: meta.size, sha256: meta.sha256 }
          } else {
            // 无代号的旧链接：按产物行现指的差分推代（差分与侧车目标哈希对上才供包）
            const deltaStored = await deps.storage.get(artifact.storageKey)
            if (!deltaStored) throw new Error('差分不存在')
            const entry = readZip(Buffer.from(deltaStored.body)).find(
              (e) => e.path === 'delta.json',
            )
            if (!entry) throw new Error('差分缺 delta.json')
            const delta = JSON.parse(new TextDecoder().decode(entry.data)) as {
              targetContentHash: string
            }
            const metaStored = await deps.storage.get(
              layerOverlayFullMetaKey(
                ok.tenantId,
                artifact.releaseId,
                layerOverlayGen(delta.targetContentHash),
              ),
            )
            if (!metaStored) throw new Error('侧车不存在')
            const meta = JSON.parse(new TextDecoder().decode(metaStored.body)) as {
              targetContentHash: string
              key: string
              size: number
              sha256: string
            }
            if (meta.targetContentHash !== delta.targetContentHash)
              throw new Error('侧车与差分不同代')
            serving = { ...artifact, storageKey: meta.key, size: meta.size, sha256: meta.sha256 }
          }
        } catch {
          return reply.code(404).send({ code: 'NOT_FOUND', message: '产物不存在' })
        }
      } else if (ok.gen && isOverlayDelta) {
        // 覆盖差分本体也按代供（H3）：产物行只存当前代，旧代差分的键与元信息查代际登记
        try {
          const indexStored = await deps.storage.get(
            layerOverlayIndexKey(ok.tenantId, artifact.releaseId),
          )
          if (!indexStored) throw new Error('代际登记不存在')
          const index = JSON.parse(new TextDecoder().decode(indexStored.body)) as LayerOverlayIndex
          const generation = index.generations[ok.gen]
          if (!generation) throw new Error('这一代已回收')
          serving = {
            ...artifact,
            storageKey: layerOverlayKey(ok.tenantId, artifact.releaseId, ok.gen),
            size: generation.deltaSize,
            sha256: generation.deltaSha256,
          }
        } catch {
          return reply.code(404).send({ code: 'NOT_FOUND', message: '产物不存在' })
        }
      }
      const size = serving.size
      reply.header('accept-ranges', 'bytes')
      reply.header('etag', `"${serving.sha256}"`)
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
      return reply.send(Readable.from(chunks(deps.storage, serving.storageKey, start, end)))
    },
  )
}
