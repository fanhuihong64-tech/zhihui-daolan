/**
 * 分片上传调度（B4-1）：压缩 → 算哈希 → 秒传查询 → 建会话 → 逐片 PUT（带字节进度）→ 收尾。
 *
 * 用 XMLHttpRequest 而不是 fetch：只有它能拿到请求体的字节级进度（上传素材很慢，用户要看进度）。
 * 失败自动重试 3 次（指数退避）；服务端说「位置不对」时按返回的 received 续传；量化上限 3 个文件并行。
 *
 * >200MB 的文件不算整份哈希（算不动），改用抽样指纹（见 resume.ts），并把未完成的会话记在本地：
 * 刷新后 `restorePending` 恢复成一条「未传完」的暂停任务，`resume` 重新选同一个文件即可续传。
 */

import type { Media } from '@zhijing/contract'
import { type CompressResult, compressFile, HASH_MAX_BYTES, sha256Hex } from './compress.ts'
import {
  browserPendingStore,
  fingerprintFile,
  type PendingStore,
  type PendingUpload,
} from './resume.ts'

export type UploadStatus =
  | 'queued'
  | 'compressing'
  | 'hashing'
  | 'checking'
  | 'uploading'
  | 'completing'
  | 'done'
  | 'failed'
  | 'cancelled'
  /** 刷新后恢复的「未传完」：等用户重新选同一个文件 */
  | 'paused'

export interface UploadTask {
  id: string
  /** 正在传的文件；恢复出来的暂停任务是 null（还没选文件） */
  file: File | null
  /** 显示用的文件名（原文件） */
  fileName: string
  /** 上传用的文件名（压缩后；服务端按它匹配会话） */
  uploadName: string
  projectId: string
  tags: string[] | undefined
  keepOriginal: boolean
  status: UploadStatus
  /** 原文件大小 */
  originalSize: number
  /** 压缩后要传的大小（压缩完才有） */
  uploadSize: number | null
  /** 已传字节（压缩后文件内的偏移） */
  received: number
  /** 当前速度（字节/秒，滑动平均） */
  speedBps: number
  /** 预计剩余毫秒；不知道时为 null */
  etaMs: number | null
  /** 大文件的抽样指纹（≤200MB 的文件走 sha256，没有指纹） */
  fingerprint: string | null
  /** 服务端会话 id（建会话后才有） */
  uploadId: string | null
  /** 一次性的短提示（例如旧会话已被清掉，从头传） */
  notice: string | null
  deduped: boolean
  compressed: boolean
  error: string | null
  media: Media | null
  startedAt: number | null
  finishedAt: number | null
}

/** 一个文件的上传请求；`onUploaded` 由调用方决定上传完做什么（挂到点位、选中、刷新列表） */
export interface UploadRequest {
  file: File
  projectId: string
  tags?: string[] | undefined
  keepOriginal?: boolean
  onUploaded?: (media: Media) => void | Promise<void>
}

interface InternalTask extends UploadTask {
  abort: AbortController
  /** 恢复出来的任务在续传前没有发起方 */
  request: UploadRequest | null
  /** 上次写本地记录的时间（进度事件很密，按秒节流） */
  lastPersistAt: number
}

export interface UploadDeps {
  lookup: (input: {
    projectId: string
    sha256: string
  }) => Promise<{ hit: boolean; media?: Media | undefined }>
  uploadStart: (input: {
    projectId: string
    name: string
    size: number
    contentType: string
    sha256?: string | undefined
    tags?: string[] | undefined
  }) => Promise<{ uploadId: string; chunkSize: number; received: number; size: number }>
  uploadComplete: (input: { uploadId: string }) => Promise<Media>
  baseUrl: string
  compress?: typeof compressFile
  hash?: typeof sha256Hex
  /** 大文件指纹（单测注入假的） */
  fingerprint?: typeof fingerprintFile
  /** 超过这个大小的文件走指纹与本地记录；默认 200MB */
  largeBytes?: number
  /** 未完成上传的本地记录（单测注入内存实现） */
  pending?: PendingStore
  /** 量化并发：默认 3 个文件同时传（片与片之间串行） */
  concurrency?: number
}

