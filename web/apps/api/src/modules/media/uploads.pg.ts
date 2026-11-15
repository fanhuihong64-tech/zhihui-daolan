/**
 * 分片上传（B4-1）：浏览器按 8MB 一片直传，服务端只记「收到多少字节」。
 *
 * 为什么不用 oRPC 的文件上传：整份 multipart 会把这几个问题一次性放大——没有字节级进度、
 * 断了只能从头来、服务端要 arrayBuffer 整份进内存。这里拆成三个小接口：
 * 1. media.uploadStart（oRPC）：建会话，返回片大小与已收到的字节数；
 * 2. PUT /v1/media/uploads/{uploadId}?offset=…（原始字节，过会话鉴权与权限）：一片一片写对象存储；
 * 3. media.uploadComplete（oRPC）：核对大小与 SHA-256、探测、入库，立即返回（缩略图后台出）。
 *
 * 分片对象：media-uploads/<租户>/<会话>/<序号>.part。序号 = offset / chunkSize，
 * 过期清理时按 received / chunkSize 推出片数，不用列举目录。
 */
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import {
  MEDIA_MAX_BYTES,
  MEDIA_UPLOAD_CHUNK_BYTES,
  MEDIA_UPLOAD_SESSION_HOURS,
  type Media,
} from '@zhijing/contract'
import {
  and,
  type Database,
  eq,
  gt,
  type MediaUploadSessionRow,
  mediaAssets,
  mediaUploadSessions,
  sql,
  withTenant,
} from '@zhijing/db'
import type { ObjectStorage } from '@zhijing/storage'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import type { Principal } from '../../context.js'
import { recordTimingMark } from '../../observability/request-timing.js'
import { assetKey, recordAsset } from '../content/store.js'
import type { ContentActor, ContentService } from '../content/texts.pg.js'
import { isFingerprint } from './fingerprint.js'
import type { MediaLibrary } from './library.pg.js'
import { needsTranscode } from './library.pg.js'

/** 分片 PUT 的路径（不进 oRPC：请求体是原始字节） */
export const MEDIA_UPLOAD_PATH = '/v1/media/uploads/:uploadId'

/** 单片上限：契约片大小 + 1 MB 余量（多出来的部分直接 413，内存上限就是这一片） */
export const MEDIA_UPLOAD_BODY_LIMIT = MEDIA_UPLOAD_CHUNK_BYTES + 1024 * 1024

/** 分片对象键（对象存储里） */
export function mediaUploadPartKey(tenantId: string, uploadId: string, index: number): string {
  return `media-uploads/${tenantId}/${uploadId}/${index}.part`
}

/** 已收到的字节数对应几片 */
export function partCount(received: number, chunkSize: number): number {
  return Math.ceil(received / chunkSize)
}

/** 会话到期时间：24 小时后（足够跨午休、跨一次断网、跨一次刷新页面） */
export function sessionExpiry(now = new Date()): Date {
  return new Date(now.getTime() + MEDIA_UPLOAD_SESSION_HOURS * 3600 * 1000)
}

function sessionOut(row: MediaUploadSessionRow) {
  return {
    uploadId: row.id,
    chunkSize: row.chunkSize,
    received: Number(row.received),
    size: Number(row.size),
    expiresAt: row.expiresAt.toISOString(),
  }
}

export class MediaUploads {
  readonly #db: Database
  readonly #storage: ObjectStorage
  readonly #content: ContentService
  readonly #media: MediaLibrary
  /** 片大小；生产用契约里的 8 MB，单测调小以免造十几 MB 的样本 */
  readonly #chunkSize: number

  constructor(deps: {
    db: Database
    storage: ObjectStorage
    content: ContentService
    media: MediaLibrary
    chunkSize?: number
  }) {
    this.#db = deps.db
    this.#storage = deps.storage
    this.#content = deps.content
    this.#media = deps.media
    this.#chunkSize = deps.chunkSize ?? MEDIA_UPLOAD_CHUNK_BYTES
  }

