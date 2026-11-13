/**
 * 媒体库（M2 I4）：图片 / 视频 / 音频入库（项目内按 SHA-256 去重）、多尺寸 WebP 缩略图、
 * 视频 ffprobe 元数据（时长、尺寸、编码，标出 H.265）与封面帧、标签与搜索、引用处、替换不改引用、关联到点位。
 *
 * B4-1 起：整份上传走 uploads.pg.ts（分片 + 秒传），这里保留 media.upload（脚本与老调用）并同步出图；
 * 分片上传入库后缩略图由 media-derive 队列异步生成（derive_status 记录进度），一次解码出三档 WebP。
 */
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type Media,
  POI_MEDIA_DEFAULT_IMAGE_MS,
  type PoiMediaItem,
  type PoiMediaState,
  type PoiPlayback,
} from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import {
  and,
  appendToOutbox,
  assets,
  type Database,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  type MediaAssetRow,
  type MediaVariantValue,
  mediaAssets,
  poiMedia,
  poiPlayback,
  pois,
  sql,
  type Transaction,
  withTenant,
} from '@zhijing/db'
import type { ObjectStorage } from '@zhijing/storage'
import sharp from 'sharp'
import { appendAudit } from '../../auth/access.js'
import { contractError } from '../../auth/errors.js'
import { buildEvent } from '../../events.js'
import { storeAsset } from '../content/store.js'
import type { ContentActor, ContentService } from '../content/texts.pg.js'
import { mediaUsages } from '../customize/usages.pg.js'
import { MAX_IMAGE_PIXELS, renderWebpVariants } from './derive.js'

/** 缩略图派生：一次解码出 320/960/1920 三档 WebP（不含 AVIF，后台与内容包都只用 WebP） */
export { MAX_IMAGE_PIXELS, THUMB_WIDTHS, variantWidths } from './derive.js'

const IMAGE_TYPES: Record<string, [string, string]> = {
  jpeg: ['image/jpeg', '.jpg'],
  png: ['image/png', '.png'],
  webp: ['image/webp', '.webp'],
  heif: ['image/avif', '.avif'],
  gif: ['image/gif', '.gif'],
}

function run(cmd: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let err = ''
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.on('data', (d: Buffer) => {
      err = (err + d.toString()).slice(-2000)
    })
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(err.slice(-300))),
    )
  })
}

/** ffmpeg 跑转码，-progress pipe:1 每行 key=value，out_time_us 是已处理到的时长（微秒） */
function runWithProgress(args: string[], onTime: (ms: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let err = ''
    let buf = ''
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString()
      const lines = buf.split('\n')
      buf = lines.pop() ?? ''
      for (const line of lines) {
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(line)
        if (m) onTime(Math.round(Number(m[1]) / 1000))
      }
    })
    child.stderr.on('data', (d: Buffer) => {
      err = (err + d.toString()).slice(-2000)
    })
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.slice(-300)))))
  })
}

/**
 * 终端只保证硬解 H.264 ≤ 1080p（长边 1920、短边 1080）的 MP4。别的（H.265、4K、webm、mov 里的 ProRes……）都要转。
 */
export function needsTranscode(probe: {
  kind: string
  contentType: string
  width: number | null
  height: number | null
  videoCodec: string | null
}) {
  if (probe.kind !== 'video') return false
  const long = Math.max(probe.width ?? 0, probe.height ?? 0)
  const short = Math.min(probe.width ?? 0, probe.height ?? 0)
  return (
    probe.videoCodec !== 'h264' || probe.contentType !== 'video/mp4' || long > 1920 || short > 1080
  )
}