const MAX_RETRIES = 3
/** 退避：400ms、800ms、1600ms（再加一点抖动，避免同一批文件同时重试） */
export function retryDelayMs(attempt: number, random = Math.random): number {
  return 400 * 2 ** attempt + Math.round(random() * 200)
}

export class UploadHttpError extends Error {
  readonly status: number
  readonly data: unknown

  constructor(status: number, message: string, data?: unknown) {
    super(message)
    this.name = 'UploadHttpError'
    this.status = status
    this.data = data
  }
}

/** 一片的 PUT：XHR 才有 upload.onprogress；409 表示位置不对（带服务端已收到的字节数） */
export function putChunk(options: {
  url: string
  blob: Blob
  offset: number
  signal: AbortSignal
  onProgress?: ((sentBytes: number) => void) | undefined
}): Promise<{ received: number; size: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', options.url)
    xhr.setRequestHeader('content-type', 'application/octet-stream')
    xhr.responseType = 'text'
    const onAbort = () => xhr.abort()
    options.signal.addEventListener('abort', onAbort, { once: true })
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) options.onProgress?.(options.offset + event.loaded)
    }
    xhr.onerror = () => reject(new UploadHttpError(0, '网络断了'))
    xhr.onabort = () => reject(new UploadHttpError(0, '已取消'))
    xhr.onload = () => {
      options.signal.removeEventListener('abort', onAbort)
      let body: unknown = null
      try {
        body = JSON.parse(xhr.responseText) as unknown
      } catch {
        body = null
      }
      if (xhr.status === 200) resolve(body as { received: number; size: number })
      else
        reject(
          new UploadHttpError(
            xhr.status,
            (body as { message?: string } | null)?.message ?? `上传失败（${xhr.status}）`,
            (body as { data?: unknown } | null)?.data,
          ),
        )
    }
    xhr.send(options.blob)
  })
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new UploadHttpError(0, '已取消'))
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new UploadHttpError(0, '已取消'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })

/**
 * 上传调度器：加任务、按并发跑、推送进度。UI 只订阅，不关心传输细节。
 * 刷新页面后同一文件再选一次会命中服务端未完成的会话（同 sha256），从 received 续传。
 * >200MB 的文件认不出整份哈希：用抽样指纹找回会话，并把本地记录恢复成「未传完」等用户重新选文件。
 */
export class UploadRunner {
  readonly #deps: UploadDeps
  readonly #tasks = new Map<string, InternalTask>()
  readonly #listeners = new Set<() => void>()
  readonly #waiters = new Map<
    string,
    { resolve: (media: Media) => void; reject: (error: Error) => void }
  >()
  readonly #compress: typeof compressFile
  readonly #hash: typeof sha256Hex
  readonly #fingerprint: typeof fingerprintFile
  readonly #pending: PendingStore
  readonly #largeBytes: number
  readonly #concurrency: number
  #active = 0