  async #find(
    actor: ContentActor,
    where: ReturnType<typeof and>,
  ): Promise<MediaUploadSessionRow | undefined> {
    const [row] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx.select().from(mediaUploadSessions).where(where),
    )
    return row
  }

  async #byId(actor: ContentActor, uploadId: string): Promise<MediaUploadSessionRow | undefined> {
    return this.#find(
      actor,
      and(eq(mediaUploadSessions.id, uploadId), eq(mediaUploadSessions.tenantId, actor.tenantId)),
    )
  }

  /** 开始（或在同一文件上继续）一次分片上传 */
  async start(
    actor: ContentActor,
    input: {
      projectId: string
      name: string
      size: number
      contentType: string
      sha256?: string | undefined
      title?: string | undefined
      tags?: string[] | undefined
    },
  ) {
    await this.#content.project(actor, input.projectId)
    if (input.size <= 0 || input.size > MEDIA_MAX_BYTES)
      throw contractError('MEDIA_INVALID', { detail: '文件大小超出范围' })
    const now = new Date()
    // 同一文件（同哈希）上次没传完：复用那条，received > 0 就是续传点。
    // >200MB 的文件前端传的是抽样指纹（sha256 列里带指纹标记），匹配口径是「项目 + 指纹 + 大小 + 文件名」；
    // 大小分开再比一次，指纹抽样漏掉的改字节也至少不会串到别的文件上。
    const pending = input.sha256
      ? await this.#find(
          actor,
          and(
            eq(mediaUploadSessions.projectId, input.projectId),
            eq(mediaUploadSessions.sha256, input.sha256),
            eq(mediaUploadSessions.size, input.size),
            eq(mediaUploadSessions.status, 'uploading'),
            eq(mediaUploadSessions.createdBy, actor.userId as string),
            eq(mediaUploadSessions.name, input.name.slice(0, 200)),
            gt(mediaUploadSessions.expiresAt, now),
          ),
        )
      : undefined
    if (pending) return sessionOut(pending)
    const insert = () =>
      withTenant(this.#db, actor.tenantId, async (tx) => {
        const inserted = await tx
          .insert(mediaUploadSessions)
          .values({
            tenantId: actor.tenantId,
            projectId: input.projectId,
            name: input.name.slice(0, 200),
            size: input.size,
            contentType: input.contentType.slice(0, 120),
            sha256: input.sha256 ?? null,
            chunkSize: this.#chunkSize,
            ...(input.title ? { title: input.title.slice(0, 100) } : {}),
            tags: [...new Set(input.tags ?? [])].slice(0, 20),
            createdBy: actor.userId,
            expiresAt: sessionExpiry(now),
          })
          // 两个标签页同时点上传同一文件：撞唯一索引时返回已有那条（下面重新查）
          .onConflictDoNothing()
          .returning()
        return inserted
      })
    const [row] = await insert()
    if (row) return sessionOut(row)
    // 撞上了同键的未完成会话：拿回来（这里不过滤过期，过期的那条要当场让位）
    const lookupAgain = () =>
      input.sha256
        ? this.#find(
            actor,
            and(
              eq(mediaUploadSessions.projectId, input.projectId),
              eq(mediaUploadSessions.sha256, input.sha256),
              eq(mediaUploadSessions.size, input.size),
              eq(mediaUploadSessions.status, 'uploading'),
              eq(mediaUploadSessions.createdBy, actor.userId as string),
              eq(mediaUploadSessions.name, input.name.slice(0, 200)),
            ),
          )
        : Promise.resolve(undefined)
    let again = await lookupAgain()
    const stale = again && again.expiresAt.getTime() <= now.getTime() ? again : null
    if (stale) {
      // 过期但清理任务还没跑到：标成 expired 让新会话从头开始（分片对象由清理任务收）
      await withTenant(this.#db, actor.tenantId, (tx) =>
        tx
          .update(mediaUploadSessions)
          .set({ status: 'expired', updatedAt: now })
          .where(
            and(eq(mediaUploadSessions.id, stale.id), eq(mediaUploadSessions.status, 'uploading')),
          ),
      )
      const [fresh] = await insert()
      if (fresh) return sessionOut(fresh)
      again = await lookupAgain()
    }
    if (!again) throw contractError('MEDIA_INVALID', { detail: '上传会话没建起来，请重试' })
    return sessionOut(again)
  }

  /**
   * 追加一片。offset 必须等于服务端已收到的字节数（且按片对齐）：不对就 409 带上 received，
   * 前端据此把被跳过的那段补上；同一片重传是幂等的（覆盖同一个 .part）。
   */
  async appendPart(
    actor: ContentActor,
    input: { uploadId: string; offset: number; body: Uint8Array },
  ): Promise<{ received: number; size: number }> {
    const session = await this.#byId(actor, input.uploadId)
    if (session?.status !== 'uploading' || session.expiresAt.getTime() <= Date.now())
      throw contractError('MEDIA_UPLOAD_NOT_FOUND')
    await this.#content.project(actor, session.projectId)
    if (!input.body.byteLength) throw contractError('MEDIA_INVALID', { detail: '这一片是空的' })
    if (input.offset !== Number(session.received))
      throw contractError('MEDIA_UPLOAD_CONFLICT', { received: Number(session.received) })
    if (input.offset % session.chunkSize !== 0)
      throw contractError('MEDIA_UPLOAD_CONFLICT', { received: Number(session.received) })
    // 一片就是一片：超出片大小的请求直接拒绝，单请求内存上限才有保证
    if (input.body.byteLength > session.chunkSize)
      throw contractError('MEDIA_INVALID', { detail: '这一片超过了约定大小' })
    if (input.offset + input.body.byteLength > Number(session.size))
      throw contractError('MEDIA_INVALID', { detail: '这一片超出了文件大小' })
    const index = input.offset / session.chunkSize
    await this.#storage.put(mediaUploadPartKey(actor.tenantId, session.id, index), input.body, {
      contentType: 'application/octet-stream',
    })
    // 先写对象再前进游标：两片同时到（同一标签页重试）时只有一片能把 received 从 offset 往前推
    const [updated] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .update(mediaUploadSessions)
        .set({
          received: sql`${mediaUploadSessions.received} + ${input.body.byteLength}`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(mediaUploadSessions.id, session.id),
            eq(mediaUploadSessions.received, input.offset),
            eq(mediaUploadSessions.status, 'uploading'),
          ),
        )
        .returning({ received: mediaUploadSessions.received }),
    )
    if (!updated) {
      const fresh = await this.#byId(actor, input.uploadId)
      throw contractError('MEDIA_UPLOAD_CONFLICT', { received: Number(fresh?.received ?? 0) })
    }
    return { received: Number(updated.received), size: Number(session.size) }
  }

  /** 逐片流式读出来（带哈希与字节数），写完临时文件后交给探测与入库 */
  async #assemble(
    actor: ContentActor,
    session: MediaUploadSessionRow,
    path: string,
  ): Promise<{ sha256: string; byteSize: number }> {
    const hash = createHash('sha256')
    let byteSize = 0
    const chunks = partCount(Number(session.received), session.chunkSize)
    const storage = this.#storage
    async function* parts() {
      for (let index = 0; index < chunks; index += 1) {
        const part = await storage.get(mediaUploadPartKey(actor.tenantId, session.id, index))
        if (!part) throw new Error(`第 ${index + 1} 片不见了`)
        hash.update(part.body)
        byteSize += part.body.byteLength
        yield part.body
      }
    }
    await pipeline(parts(), createWriteStream(path))
    return { sha256: hash.digest('hex'), byteSize }
  }

  /** 收尾：核对大小与哈希 → 探测 → 入库 → 立即返回（缩略图后台生成） */
  async complete(actor: ContentActor, uploadId: string): Promise<Media> {
    const session = await this.#byId(actor, uploadId)
    if (!session || session.status === 'expired' || session.expiresAt.getTime() <= Date.now())
      throw contractError('MEDIA_UPLOAD_NOT_FOUND')
    await this.#content.project(actor, session.projectId)
    if (session.status === 'done') {
      // 大文件传的是指纹不是内容哈希：没法按内容找回已入库的那条（与 sha256 为空时同口径）
      if (!session.sha256 || isFingerprint(session.sha256))
        throw contractError('MEDIA_UPLOAD_NOT_FOUND')
      const found = await this.#media.lookup(actor, {
        projectId: session.projectId,
        sha256: session.sha256,
      })
      if (found.media) return found.media
      throw contractError('MEDIA_UPLOAD_NOT_FOUND')
    }
    if (Number(session.received) !== Number(session.size))
      throw contractError('MEDIA_UPLOAD_INCOMPLETE', {
        received: Number(session.received),
        size: Number(session.size),
      })

    const dir = await mkdtemp(join(tmpdir(), 'zj-upload-'))
    const path = join(dir, 'upload')
    try {
      const assembled = await this.#assemble(actor, session, path)
      if (assembled.byteSize !== Number(session.size))
        throw contractError('MEDIA_UPLOAD_INCOMPLETE', {
          received: assembled.byteSize,
          size: Number(session.size),
        })
      // 内容哈希会话照旧核对；大文件会话里存的是抽样指纹，不参与内容比对（大小已核过）
      if (session.sha256 && !isFingerprint(session.sha256) && assembled.sha256 !== session.sha256)
        throw contractError('MEDIA_HASH_MISMATCH', {
          expected: session.sha256,
          actual: assembled.sha256,
        })
      const probeStarted = performance.now()
      const probe = await this.#media.probeFile(path, session.name)
      recordTimingMark('probe', performance.now() - probeStarted)

      // 别的项目/别人已经传过同样内容：直接复用，不再存一份
      const existing = await this.#media.lookup(actor, {
        projectId: session.projectId,
        sha256: assembled.sha256,
      })
      if (existing.media) {
        await this.#finish(actor, session)
        return existing.media
      }

      const storeStarted = performance.now()
      const key = assetKey(actor.tenantId, assembled.sha256, probe.ext)
      const head = await this.#storage.head(key)
      if (!head?.byteSize || head.byteSize !== assembled.byteSize) {
        if (this.#storage.putStream) {
          await this.#storage.putStream(key, createReadStream(path), {
            contentType: probe.contentType,
          })
        } else {
          await this.#storage.put(key, new Uint8Array(await readFile(path)), {
            contentType: probe.contentType,
          })
        }
      }
      const assetId = await recordAsset(this.#db, actor.tenantId, {
        sha256: assembled.sha256,
        storageKey: key,
        contentType: probe.contentType,
        byteSize: assembled.byteSize,
        name: session.name,
      })
      recordTimingMark('store', performance.now() - storeStarted)

      const row = await withTenant(this.#db, actor.tenantId, async (tx) => {
        const inserted = await tx
          .insert(mediaAssets)
          .values({
            tenantId: actor.tenantId,
            projectId: session.projectId,
            kind: probe.kind,
            assetId,
            sha256: assembled.sha256,
            title: (session.title || session.name.replace(/\.[^.]+$/, '')).slice(0, 100),
            tags: session.tags,
            width: probe.width,
            height: probe.height,
            durationMs: probe.durationMs,
            videoCodec: probe.videoCodec,
            audioCodec: probe.audioCodec,
            needsHevc: probe.videoCodec === 'hevc' || probe.videoCodec === 'h265',
            // 缩略图不在响应里等：先入库，后台 media-derive 队列出图
            deriveStatus: probe.kind === 'audio' ? 'none' : 'pending',
            transcodeStatus: needsTranscode(probe) ? 'pending' : 'none',
            createdBy: actor.userId,
          })
          .returning()
        const saved = inserted[0]
        if (!saved) throw new Error('媒体入库失败')
        await appendAudit(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: 'media.uploaded',
          targetType: 'media',
          targetId: saved.id,
          targetLabel: session.name.slice(0, 100),
          after: { byteSize: assembled.byteSize, sha256: assembled.sha256, chunks: true },
          ...(actor.traceId ? { traceId: actor.traceId } : {}),
        })
        return saved
      })
      const mediaId = row.id
      const enqueueStarted = performance.now()
      if (needsTranscode(probe)) await this.#media.scheduleTranscode(actor.tenantId, mediaId)
      if (probe.kind !== 'audio') await this.#media.scheduleDerive(actor.tenantId, mediaId)
      recordTimingMark('enqueue', performance.now() - enqueueStarted)
      await this.#finish(actor, session)
      return this.#media.one(actor, mediaId)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  /** 会话收尾：标 done，删掉分片对象（失败不影响结果，过期清理会兜底） */
  async #finish(actor: ContentActor, session: MediaUploadSessionRow) {
    await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .update(mediaUploadSessions)
        .set({ status: 'done', updatedAt: new Date() })
        .where(eq(mediaUploadSessions.id, session.id)),
    )
    const count = partCount(Number(session.received), session.chunkSize)
    for (let index = 0; index < count; index += 1)
      await this.#storage
        .delete(mediaUploadPartKey(actor.tenantId, session.id, index))
        .catch(() => {})
  }
}