/** 转码目标框：横的 1920×1080、竖的 1080×1920，只缩不放，宽高取偶数 */
export function transcodeArgs(input: string, output: string, portrait: boolean) {
  const [w, h] = portrait ? [1080, 1920] : [1920, 1080]
  return [
    '-hide_banner',
    '-y',
    '-i',
    input,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-vf',
    `scale=w='min(${w},iw)':h='min(${h},ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-profile:v',
    'high',
    '-level',
    '4.1',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-nostats',
    output,
  ]
}

const DEFAULT_PLAYBACK: Omit<PoiPlayback, 'version'> = {
  advance: 'auto',
  imageMs: POI_MEDIA_DEFAULT_IMAGE_MS,
  narration: 'pause_narration',
}

interface Probe {
  kind: 'image' | 'video' | 'audio'
  contentType: string
  ext: string
  width: number | null
  height: number | null
  durationMs: number | null
  videoCodec: string | null
  audioCodec: string | null
}

export class MediaLibrary {
  readonly #db: Database
  readonly #storage: ObjectStorage
  readonly #content: ContentService
  /**
   * 视频转码入队（server.ts 接到 pg-boss 的 media-transcode 队列）。没接时在本进程后台直接转（开发、测试）。
   */
  enqueueTranscode?: (job: { tenantId: string; mediaId: string }) => Promise<void>
  /**
   * 缩略图派生入队（server.ts 接到 pg-boss 的 media-derive 队列）。没接时在本进程后台直接出图（开发、测试）。
   */
  enqueueDerive?: (job: { tenantId: string; mediaId: string }) => Promise<void>

  constructor(deps: { db: Database; storage: ObjectStorage; content: ContentService }) {
    this.#db = deps.db
    this.#storage = deps.storage
    this.#content = deps.content
  }

  /**
   * 读原对象：刚写完就入队时，个别驱动/机器上会出现「队列已经取到任务、对象还没可见」的一瞬，
   * 这里给它 3 次共约 0.75 秒的宽限，避免把一次正常的抢跑记成「原文件不见了」。
   */
  async #readObject(key: string) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const object = await this.#storage.get(key)
      if (object) return object
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 250))
    }
    return null
  }

  async #scheduleDerive(tenantId: string, mediaId: string) {
    if (this.enqueueDerive) {
      await this.enqueueDerive({ tenantId, mediaId })
      return
    }
    setImmediate(() => {
      this.deriveMedia(tenantId, mediaId).catch(() => {})
    })
  }

  async #scheduleTranscode(tenantId: string, mediaId: string) {
    if (this.enqueueTranscode) {
      await this.enqueueTranscode({ tenantId, mediaId })
      return
    }
    setImmediate(() => {
      this.transcode(tenantId, mediaId).catch(() => {})
    })
  }

  /**
   * 把一条视频转成 H.264 1080p MP4（队列 worker 调用）。进度大约每秒写一次库，后台面板轮询显示。
   * 失败记原因（给人看的），终端仍用原文件；不抛出（重试也是同样的结果）。
   */
  async transcode(tenantId: string, mediaId: string): Promise<'ready' | 'failed' | 'skipped'> {
    const [row] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ media: mediaAssets, key: assets.storageKey, contentType: assets.contentType })
        .from(mediaAssets)
        .innerJoin(assets, eq(assets.id, mediaAssets.assetId))
        .where(and(eq(mediaAssets.id, mediaId), isNull(mediaAssets.deletedAt))),
    )
    if (!row || !['pending', 'running', 'failed'].includes(row.media.transcodeStatus))
      return 'skipped'
    const assetId = row.media.assetId
    const set = (values: Partial<typeof mediaAssets.$inferInsert>) =>
      withTenant(this.#db, tenantId, (tx) =>
        tx
          .update(mediaAssets)
          .set(values)
          .where(and(eq(mediaAssets.id, mediaId), eq(mediaAssets.assetId, assetId))),
      )
    await set({ transcodeStatus: 'running', transcodeProgress: 0, transcodeError: null })
    const dir = await mkdtemp(join(tmpdir(), 'zj-transcode-'))
    try {
      const object = await this.#readObject(row.key)
      if (!object) throw new Error('原文件不见了')
      const input = join(dir, 'in')
      const output = join(dir, 'out.mp4')
      await writeFile(input, object.body)
      const total = row.media.durationMs ?? 0
      let last = 0
      let pending: Promise<unknown> = Promise.resolve()
      await runWithProgress(
        transcodeArgs(input, output, (row.media.height ?? 0) > (row.media.width ?? 0)),
        (ms) => {
          if (!total || Date.now() - last < 1000) return
          last = Date.now()
          const progress = Math.max(1, Math.min(99, Math.floor((ms / total) * 100)))
          pending = pending.then(() => set({ transcodeProgress: progress })).catch(() => {})
        },
      )
      await pending
      const bytes = new Uint8Array(await readFile(output))
      const stored = await storeAsset(
        this.#db,
        this.#storage,
        tenantId,
        bytes,
        'video/mp4',
        '.mp4',
        'playback.mp4',
      )
      // 记转码后的规格：内容包与后台显示的宽高都应是终端实际播放的那份（4K 转完是 1920×1080，不是原尺寸）
      const out = await this.#probe(bytes, 'playback.mp4')
      await set({
        transcodeStatus: 'ready',
        transcodeProgress: 100,
        playbackAssetId: stored.id,
        ...(out.kind === 'video'
          ? {
              width: out.width,
              height: out.height,
              videoCodec: out.videoCodec,
              audioCodec: out.audioCodec,
              needsHevc: out.videoCodec === 'hevc',
              durationMs: out.durationMs ?? row.media.durationMs,
            }
          : {}),
      })
      return 'ready'
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      await set({
        transcodeStatus: 'failed',
        transcodeError: `转码失败：${reason.split('\n').filter(Boolean).pop()?.slice(0, 120) ?? '未知原因'}`,
      })
      return 'failed'
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  async #probe(source: Uint8Array | string, name: string): Promise<Probe> {
    try {
      const meta = await sharp(source, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata()
      const type = meta.format ? IMAGE_TYPES[meta.format] : undefined
      if (type && meta.width && meta.height)
        return {
          kind: 'image',
          contentType: type[0],
          ext: type[1],
          width: meta.width,
          height: meta.height,
          durationMs: null,
          videoCodec: null,
          audioCodec: null,
        }
    } catch {
      // 不是图片，继续按音视频探测
    }
    const dir = typeof source === 'string' ? null : await mkdtemp(join(tmpdir(), 'zj-media-'))
    try {
      const path = typeof source === 'string' ? source : join(dir as string, 'in')
      if (typeof source !== 'string') await writeFile(path, source)
      const json = JSON.parse(
        (
          await run('ffprobe', [
            '-v',
            'error',
            '-show_streams',
            '-show_format',
            '-of',
            'json',
            path,
          ])
        ).toString(),
      ) as {
        streams?: {
          codec_type: string
          codec_name: string
          width?: number
          height?: number
          disposition?: { attached_pic?: number }
        }[]
        format?: { duration?: string; format_name?: string }
      }
      const video = json.streams?.find(
        (s) => s.codec_type === 'video' && !s.disposition?.attached_pic,
      )
      const audio = json.streams?.find((s) => s.codec_type === 'audio')
      const durationMs = json.format?.duration
        ? Math.round(Number(json.format.duration) * 1000)
        : null
      const fmt = json.format?.format_name ?? ''
      if (video) {
        const mp4 = fmt.includes('mp4') || fmt.includes('mov')
        return {
          kind: 'video',
          contentType: mp4 ? 'video/mp4' : fmt.includes('webm') ? 'video/webm' : 'video/mp4',
          ext: mp4 ? '.mp4' : fmt.includes('webm') ? '.webm' : '.mp4',
          width: video.width ?? null,
          height: video.height ?? null,
          durationMs,
          videoCodec: video.codec_name,
          audioCodec: audio?.codec_name ?? null,
        }
      }
      if (audio) {
        const map: Record<string, [string, string]> = {
          mp3: ['audio/mpeg', '.mp3'],
          ogg: ['audio/ogg', '.ogg'],
          wav: ['audio/wav', '.wav'],
          mov: ['audio/mp4', '.m4a'],
          flac: ['audio/flac', '.flac'],
        }
        const key = Object.keys(map).find((k) => fmt.includes(k))
        const [contentType, ext] = key ? (map[key] as [string, string]) : ['audio/mpeg', '.mp3']
        return {
          kind: 'audio',
          contentType,
          ext,
          width: null,
          height: null,
          durationMs,
          videoCodec: null,
          audioCodec: audio.codec_name,
        }
      }
    } catch {
      // 落到下面的统一报错
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true })
    }
    throw contractError('MEDIA_INVALID', { detail: `无法识别「${name.slice(0, 60)}」` })
  }

  /** 探测一个临时文件（分片上传用它：大视频不必整份读进内存）。图片走 sharp，其余走 ffprobe */
  async probeFile(path: string, name: string): Promise<Probe> {
    return this.#probe(path, name)
  }

  /** 探测一段字节（老上传接口与测试用） */
  async probeBytes(bytes: Uint8Array, name: string): Promise<Probe> {
    return this.#probe(bytes, name)
  }

  /** 图片：三档 WebP（一次解码）；视频：封面帧（WebP，1 秒处，短于 1 秒取首帧），再从封面缩三档 */
  async #derive(
    tenantId: string,
    bytes: Uint8Array,
    probe: Probe,
  ): Promise<{ variants: MediaVariantValue[]; posterAssetId: string | null }> {
    if (probe.kind === 'audio') return { variants: [], posterAssetId: null }
    let source = bytes
    let posterAssetId: string | null = null
    if (probe.kind === 'video') {
      const frame = await this.#posterFrame(bytes, probe.durationMs ?? 0)
      if (!frame) return { variants: [], posterAssetId: null }
      const poster = await sharp(frame).webp({ quality: 82 }).toBuffer()
      posterAssetId = (
        await storeAsset(
          this.#db,
          this.#storage,
          tenantId,
          poster,
          'image/webp',
          `.webp`,
          'poster.webp',
        )
      ).id
      source = new Uint8Array(poster)
    }
    const variants = await renderWebpVariants(source, async (data, width) => {
      const stored = await storeAsset(
        this.#db,
        this.#storage,
        tenantId,
        data,
        'image/webp',
        '.webp',
        `thumb-${width}.webp`,
      )
      return { assetId: stored.id }
    })
    return { variants, posterAssetId }
  }

  /** 视频封面帧：第 1 秒（不到 1.5 秒取首帧），解不出来返回 null（卡片用颜色占位，不挡上传） */
  async #posterFrame(bytes: Uint8Array, durationMs: number): Promise<Uint8Array | null> {
    const dir = await mkdtemp(join(tmpdir(), 'zj-poster-'))
    try {
      const input = join(dir, 'in')
      const out = join(dir, 'poster.png')
      await writeFile(input, bytes)
      const ss = durationMs > 1500 ? '1' : '0'
      await run('ffmpeg', ['-hide_banner', '-y', '-ss', ss, '-i', input, '-frames:v', '1', out])
      return new Uint8Array(await readFile(out))
    } catch {
      return null
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  async #toMedia(rows: MediaAssetRow[], tx?: Transaction): Promise<Media[]> {
    if (!rows.length) return []
    const run = async (t: Transaction) =>
      t
        .select({ id: assets.id, contentType: assets.contentType, byteSize: assets.byteSize })
        .from(assets)
        .where(
          inArray(
            assets.id,
            rows.map((r) => r.assetId),
          ),
        )
    const files = tx ? await run(tx) : await withTenant(this.#db, rows[0]?.tenantId as string, run)
    const byId = new Map(files.map((f) => [f.id, f]))
    return rows.map((r) => {
      const thumb = r.variants
        .filter((v) => v.format === 'webp')
        .sort((a, b) => a.width - b.width)[0]
      return {
        id: r.id,
        projectId: r.projectId,
        kind: r.kind as Media['kind'],
        title: r.title,
        tags: r.tags,
        assetId: r.assetId,
        contentType: byId.get(r.assetId)?.contentType ?? 'application/octet-stream',
        byteSize: byId.get(r.assetId)?.byteSize ?? 0,
        sha256: r.sha256,
        width: r.width,
        height: r.height,
        durationMs: r.durationMs,
        videoCodec: r.videoCodec,
        audioCodec: r.audioCodec,
        needsHevc: r.needsHevc,
        posterAssetId: r.posterAssetId,
        thumbAssetId: thumb?.assetId ?? r.posterAssetId ?? null,
        variants: r.variants,
        refCount: r.refCount,
        transcode: {
          status: r.transcodeStatus as Media['transcode']['status'],
          progress: r.transcodeProgress,
          error: r.transcodeError,
        },
        derive: {
          status: r.deriveStatus as NonNullable<Media['derive']>['status'],
          error: r.deriveError,
        },
        version: r.version,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      }
    })
  }

  async upload(
    actor: ContentActor,
    input: {
      projectId: string
      file: File
      title?: string | undefined
      tags?: string[] | undefined
    },
  ): Promise<Media> {
    await this.#content.project(actor, input.projectId)
    const bytes = new Uint8Array(await input.file.arrayBuffer())
    if (!bytes.byteLength) throw contractError('MEDIA_INVALID', { detail: '文件是空的' })
    const name = input.file.name || 'media'
    const probe = await this.#probe(bytes, name)
    const stored = await storeAsset(
      this.#db,
      this.#storage,
      actor.tenantId,
      bytes,
      probe.contentType,
      probe.ext,
      name,
    )
    const [dup] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.projectId, input.projectId),
            eq(mediaAssets.sha256, stored.sha256),
            isNull(mediaAssets.deletedAt),
          ),
        ),
    )
    if (dup) return (await this.#toMedia([dup]))[0] as Media
    const derived = await this.#derive(actor.tenantId, bytes, probe)
    const id = uuidv7()
    const [row] = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const inserted = await tx
        .insert(mediaAssets)
        .values({
          id,
          tenantId: actor.tenantId,
          projectId: input.projectId,
          kind: probe.kind,
          assetId: stored.id,
          sha256: stored.sha256,
          title: (input.title || name.replace(/\.[^.]+$/, '')).slice(0, 100),
          tags: [...new Set(input.tags ?? [])].slice(0, 20),
          width: probe.width,
          height: probe.height,
          durationMs: probe.durationMs,
          videoCodec: probe.videoCodec,
          audioCodec: probe.audioCodec,
          needsHevc: probe.videoCodec === 'hevc' || probe.videoCodec === 'h265',
          posterAssetId: derived.posterAssetId,
          variants: derived.variants,
          deriveStatus: probe.kind === 'audio' ? 'none' : 'ready',
          transcodeStatus: needsTranscode(probe) ? 'pending' : 'none',
          createdBy: actor.userId,
        })
        .returning()
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'media.uploaded',
        targetType: 'media',
        targetId: id,
        targetLabel: name.slice(0, 100),
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return inserted
    })
    if (needsTranscode(probe)) await this.#scheduleTranscode(actor.tenantId, id)
    return (await this.#toMedia([row as MediaAssetRow]))[0] as Media
  }

  /**
   * 秒传查询：这个项目里有没有同样内容（压缩后文件的 SHA-256）的素材。命中直接返回，一个字节都不用传。
   * 只认未删除的；哈希由前端算（>200MB 的视频跳过预压缩与哈希，直接走分片上传）。
   */
  async lookup(
    actor: ContentActor,
    input: { projectId: string; sha256: string },
  ): Promise<{ hit: boolean; media?: Media }> {
    await this.#content.project(actor, input.projectId)
    const [row] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.projectId, input.projectId),
            eq(mediaAssets.sha256, input.sha256),
            isNull(mediaAssets.deletedAt),
          ),
        ),
    )
    if (!row) return { hit: false }
    return { hit: true, media: (await this.#toMedia([row]))[0] as Media }
  }

  /** 分片上传入库后排队出缩略图（uploads.pg.ts 的 uploadComplete 调用） */
  async scheduleDerive(tenantId: string, mediaId: string) {
    await this.#scheduleDerive(tenantId, mediaId)
  }

  /** 分片上传入库后排队转码（视频规格不对时） */
  async scheduleTranscode(tenantId: string, mediaId: string) {
    await this.#scheduleTranscode(tenantId, mediaId)
  }

  /** 按 ID 取一条（不带引用处），给上传收尾等只要实体本身的地方用 */
  async one(actor: ContentActor, id: string): Promise<Media> {
    const row = await this.#row(actor, id)
    return (await this.#toMedia([row]))[0] as Media
  }

  /**
   * 缩略图派生（media-derive queue worker 调用）：读原图 → 三档 WebP → 写回 variants 与状态 → 发 media.asset.derived。
   * 失败记原因（给人看的），卡片显示「重试」；不抛出（重试也是同样的结果，等人重试）。
   */
  async deriveMedia(tenantId: string, mediaId: string): Promise<'ready' | 'failed' | 'skipped'> {
    const [row] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ media: mediaAssets, key: assets.storageKey })
        .from(mediaAssets)
        .innerJoin(assets, eq(assets.id, mediaAssets.assetId))
        .where(and(eq(mediaAssets.id, mediaId), isNull(mediaAssets.deletedAt))),
    )
    if (!row || !['pending', 'running', 'failed'].includes(row.media.deriveStatus)) return 'skipped'
    const assetId = row.media.assetId
    const set = (values: Partial<typeof mediaAssets.$inferInsert>) =>
      withTenant(this.#db, tenantId, async (tx) => {
        await tx
          .update(mediaAssets)
          .set(values)
          .where(and(eq(mediaAssets.id, mediaId), eq(mediaAssets.assetId, assetId)))
        await appendToOutbox(tx, [
          buildEvent('media.asset.derived', {
            tenantId,
            payload: {
              mediaId,
              projectId: row.media.projectId,
              status: values.deriveStatus === 'failed' ? 'failed' : 'ready',
              variants: (values.variants as MediaVariantValue[] | undefined)?.length ?? 0,
            },
          }),
        ])
      })
    await set({ deriveStatus: 'running', deriveError: null })
    try {
      const object = await this.#readObject(row.key)
      if (!object) throw new Error('原文件不见了')
      const derived = await this.#derive(tenantId, object.body, {
        kind: row.media.kind as Probe['kind'],
        contentType: 'application/octet-stream',
        ext: '',
        width: row.media.width,
        height: row.media.height,
        durationMs: row.media.durationMs,
        videoCodec: row.media.videoCodec,
        audioCodec: row.media.audioCodec,
      })
      await set({
        deriveStatus: 'ready',
        deriveError: null,
        variants: derived.variants,
        ...(derived.posterAssetId ? { posterAssetId: derived.posterAssetId } : {}),
      })
      return 'ready'
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      await set({
        deriveStatus: 'failed',
        deriveError: `缩略图生成失败：${reason.split('\n').filter(Boolean).pop()?.slice(0, 120) ?? '未知原因'}`,
      })
      return 'failed'
    }
  }

  /** 后台卡片上的「重试」：只把失败的重新排队，其他状态什么也不做 */
  async retryDerive(actor: ContentActor, id: string): Promise<Media> {
    const row = await this.#row(actor, id)
    if (row.deriveStatus !== 'failed') return (await this.#toMedia([row]))[0] as Media
    const [updated] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .update(mediaAssets)
        .set({ deriveStatus: 'pending', deriveError: null })
        .where(and(eq(mediaAssets.id, id), eq(mediaAssets.deriveStatus, 'failed')))
        .returning(),
    )
    await this.#scheduleDerive(actor.tenantId, id)
    return (await this.#toMedia([(updated ?? row) as MediaAssetRow]))[0] as Media
  }

  async list(
    actor: ContentActor,
    input: {
      projectId: string
      kind?: Media['kind'] | undefined
      tag?: string | undefined
      q?: string | undefined
      cursor?: string | undefined
      limit: number
    },
  ) {
    await this.#content.project(actor, input.projectId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const where = and(
        eq(mediaAssets.projectId, input.projectId),
        isNull(mediaAssets.deletedAt),
        input.kind ? eq(mediaAssets.kind, input.kind) : undefined,
        input.tag ? sql`${input.tag} = any(${mediaAssets.tags})` : undefined,
        input.q
          ? sql`${mediaAssets.title} ilike ${`%${input.q.replace(/[%_\\]/g, '\\$&')}%`}`
          : undefined,
        input.cursor ? lt(mediaAssets.id, input.cursor) : undefined,
      )
      const rows = await tx
        .select()
        .from(mediaAssets)
        .where(where)
        .orderBy(desc(mediaAssets.id))
        .limit(input.limit + 1)
      const page = rows.slice(0, input.limit)
      const tags = await tx.execute(sql`
        select t as tag, count(*)::int as count from media_assets, unnest(tags) as t
        where project_id = ${input.projectId} and deleted_at is null group by t order by count(*) desc, t limit 50`)
      return {
        items: await this.#toMedia(page, tx),
        nextCursor: rows.length > input.limit ? (page[page.length - 1]?.id ?? null) : null,
        tags: tags.rows as { tag: string; count: number }[],
      }
    })
  }

  async #row(actor: ContentActor, id: string) {
    const [row] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(mediaAssets)
        .where(and(eq(mediaAssets.id, id), isNull(mediaAssets.deletedAt))),
    )
    if (!row) throw contractError('MEDIA_NOT_FOUND')
    await this.#content.project(actor, row.projectId)
    return row
  }

  async get(actor: ContentActor, id: string) {
    const row = await this.#row(actor, id)
    const [refs, usages] = await withTenant(
      this.#db,
      actor.tenantId,
      async (tx) =>
        [
          await tx
            .select({ poiId: poiMedia.poiId, role: poiMedia.role, name: pois.name })
            .from(poiMedia)
            .innerJoin(pois, eq(pois.id, poiMedia.poiId))
            .where(and(eq(poiMedia.mediaId, id), isNull(pois.deletedAt))),
          await mediaUsages(tx, id),
        ] as const,
    )
    const [media] = await this.#toMedia([row])
    return {
      ...(media as Media),
      refs: refs.map((r) => ({ poiId: r.poiId, poiName: r.name.zh, role: r.role as 'cover' })),
      usages,
    }
  }

  async update(
    actor: ContentActor,
    input: {
      id: string
      expectedVersion: number
      title?: string | undefined
      tags?: string[] | undefined
    },
  ) {
    const row = await this.#row(actor, input.id)
    if (row.version !== input.expectedVersion)
      throw contractError('VERSION_CONFLICT', {
        currentVersion: row.version,
        updatedAt: row.updatedAt.toISOString(),
        updatedBy: null,
      })
    const [updated] = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [saved] = await tx
        .update(mediaAssets)
        .set({
          ...(input.title ? { title: input.title } : {}),
          ...(input.tags ? { tags: [...new Set(input.tags)] } : {}),
          version: row.version + 1,
        })
        .where(and(eq(mediaAssets.id, row.id), eq(mediaAssets.version, row.version)))
        .returning()
      if (saved)
        await appendAudit(tx, {
          tenantId: actor.tenantId,
          actorUserId: actor.userId,
          action: 'media.updated',
          targetType: 'media',
          targetId: row.id,
          targetLabel: saved.title,
          after: {
            ...(input.title ? { title: input.title } : {}),
            ...(input.tags ? { tags: [...new Set(input.tags)] } : {}),
          },
          ...(actor.traceId ? { traceId: actor.traceId } : {}),
        })
      return [saved]
    })
    if (!updated)
      throw contractError('VERSION_CONFLICT', {
        currentVersion: row.version + 1,
        updatedAt: new Date().toISOString(),
        updatedBy: null,
      })
    return (await this.#toMedia([updated]))[0] as Media
  }

  /** 替换文件：类型须相同；媒体 ID 不变，引用处不用改 */
  async replace(actor: ContentActor, input: { id: string; file: File }) {
    const row = await this.#row(actor, input.id)
    const bytes = new Uint8Array(await input.file.arrayBuffer())
    const probe = await this.#probe(bytes, input.file.name || 'media')
    if (probe.kind !== row.kind)
      throw contractError('MEDIA_INVALID', {
        detail: `要换成同类型的文件（当前是${row.kind === 'image' ? '图片' : row.kind === 'video' ? '视频' : '音频'}）`,
      })
    const stored = await storeAsset(
      this.#db,
      this.#storage,
      actor.tenantId,
      bytes,
      probe.contentType,
      probe.ext,
      input.file.name || 'media',
    )
    const derived = await this.#derive(actor.tenantId, bytes, probe)
    const [updated] = await withTenant(this.#db, actor.tenantId, async (tx) => {
      const out = await tx
        .update(mediaAssets)
        .set({
          assetId: stored.id,
          sha256: stored.sha256,
          width: probe.width,
          height: probe.height,
          durationMs: probe.durationMs,
          videoCodec: probe.videoCodec,
          audioCodec: probe.audioCodec,
          needsHevc: probe.videoCodec === 'hevc' || probe.videoCodec === 'h265',
          posterAssetId: derived.posterAssetId,
          variants: derived.variants,
          deriveStatus: probe.kind === 'audio' ? 'none' : 'ready',
          deriveError: null,
          transcodeStatus: needsTranscode(probe) ? 'pending' : 'none',
          transcodeProgress: 0,
          transcodeError: null,
          playbackAssetId: null,
          version: row.version + 1,
        })
        .where(eq(mediaAssets.id, row.id))
        .returning()
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'media.replaced',
        targetType: 'media',
        targetId: row.id,
        targetLabel: row.title,
        before: { sha256: row.sha256 },
        after: { sha256: stored.sha256 },
      })
      return out
    })
    if (needsTranscode(probe)) await this.#scheduleTranscode(actor.tenantId, row.id)
    return (await this.#toMedia([updated as MediaAssetRow]))[0] as Media
  }

  async remove(actor: ContentActor, id: string) {
    const row = await this.#row(actor, id)
    const refs =
      (await this.#refCount(row.id, actor.tenantId)) +
      (await withTenant(this.#db, actor.tenantId, (tx) => mediaUsages(tx, row.id))).length
    if (refs > 0) throw contractError('MEDIA_IN_USE', { refCount: refs })
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      await tx.update(mediaAssets).set({ deletedAt: new Date() }).where(eq(mediaAssets.id, id))
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'media.deleted',
        targetType: 'media',
        targetId: id,
        targetLabel: row.title,
      })
    })
    return true
  }

  async #refCount(mediaId: string, tenantId: string, tx?: Transaction) {
    const q = async (t: Transaction) => {
      const [r] = await t
        .select({ n: sql<number>`count(*)::int` })
        .from(poiMedia)
        .innerJoin(pois, eq(pois.id, poiMedia.poiId))
        .where(and(eq(poiMedia.mediaId, mediaId), isNull(pois.deletedAt)))
      return r?.n ?? 0
    }
    return tx ? q(tx) : withTenant(this.#db, tenantId, q)
  }

  async #poi(actor: ContentActor, poiId: string) {
    const [poi] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select({ id: pois.id, projectId: pois.projectId })
        .from(pois)
        .where(and(eq(pois.id, poiId), isNull(pois.deletedAt))),
    )
    if (!poi) throw contractError('POI_NOT_FOUND', { poiId })
    await this.#content.project(actor, poi.projectId)
    return poi
  }

  /** 点位的图片视频（按播放顺序）与播放设置 */
  async ofPoi(actor: ContentActor, poiId: string): Promise<PoiMediaState> {
    await this.#poi(actor, poiId)
    return withTenant(this.#db, actor.tenantId, (tx) => this.#state(tx, poiId))
  }

  async #state(tx: Transaction, poiId: string): Promise<PoiMediaState> {
    const links = await tx
      .select({ link: poiMedia, media: mediaAssets })
      .from(poiMedia)
      .innerJoin(mediaAssets, eq(mediaAssets.id, poiMedia.mediaId))
      .where(and(eq(poiMedia.poiId, poiId), isNull(mediaAssets.deletedAt)))
      .orderBy(poiMedia.sort, poiMedia.createdAt, poiMedia.id)
    const media = await this.#toMedia(
      links.map((l) => l.media),
      tx,
    )
    const [settings] = await tx.select().from(poiPlayback).where(eq(poiPlayback.poiId, poiId))
    const items: PoiMediaItem[] = media.map((m, i) => {
      const link = links[i]?.link as typeof poiMedia.$inferSelect
      return {
        ...m,
        role: link.role as PoiMediaItem['role'],
        sort: i + 1,
        caption: link.caption ?? {},
        dwellMs: link.dwellMs,
        videoEnd: link.videoEnd as PoiMediaItem['videoEnd'],
        muted: link.muted,
      }
    })
    return {
      items,
      playback: settings
        ? {
            advance: settings.advance as PoiPlayback['advance'],
            imageMs: settings.imageMs,
            narration: settings.narration as PoiPlayback['narration'],
            version: settings.version,
          }
        : { ...DEFAULT_PLAYBACK, version: 0 },
    }
  }

  async attach(
    actor: ContentActor,
    input: { poiId: string; mediaId: string; role: 'cover' | 'gallery' | 'video' },
  ) {
    const poi = await this.#poi(actor, input.poiId)
    const media = await this.#row(actor, input.mediaId)
    if (media.projectId !== poi.projectId) throw contractError('MEDIA_NOT_FOUND')
    if (input.role === 'video' ? media.kind !== 'video' : media.kind !== 'image')
      throw contractError('MEDIA_INVALID', {
        detail: input.role === 'video' ? '这里要放视频' : '封面和图集要用图片',
      })
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      // 新封面上位：旧封面退回图集（还在播放顺序里），不再整条删掉
      if (input.role === 'cover')
        await tx
          .update(poiMedia)
          .set({ role: 'gallery' })
          .where(and(eq(poiMedia.poiId, poi.id), eq(poiMedia.role, 'cover')))
      const [{ max } = { max: 0 }] = await tx
        .select({ max: sql<number>`coalesce(max(${poiMedia.sort}), 0)::int` })
        .from(poiMedia)
        .where(eq(poiMedia.poiId, poi.id))
      await tx
        .insert(poiMedia)
        .values({
          tenantId: actor.tenantId,
          projectId: poi.projectId,
          poiId: poi.id,
          mediaId: media.id,
          role: input.role,
          sort: max + 1,
        })
        .onConflictDoUpdate({
          target: [poiMedia.poiId, poiMedia.mediaId],
          set: { role: input.role },
        })
      await this.#recount(tx, [media.id])
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'media.poi_attached',
        targetType: 'poi',
        targetId: poi.id,
        after: { mediaId: media.id, role: input.role },
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return this.#state(tx, poi.id)
    })
  }

  async detach(actor: ContentActor, input: { poiId: string; mediaId: string }) {
    await this.#poi(actor, input.poiId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      await tx
        .delete(poiMedia)
        .where(and(eq(poiMedia.poiId, input.poiId), eq(poiMedia.mediaId, input.mediaId)))
      await this.#recount(tx, [input.mediaId])
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'media.poi_detached',
        targetType: 'poi',
        targetId: input.poiId,
        before: { mediaId: input.mediaId },
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return this.#state(tx, input.poiId)
    })
  }

  /** 改一项的说明、停留、视频播完动作与静音 */
  async updatePoiItem(
    actor: ContentActor,
    input: {
      poiId: string
      mediaId: string
      caption?: Record<string, string> | undefined
      dwellMs?: number | null | undefined
      videoEnd?: 'next' | 'loop' | undefined
      muted?: boolean | undefined
    },
  ) {
    await this.#poi(actor, input.poiId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const [link] = await tx
        .select({ link: poiMedia, kind: mediaAssets.kind })
        .from(poiMedia)
        .innerJoin(mediaAssets, eq(mediaAssets.id, poiMedia.mediaId))
        .where(and(eq(poiMedia.poiId, input.poiId), eq(poiMedia.mediaId, input.mediaId)))
      if (!link) throw contractError('MEDIA_NOT_FOUND')
      const isVideo = link.kind === 'video'
      if (input.dwellMs !== undefined && isVideo)
        throw contractError('VALIDATION_FAILED', {
          issues: [{ path: ['dwellMs'], message: '视频按片长播放，不用设停留秒数' }],
        })
      if ((input.videoEnd !== undefined || input.muted !== undefined) && !isVideo)
        throw contractError('VALIDATION_FAILED', {
          issues: [{ path: ['videoEnd'], message: '播完动作和静音只对视频有效' }],
        })
      let caption: Record<string, string> | undefined
      if (input.caption) {
        caption = { ...(link.link.caption ?? {}) }
        for (const [lang, text] of Object.entries(input.caption)) {
          const t = text.trim()
          if (t) caption[lang] = t
          else delete caption[lang]
        }
      }
      await tx
        .update(poiMedia)
        .set({
          ...(caption ? { caption } : {}),
          ...(input.dwellMs !== undefined ? { dwellMs: input.dwellMs } : {}),
          ...(input.videoEnd !== undefined ? { videoEnd: input.videoEnd } : {}),
          ...(input.muted !== undefined ? { muted: input.muted } : {}),
        })
        .where(eq(poiMedia.id, link.link.id))
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'media.poi_updated',
        targetType: 'poi',
        targetId: input.poiId,
        after: {
          mediaId: input.mediaId,
          ...(caption ? { caption: true } : {}),
          ...(input.dwellMs !== undefined ? { dwellMs: input.dwellMs } : {}),
          ...(input.videoEnd !== undefined ? { videoEnd: input.videoEnd } : {}),
          ...(input.muted !== undefined ? { muted: input.muted } : {}),
        },
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return this.#state(tx, input.poiId)
    })
  }

  /** 拖拽排序：mediaIds 必须正好是当前关联的全部媒体 */
  async reorderPoi(actor: ContentActor, input: { poiId: string; mediaIds: string[] }) {
    await this.#poi(actor, input.poiId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const links = await tx
        .select({ id: poiMedia.id, mediaId: poiMedia.mediaId })
        .from(poiMedia)
        .where(eq(poiMedia.poiId, input.poiId))
      const current = new Map(links.map((l) => [l.mediaId, l.id]))
      const wanted = new Set(input.mediaIds)
      if (
        wanted.size !== input.mediaIds.length ||
        wanted.size !== current.size ||
        input.mediaIds.some((id) => !current.has(id))
      )
        throw contractError('VALIDATION_FAILED', {
          issues: [{ path: ['mediaIds'], message: '列表和点位当前的图片视频对不上，请刷新后再排' }],
        })
      for (const [i, mediaId] of input.mediaIds.entries())
        await tx
          .update(poiMedia)
          .set({ sort: i + 1 })
          .where(eq(poiMedia.id, current.get(mediaId) as string))
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'media.poi_updated',
        targetType: 'poi',
        targetId: input.poiId,
        after: { reordered: input.mediaIds.length },
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return this.#state(tx, input.poiId)
    })
  }

  /** 播放设置：自动轮播 / 手动翻页、图片默认停留、讲解与视频声音的关系 */
  async setPlayback(
    actor: ContentActor,
    input: {
      poiId: string
      advance?: PoiPlayback['advance'] | undefined
      imageMs?: number | undefined
      narration?: PoiPlayback['narration'] | undefined
    },
  ) {
    const poi = await this.#poi(actor, input.poiId)
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const patch = {
        ...(input.advance ? { advance: input.advance } : {}),
        ...(input.imageMs ? { imageMs: input.imageMs } : {}),
        ...(input.narration ? { narration: input.narration } : {}),
      }
      await tx
        .insert(poiPlayback)
        .values({
          tenantId: actor.tenantId,
          projectId: poi.projectId,
          poiId: poi.id,
          ...DEFAULT_PLAYBACK,
          ...patch,
          updatedBy: actor.userId,
        })
        .onConflictDoUpdate({
          target: [poiPlayback.poiId],
          set: { ...patch, updatedBy: actor.userId, version: sql`${poiPlayback.version} + 1` },
        })
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'media.poi_updated',
        targetType: 'poi',
        targetId: poi.id,
        after: { playback: patch },
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
      return this.#state(tx, poi.id)
    })
  }

  async #recount(tx: Transaction, ids: string[]) {
    for (const id of ids) {
      const n = await this.#refCount(id, '', tx)
      await tx.update(mediaAssets).set({ refCount: n }).where(eq(mediaAssets.id, id))
    }
  }
}