  constructor(deps: UploadDeps) {
    this.#deps = deps
    this.#compress = deps.compress ?? compressFile
    this.#hash = deps.hash ?? sha256Hex
    this.#fingerprint = deps.fingerprint ?? fingerprintFile
    this.#pending =
      deps.pending ?? browserPendingStore(typeof window === 'undefined' ? undefined : localStorage)
    this.#largeBytes = deps.largeBytes ?? HASH_MAX_BYTES
    this.#concurrency = Math.max(1, deps.concurrency ?? 3)
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  tasks(): UploadTask[] {
    return [...this.#tasks.values()].map(toPublic)
  }

  /** 等一个任务到终态：成功给 Media，失败/取消抛错（调用方按需 catch） */
  waitFor(id: string): Promise<Media> {
    return new Promise<Media>((resolve, reject) => {
      this.#waiters.set(id, { resolve, reject })
    })
  }

  add(request: UploadRequest): string {
    const id = `up-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const task: InternalTask = {
      id,
      file: request.file,
      fileName: request.file.name,
      uploadName: request.file.name,
      projectId: request.projectId,
      tags: request.tags,
      keepOriginal: request.keepOriginal ?? false,
      status: 'queued',
      originalSize: request.file.size,
      uploadSize: null,
      received: 0,
      speedBps: 0,
      etaMs: null,
      fingerprint: null,
      uploadId: null,
      notice: null,
      deduped: false,
      compressed: false,
      error: null,
      media: null,
      startedAt: null,
      finishedAt: null,
      abort: new AbortController(),
      request,
      lastPersistAt: 0,
    }
    this.#tasks.set(id, task)
    this.#emit()
    void this.#pump()
    return id
  }

  /**
   * 刷新后把本地「未传完」记录恢复成暂停任务：不自动跑，等用户在面板里点「接着传」重新选文件。
   * 同一会话只恢复一条；已经在上传的任务不重复加。
   */
  restorePending(): void {
    for (const record of this.#pending.list()) {
      const id = `resume-${record.uploadId}`
      if (this.#tasks.has(id)) continue
      const task: InternalTask = {
        id,
        file: null,
        fileName: record.originalName,
        uploadName: record.name,
        projectId: record.projectId,
        tags: record.tags,
        keepOriginal: record.keepOriginal,
        status: 'paused',
        originalSize: record.originalSize,
        uploadSize: record.size,
        received: record.received,
        speedBps: 0,
        etaMs: null,
        fingerprint: record.fingerprint,
        uploadId: record.uploadId,
        notice: null,
        deduped: false,
        compressed: false,
        error: null,
        media: null,
        startedAt: null,
        finishedAt: null,
        abort: new AbortController(),
        request: null,
        lastPersistAt: 0,
      }
      this.#tasks.set(id, task)
    }
    this.#emit()
  }

  /**
   * 接着传：校验用户重新选的文件指纹，对上就从服务端 received 续传。
   * 指纹不对只提示「不是同一个文件」，原记录原样保留；会话被清理了就换新会话从头传。
   */
  async resume(id: string, file: File): Promise<void> {
    const task = this.#tasks.get(id)
    if (!task || task.status !== 'paused' || !task.fingerprint) return
    task.abort = new AbortController()
    const signal = task.abort.signal
    this.#set(task, {
      status: 'checking',
      error: null,
      notice: null,
      speedBps: 0,
      etaMs: null,
      startedAt: Date.now(),
    })
    try {
      const compressed: CompressResult = await this.#compress(file, {
        keepOriginal: task.keepOriginal,
      })
      const uploadFile = compressed.file
      const fingerprint = await this.#fingerprint(uploadFile)
      if (signal.aborted) return
      if (!fingerprint || fingerprint !== task.fingerprint) {
        this.#set(task, {
          status: 'paused',
          error: '不是同一个文件',
          etaMs: null,
          startedAt: null,
        })
        return
      }
      // 先记下文件：万一建会话就失败，点「重试」还能从这份文件重来
      this.#set(task, {
        file: uploadFile,
        uploadName: uploadFile.name,
        uploadSize: uploadFile.size,
        compressed: compressed.compressed,
      })
      const startSession = () =>
        this.#deps.uploadStart({
          projectId: task.projectId,
          name: task.uploadName,
          size: uploadFile.size,
          contentType: uploadFile.type || 'application/octet-stream',
          sha256: fingerprint,
          ...(task.tags?.length ? { tags: task.tags } : {}),
        })
      let session = await startSession()
      // 服务端已经没有这条会话的进度（过期清理）：换新会话从头传，本地记录也换成新的
      let lost = task.received > 0 && session.received === 0
      for (let pass = 0; ; pass += 1) {
        // 换了会话：旧记录先删掉，别在下次刷新时又恢复出一条重复的「未传完」
        if (task.uploadId && task.uploadId !== session.uploadId) this.#pending.remove(task.uploadId)
        this.#set(task, {
          status: 'uploading',
          file: uploadFile,
          uploadId: session.uploadId,
          uploadSize: uploadFile.size,
          received: session.received,
          compressed: compressed.compressed,
          notice: lost ? '上次的进度已失效，从头传' : null,
        })
        this.#persist(task, true)
        try {
          await this.#send(task, uploadFile, session.uploadId, session.chunkSize, session.received)
          break
        } catch (error) {
          // 会话在传的过程中过期或被清理：再问一次服务端（会建新会话），从 0 重来一次
          if (pass === 0 && error instanceof UploadHttpError && error.status === 404) {
            session = await startSession()
            lost = true
            continue
          }
          throw error
        }
      }
      this.#set(task, { status: 'completing' })
      const media = await this.#deps.uploadComplete({ uploadId: session.uploadId })
      this.#finish(task, media, false)
    } catch (error) {
      if (signal.aborted) return
      this.#fail(task, error)
    }
  }

  cancel(id: string) {
    const task = this.#tasks.get(id)
    if (!task || ['done', 'failed', 'cancelled'].includes(task.status)) return
    task.abort.abort()
    if (task.uploadId) this.#pending.remove(task.uploadId)
    this.#set(task, { status: 'cancelled', finishedAt: Date.now(), etaMs: null })
  }

  retry(id: string) {
    const task = this.#tasks.get(id)
    if (!task || !['failed', 'cancelled'].includes(task.status)) return
    task.abort = new AbortController()
    this.#set(task, {
      status: 'queued',
      error: null,
      received: 0,
      speedBps: 0,
      etaMs: null,
      startedAt: null,
      finishedAt: null,
    })
    void this.#pump()
  }

  /** 清掉已完成 / 已取消的条目（上传面板的「清除」） */
  clearFinished() {
    for (const [id, task] of this.#tasks)
      if (['done', 'failed', 'cancelled'].includes(task.status)) this.#tasks.delete(id)
    this.#emit()
  }

  #emit() {
    for (const listener of this.#listeners) listener()
  }

  #set(task: InternalTask, patch: Partial<UploadTask>) {
    Object.assign(task, patch)
    const waiter = this.#waiters.get(task.id)
    if (waiter) {
      if (task.status === 'done' && task.media) {
        this.#waiters.delete(task.id)
        waiter.resolve(task.media)
      } else if (task.status === 'failed' || task.status === 'cancelled') {
        this.#waiters.delete(task.id)
        waiter.reject(new Error(task.error ?? '已取消'))
      }
    }
    this.#emit()
  }

  async #pump() {
    while (this.#active < this.#concurrency) {
      const next = [...this.#tasks.values()].find((t) => t.status === 'queued')
      if (!next) return
      this.#active += 1
      void this.#run(next).finally(() => {
        this.#active -= 1
        void this.#pump()
      })
    }
  }

  async #run(task: InternalTask) {
    const signal = task.abort.signal
    const file = task.file
    if (!file) {
      // 恢复出来的任务被取消后点「重试」：没有文件可传，回到「未传完」等用户重选
      this.#set(
        task,
        task.fingerprint
          ? { status: 'paused', startedAt: null }
          : { status: 'failed', error: '请重新选择文件' },
      )
      return
    }
    this.#set(task, { status: 'compressing', startedAt: Date.now() })
    try {
      const compressed: CompressResult = await this.#compress(file, {
        keepOriginal: task.keepOriginal,
      })
      const uploadFile = compressed.file
      this.#set(task, {
        status: 'hashing',
        uploadName: uploadFile.name,
        uploadSize: uploadFile.size,
        compressed: compressed.compressed,
      })
      // 大文件不算整份哈希：抽样指纹只读约 3 MB，服务端按「项目 + 指纹 + 大小」找回会话
      const large = uploadFile.size > this.#largeBytes
      const sha256 = large ? null : await this.#hash(uploadFile)
      const fingerprint = large ? await this.#fingerprint(uploadFile) : null
      this.#set(task, { fingerprint })
      let media: Media | null = null
      let deduped = false
      if (sha256) {
        this.#set(task, { status: 'checking' })
        const found = await this.#deps.lookup({ projectId: task.projectId, sha256 })
        if (found.hit && found.media) {
          media = found.media
          deduped = true
        }
      }
      if (!media) {
        // 小文件传内容哈希，大文件传抽样指纹：服务端都当作「文件标识」用来找回未完成会话
        const fileKey = sha256 ?? fingerprint
        const session = await this.#deps.uploadStart({
          projectId: task.projectId,
          name: uploadFile.name,
          size: uploadFile.size,
          contentType: uploadFile.type || 'application/octet-stream',
          ...(fileKey ? { sha256: fileKey } : {}),
          ...(task.tags?.length ? { tags: task.tags } : {}),
        })
        if (task.uploadId && task.uploadId !== session.uploadId) this.#pending.remove(task.uploadId)
        this.#set(task, {
          status: 'uploading',
          uploadId: session.uploadId,
          received: session.received,
        })
        this.#persist(task, true)
        await this.#send(task, uploadFile, session.uploadId, session.chunkSize, session.received)
        this.#set(task, { status: 'completing' })
        media = await this.#deps.uploadComplete({ uploadId: session.uploadId })
      }
      this.#finish(task, media, deduped)
    } catch (error) {
      if (signal.aborted) return
      this.#fail(task, error)
    }
  }

  #finish(task: InternalTask, media: Media, deduped: boolean) {
    if (task.uploadId) this.#pending.remove(task.uploadId)
    this.#set(task, {
      status: 'done',
      media,
      deduped,
      received: deduped ? 0 : (task.uploadSize ?? task.originalSize),
      etaMs: 0,
      finishedAt: Date.now(),
    })
    const request = task.request
    if (media && request) void request.onUploaded?.(media)
  }

  #fail(task: InternalTask, error: unknown) {
    const message =
      error instanceof UploadHttpError && error.status === 0
        ? '网络断了，点重试接着传'
        : error instanceof Error && error.message && !/^Internal Server Error$/i.test(error.message)
          ? error.message
          : '服务暂时不可用，点重试接着传'
    this.#set(task, { status: 'failed', error: message, finishedAt: Date.now(), etaMs: null })
  }

  /** 写本地记录：只对大文件（有指纹、有会话）做；进度事件按秒节流，片与片之间必写 */
  #persist(task: InternalTask, force = false) {
    if (!task.fingerprint || !task.uploadId || !task.uploadSize) return
    const now = Date.now()
    if (!force && now - task.lastPersistAt < 1000) return
    task.lastPersistAt = now
    const record: PendingUpload = {
      uploadId: task.uploadId,
      projectId: task.projectId,
      fingerprint: task.fingerprint,
      name: task.uploadName,
      contentType: task.file?.type || 'application/octet-stream',
      size: task.uploadSize,
      received: task.received,
      originalName: task.fileName,
      originalSize: task.originalSize,
      ...(task.tags?.length ? { tags: task.tags } : {}),
      keepOriginal: task.keepOriginal,
      updatedAt: now,
    }
    this.#pending.save(record)
  }

  /** 逐片发送；409 时按服务端返回的 received 续传（被跳过的片会重新发） */
  async #send(
    task: InternalTask,
    file: File,
    uploadId: string,
    chunkSize: number,
    startAt: number,
  ) {
    const url = `${this.#deps.baseUrl}/v1/media/uploads/${uploadId}`
    let offset = startAt
    let attempt = 0
    const samples: { at: number; bytes: number }[] = [{ at: Date.now(), bytes: offset }]
    while (offset < file.size) {
      if (task.abort.signal.aborted) throw new UploadHttpError(0, '已取消')
      const blob = file.slice(offset, Math.min(offset + chunkSize, file.size))
      try {
        const result = await putChunk({
          url: `${url}?offset=${offset}`,
          blob,
          offset,
          signal: task.abort.signal,
          onProgress: (sent) => {
            const now = Date.now()
            samples.push({ at: now, bytes: sent })
            while (samples.length > 8) samples.shift()
            const first = samples[0] as { at: number; bytes: number }
            const elapsed = (now - first.at) / 1000
            const speed = elapsed > 0.2 ? Math.max(0, (sent - first.bytes) / elapsed) : 0
            this.#set(task, {
              received: sent,
              speedBps: speed,
              etaMs: speed > 0 ? Math.round(((file.size - sent) / speed) * 1000) : null,
            })
            this.#persist(task)
          },
        })
        offset = result.received
        this.#set(task, { received: offset })
        this.#persist(task, true)
        attempt = 0
      } catch (error) {
        if (task.abort.signal.aborted) throw error
        if (error instanceof UploadHttpError && error.status === 409) {
          const data = error.data as { received?: number } | undefined
          if (typeof data?.received === 'number') {
            offset = data.received
            this.#set(task, { received: offset })
            this.#persist(task, true)
            continue
          }
        }
        attempt += 1
        if (attempt > MAX_RETRIES) throw error
        await sleep(retryDelayMs(attempt - 1), task.abort.signal)
      }
    }
  }
}

function toPublic(task: InternalTask): UploadTask {
  const { abort: _abort, request: _request, lastPersistAt: _lastPersistAt, ...rest } = task
  return { ...rest }
}