/** 分片 PUT：会话鉴权 + 权限点 + 项目范围（与 oRPC 的三道闸同口径），请求体是原始字节 */
export function registerMediaUploads(
  app: FastifyInstance,
  deps: {
    service: MediaUploads
    resolvePrincipal: (request: FastifyRequest) => Promise<Principal | null>
  },
) {
  app.register(async (scope) => {
    scope.addContentTypeParser(
      '*',
      { parseAs: 'buffer', bodyLimit: MEDIA_UPLOAD_BODY_LIMIT },
      (_request, body, done) => done(null, body),
    )
    scope.put<{ Params: { uploadId: string }; Querystring: { offset?: string } }>(
      MEDIA_UPLOAD_PATH,
      { logLevel: 'warn', bodyLimit: MEDIA_UPLOAD_BODY_LIMIT },
      async (request, reply) => {
        const principal = await deps.resolvePrincipal(request)
        if (!principal)
          return reply.code(401).send({ code: 'UNAUTHENTICATED', status: 401, message: '请先登录' })
        if (principal.previewRoleKey)
          return reply
            .code(403)
            .send({ code: 'READ_ONLY_PREVIEW', status: 403, message: '角色预览期间不能上传' })
        if (!principal.permissions.has('media.asset.upload'))
          return reply
            .code(403)
            .send({ code: 'PERMISSION_DENIED', status: 403, message: '没有上传素材的权限' })
        const offset = Number(request.query.offset ?? 0)
        if (!Number.isSafeInteger(offset) || offset < 0)
          return reply
            .code(422)
            .send({ code: 'VALIDATION_FAILED', status: 422, message: 'offset 要是非负整数' })
        const body = request.body
        try {
          const result = await deps.service.appendPart(
            {
              tenantId: principal.tenantId,
              userId: principal.userId,
              scope: {
                ...principal.dataScope,
                userId: principal.userId,
              },
              ip: request.ip,
              userAgent: request.headers['user-agent'],
              traceId: request.id,
            },
            {
              uploadId: request.params.uploadId,
              offset,
              body: new Uint8Array(body instanceof Buffer ? body : Buffer.alloc(0)),
            },
          )
          return reply.code(200).send(result)
        } catch (error) {
          const known = error as {
            status?: number
            code?: string
            message?: string
            data?: unknown
          }
          return reply.code(known.status ?? 500).send({
            code: known.code ?? 'INTERNAL_ERROR',
            status: known.status ?? 500,
            message: known.message ?? '上传失败',
            ...(known.data === undefined ? {} : { data: known.data }),
          })
        }
      },
    )
  })
}
