import { createHash, randomBytes } from 'node:crypto'
import { createDatabase, createPool, purgeExpiredMediaUploads } from '@zhijing/db'
import { createTestDatabase, hasTestDatabase, type TestDatabase } from '@zhijing/db/testing'
import { MemoryObjectStorage } from '@zhijing/storage'
import pg from 'pg'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ContentActor } from '../src/modules/content/texts.pg.js'
import { ContentService } from '../src/modules/content/texts.pg.js'
import { MediaLibrary } from '../src/modules/media/library.pg.js'
import { MediaUploads, partCount, sessionExpiry } from '../src/modules/media/uploads.pg.js'
import { PgProjectRepository } from '../src/modules/project/repository.pg.js'

const TENANT = '019a5d00-0000-7000-8000-0000000000e1'
const OTHER_TENANT = '019a5d00-0000-7000-8000-0000000000e2'
/** 大文件抽样指纹：前 16 位是固定标记，其余是抽样摘要（格式与内容哈希一样是 64 位 hex） */
const fingerprint = (digit: string) => `f19e7d2c4b8a6035${digit.repeat(48)}`
/** 片大小调成 512 字节：单测不必造十几 MB 的样本，分片逻辑与 8 MB 完全一致 */
const CHUNK = 512

/** 记录「单次读写过的最大字节数」的存储：分片上传的峰值内存必须停在一片这个量级 */
class MeasuringStorage extends MemoryObjectStorage {
  maxBuffered = 0

  override async put(key: string, body: Uint8Array, options: { contentType: string }) {
    this.maxBuffered = Math.max(this.maxBuffered, body.byteLength)
    return super.put(key, body, options)
  }

  override async get(key: string) {
    const object = await super.get(key)
    if (object) this.maxBuffered = Math.max(this.maxBuffered, object.body.byteLength)
    return object
  }
}

/** 带噪点的图：纯色 JPEG 会被压到几百字节，噪点保证样本比一片大（几千字节） */
async function sampleImage(width = 200, height = 200): Promise<Uint8Array> {
  const raw = randomBytes(width * height * 3)
  const buffer = await sharp(raw, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 85 })
    .toBuffer()
  return new Uint8Array(buffer)
}

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

describe.skipIf(!hasTestDatabase())('分片上传（B4-1）', () => {
  let database: TestDatabase
  let admin: pg.Client
  let pool: pg.Pool
  let relay: pg.Pool
  let storage: MeasuringStorage
  let media: MediaLibrary
  let uploads: MediaUploads
  let actor: ContentActor
  const ids = {} as Record<'project' | 'otherProject', string>

  beforeAll(async () => {
    database = await createTestDatabase({ prefix: 'media_upload' })
    admin = new pg.Client({ connectionString: database.adminUrl })
    await admin.connect()
    await admin.query('insert into tenants (id, name, slug) values ($1, $2, $3), ($4, $5, $6)', [
      TENANT,
      'e1',
      'e1',
      OTHER_TENANT,
      'e2',
      'e2',
    ])
    const makeProject = async (name: string, code: string) =>
      (
        await admin.query<{ id: string }>(
          `insert into projects (tenant_id, name, code, status, kind, languages)
           values ($1, $2, $3, 'active', 'park', '{zh-Hans}') returning id`,
          [TENANT, name, code],
        )
      ).rows[0]?.id as string
    ids.project = await makeProject('分片上传园区', 'UP')
    ids.otherProject = await makeProject('另一个园区', 'UP2')
    const userId = (
      await admin.query<{ id: string }>(
        `insert into users (email, display_name) values ('uploader@example.com', '上传测试') returning id`,
      )
    ).rows[0]?.id as string
    actor = {
      tenantId: TENANT,
      userId,
      scope: { kind: 'all', projectIds: [], regions: [], userId },
    }

    pool = createPool({ url: database.appUrl })
    relay = createPool({ url: database.relayUrl })
    const db = createDatabase(pool)
    const projects = new PgProjectRepository(db)
    const content = new ContentService({ db, projects })
    storage = new MeasuringStorage()
    media = new MediaLibrary({ db, storage, content })
    uploads = new MediaUploads({ db, storage, content, media, chunkSize: CHUNK })
  }, 120_000)

  afterAll(async () => {
    // 先关连接再删库：否则 DROP DATABASE ... FORCE 会掐断存活连接，报一堆 unhandled error
    await pool?.end().catch(() => {})
    await relay?.end().catch(() => {})
    await admin?.end()
    await database?.drop()
  }, 60_000)

  async function startFor(bytes: Uint8Array, name = 'photo.jpg', projectId = ids.project) {
    return uploads.start(actor, {
      projectId,
      name,
      size: bytes.byteLength,
      contentType: 'image/jpeg',
      sha256: sha(bytes),
    })
  }

  async function sendAll(session: { uploadId: string; received: number }, bytes: Uint8Array) {
    let offset = session.received
    while (offset < bytes.byteLength) {
      const slice = bytes.subarray(offset, Math.min(offset + CHUNK, bytes.byteLength))
      const result = await uploads.appendPart(actor, {
        uploadId: session.uploadId,
        offset,
        body: slice,
      })
      offset = result.received
    }
    return offset
  }

  it('多片传完 → 入库 → 派生三档 WebP → 会话收尾', async () => {
    const bytes = await sampleImage(400, 300)
    const session = await startFor(bytes)
    expect(session.received).toBe(0)
    expect(session.chunkSize).toBe(CHUNK)
    expect(partCount(bytes.byteLength, CHUNK)).toBeGreaterThan(1)
    const total = await sendAll(session, bytes)
    expect(total).toBe(bytes.byteLength)

    const uploaded = await uploads.complete(actor, session.uploadId)
    expect(uploaded.kind).toBe('image')
    expect(uploaded.sha256).toBe(sha(bytes))
    expect(uploaded.byteSize).toBe(bytes.byteLength)
    expect(uploaded.derive?.status).toBe('pending')
    // 上传完成立即返回：此时还没有缩略图
    expect(uploaded.variants).toHaveLength(0)
    // 峰值缓冲：分片上传任何一次读写都不超过一片（8 MB 制的这个量级）
    expect(storage.maxBuffered).toBeLessThanOrEqual(CHUNK)

    const result = await media.deriveMedia(TENANT, uploaded.id)
    expect(result).toBe('ready')
    const derived = await media.get(actor, uploaded.id)
    expect(derived.derive?.status).toBe('ready')
    expect(derived.variants.map((v) => v.width)).toEqual([320, 400])
    expect(derived.variants.every((v) => v.format === 'webp')).toBe(true)
    expect(derived.thumbAssetId).toBeTruthy()

    // 分片对象已清掉，会话标 done
    const sessionRow = await admin.query<{ status: string }>(
      'select status from media_upload_sessions where id = $1',
      [session.uploadId],
    )
    expect(sessionRow.rows[0]?.status).toBe('done')
    expect(await storage.head(`media-uploads/${TENANT}/${session.uploadId}/0.part`)).toBeNull()
  })

  it('同一文件再来一次：秒传命中，不再收字节', async () => {
    const bytes = await sampleImage(300, 220)
    const first = await startFor(bytes)
    await sendAll(first, bytes)
    const uploaded = await uploads.complete(actor, first.uploadId)

    const found = await media.lookup(actor, { projectId: ids.project, sha256: sha(bytes) })
    expect(found.hit).toBe(true)
    expect(found.media?.id).toBe(uploaded.id)

    // 再开一个会话把同样的文件传完，也只会返回已有那条（不重复入库）
    const again = await startFor(bytes)
    await sendAll(again, bytes)
    const repeated = await uploads.complete(actor, again.uploadId)
    expect(repeated.id).toBe(uploaded.id)
  })

  it('offset 不对返回 409 与已收到的字节数；按它续传就能接着传', async () => {
    const bytes = await sampleImage(360, 260)
    const session = await startFor(bytes)
    await uploads.appendPart(actor, {
      uploadId: session.uploadId,
      offset: 0,
      body: bytes.subarray(0, CHUNK),
    })

    await expect(
      uploads.appendPart(actor, {
        uploadId: session.uploadId,
        offset: CHUNK * 2,
        body: bytes.subarray(CHUNK * 2, CHUNK * 3),
      }),
    ).rejects.toMatchObject({ code: 'MEDIA_UPLOAD_CONFLICT', data: { received: CHUNK } })

    const rest = await sendAll({ uploadId: session.uploadId, received: CHUNK }, bytes)
    expect(rest).toBe(bytes.byteLength)
    const media1 = await uploads.complete(actor, session.uploadId)
    expect(media1.byteSize).toBe(bytes.byteLength)
  })

  it('一片超过约定大小直接拒绝（单请求内存上限靠它保证）', async () => {
    const bytes = await sampleImage(300, 200)
    const session = await startFor(bytes)
    await expect(
      uploads.appendPart(actor, {
        uploadId: session.uploadId,
        offset: 0,
        body: bytes.subarray(0, CHUNK * 2),
      }),
    ).rejects.toMatchObject({ code: 'MEDIA_INVALID' })
  })

  it('哈希不符与没传完都拒绝，并给出人话原因', async () => {
    const bytes = await sampleImage(320, 240)
    const session = await startFor(bytes)
    await uploads.appendPart(actor, {
      uploadId: session.uploadId,
      offset: 0,
      body: bytes.subarray(0, CHUNK),
    })
    await expect(uploads.complete(actor, session.uploadId)).rejects.toMatchObject({
      code: 'MEDIA_UPLOAD_INCOMPLETE',
      data: { received: CHUNK, size: bytes.byteLength },
    })

    const doctored = await startFor(bytes, 'doctored.jpg')
    await admin.query(`update media_upload_sessions set sha256 = $2 where id = $1`, [
      doctored.uploadId,
      'f'.repeat(64),
    ])
    await sendAll(doctored, bytes)
    await expect(uploads.complete(actor, doctored.uploadId)).rejects.toMatchObject({
      code: 'MEDIA_HASH_MISMATCH',
    })
  })

  it('大文件按抽样指纹找回会话，收尾不比对内容哈希', async () => {
    const bytes = await sampleImage(340, 240)
    const start = (value: string, name = 'big-walk.mp4') =>
      uploads.start(actor, {
        projectId: ids.project,
        name,
        size: bytes.byteLength,
        contentType: 'image/jpeg',
        sha256: value,
      })
    const first = await start(fingerprint('a'))
    expect(first.received).toBe(0)
    await uploads.appendPart(actor, {
      uploadId: first.uploadId,
      offset: 0,
      body: bytes.subarray(0, CHUNK),
    })
    // 刷新后前端只拿指纹来问：同项目、同指纹、同大小、同文件名 → 还是那一条会话，received 还在
    const again = await start(fingerprint('a'))
    expect(again.uploadId).toBe(first.uploadId)
    expect(again.received).toBe(CHUNK)

    await sendAll({ uploadId: first.uploadId, received: CHUNK }, bytes)
    const uploaded = await uploads.complete(actor, first.uploadId)
    expect(uploaded.sha256).toBe(sha(bytes))
    expect(uploaded.byteSize).toBe(bytes.byteLength)
    // 会话里留的是指纹，不是内容哈希：收尾跳过内容比对，大小与探测照旧
    const row = await admin.query<{ sha256: string; status: string }>(
      'select sha256, status from media_upload_sessions where id = $1',
      [first.uploadId],
    )
    expect(row.rows[0]?.sha256).toBe(fingerprint('a'))
    expect(row.rows[0]?.status).toBe('done')

    // 指纹不同（另一个文件）→ 另开一条会话，不串到上面那条
    const other = await start(fingerprint('b'), 'big-walk-other.mp4')
    expect(other.uploadId).not.toBe(first.uploadId)
    expect(other.received).toBe(0)
  })

  it('过期但还没清理的会话：再开同一文件时让位，新会话从 0 开始', async () => {
    const bytes = await sampleImage(310, 210)
    const start = () =>
      uploads.start(actor, {
        projectId: ids.project,
        name: 'expired-big.mp4',
        size: bytes.byteLength,
        contentType: 'image/jpeg',
        sha256: fingerprint('c'),
      })
    const stale = await start()
    await uploads.appendPart(actor, {
      uploadId: stale.uploadId,
      offset: 0,
      body: bytes.subarray(0, CHUNK),
    })
    await admin.query('update media_upload_sessions set expires_at = $2 where id = $1', [
      stale.uploadId,
      new Date(Date.now() - 1000),
    ])

    const fresh = await start()
    expect(fresh.uploadId).not.toBe(stale.uploadId)
    expect(fresh.received).toBe(0)

    const old = await admin.query<{ status: string }>(
      'select status from media_upload_sessions where id = $1',
      [stale.uploadId],
    )
    expect(old.rows[0]?.status).toBe('expired')
    await expect(
      uploads.appendPart(actor, {
        uploadId: stale.uploadId,
        offset: CHUNK,
        body: bytes.subarray(CHUNK, CHUNK * 2),
      }),
    ).rejects.toMatchObject({ code: 'MEDIA_UPLOAD_NOT_FOUND' })

    // 新会话能正常传完入库
    await sendAll(fresh, bytes)
    const uploaded = await uploads.complete(actor, fresh.uploadId)
    expect(uploaded.byteSize).toBe(bytes.byteLength)
  })

  it('两个会话同时传，互不干扰；会话过期后清理连行带分片', async () => {
    const a = await sampleImage(320, 240)
    const b = await sampleImage(340, 250)
    const [sessionA, sessionB] = await Promise.all([startFor(a, 'a.jpg'), startFor(b, 'b.jpg')])
    await Promise.all([sendAll(sessionA, a), sendAll(sessionB, b)])
    const [mediaA, mediaB] = await Promise.all([
      uploads.complete(actor, sessionA.uploadId),
      uploads.complete(actor, sessionB.uploadId),
    ])
    expect(mediaA.sha256).not.toBe(mediaB.sha256)

    // 造一条过期会话：行过期后由维护任务删除，调用方按返回的清分片
    const stale = await startFor(await sampleImage(210, 160), 'stale.jpg')
    await storage.put(`media-uploads/${TENANT}/${stale.uploadId}/0.part`, new Uint8Array([1]), {
      contentType: 'application/octet-stream',
    })
    await admin.query('update media_upload_sessions set expires_at = $2 where id = $1', [
      stale.uploadId,
      new Date(Date.now() - 1000),
    ])
    const purged = await purgeExpiredMediaUploads(relay)
    expect(purged.some((row) => row.uploadId === stale.uploadId)).toBe(true)
    await storage.delete(`media-uploads/${TENANT}/${stale.uploadId}/0.part`)
    const gone = await admin.query('select 1 from media_upload_sessions where id = $1', [
      stale.uploadId,
    ])
    expect(gone.rowCount).toBe(0)
  })

  it('项目范围与租户隔离：别的项目/别的租户看不到也不能续传', async () => {
    const bytes = await sampleImage(330, 250)
    const session = await startFor(bytes)
    const stranger: ContentActor = { ...actor, tenantId: OTHER_TENANT }
    await expect(
      uploads.appendPart(stranger, {
        uploadId: session.uploadId,
        offset: 0,
        body: bytes.subarray(0, CHUNK),
      }),
    ).rejects.toMatchObject({ code: 'MEDIA_UPLOAD_NOT_FOUND' })

    // 有「仅自己创建的」数据范围时，别的项目的项目范围把它挡在外面
    const scoped: ContentActor = {
      ...actor,
      scope: {
        kind: 'projects',
        projectIds: [ids.otherProject],
        regions: [],
        userId: actor.userId ?? '',
      },
    }
    await expect(
      uploads.start(scoped, {
        projectId: ids.project,
        name: 'x.jpg',
        size: bytes.byteLength,
        contentType: 'image/jpeg',
      }),
    ).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' })
  })

  it('会话到期时间 24 小时', async () => {
    const now = new Date('2026-11-13T00:00:00Z')
    expect(sessionExpiry(now).toISOString()).toBe('2026-11-14T00:00:00.000Z')
  })
})
