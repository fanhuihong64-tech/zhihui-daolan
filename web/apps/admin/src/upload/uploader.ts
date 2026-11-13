/**
 * 分片上传调度（B4-1）：压缩 → 算哈希 → 秒传查询 → 建会话 → 逐片 PUT（带字节进度）→ 收尾。
 *
 * 用 XMLHttpRequest 而不是 fetch：只有它能拿到请求体的字节级进度（上传素材很慢，用户要看进度）。
 * 失败自动重试 3 次（指数退避）；服务端说「位置不对」时按返回的 received 续传；量化上限 3 个文件并行。
 */

import type { Media } from '@zhijing/contract'
import { type CompressResult, compressFile, sha256Hex } from './compress.ts'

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

export interface UploadTask {
  id: string
  file: File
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
  request: UploadRequest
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
  readonly #concurrency: number
  #active = 0

  constructor(deps: UploadDeps) {
    this.#deps = deps
    this.#compress = deps.compress ?? compressFile
    this.#hash = deps.hash ?? sha256Hex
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
      projectId: request.projectId,
      tags: request.tags,
      keepOriginal: request.keepOriginal ?? false,
      status: 'queued',
      originalSize: request.file.size,
      uploadSize: null,
      received: 0,
      speedBps: 0,
      etaMs: null,
      deduped: false,
      compressed: false,
      error: null,
      media: null,
      startedAt: null,
      finishedAt: null,
      abort: new AbortController(),
      request,
    }
    this.#tasks.set(id, task)
    this.#emit()
    void this.#pump()
    return id
  }

  cancel(id: string) {
    const task = this.#tasks.get(id)
    if (!task || ['done', 'failed', 'cancelled'].includes(task.status)) return
    task.abort.abort()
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
    this.#set(task, { status: 'compressing', startedAt: Date.now() })
    try {
      const compressed: CompressResult = await this.#compress(task.file, {
        keepOriginal: task.keepOriginal,
      })
      const uploadFile = compressed.file
      this.#set(task, {
        status: 'hashing',
        uploadSize: uploadFile.size,
        compressed: compressed.compressed,
      })
      const sha256 = await this.#hash(uploadFile)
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
        const session = await this.#deps.uploadStart({
          projectId: task.projectId,
          name: uploadFile.name,
          size: uploadFile.size,
          contentType: uploadFile.type || 'application/octet-stream',
          ...(sha256 ? { sha256 } : {}),
          ...(task.tags?.length ? { tags: task.tags } : {}),
        })
        this.#set(task, { status: 'uploading', received: session.received })
        await this.#send(task, uploadFile, session.uploadId, session.chunkSize, session.received)
        this.#set(task, { status: 'completing' })
        media = await this.#deps.uploadComplete({ uploadId: session.uploadId })
      }
      this.#set(task, {
        status: 'done',
        media,
        deduped,
        received: deduped ? 0 : (task.uploadSize ?? task.originalSize),
        etaMs: 0,
        finishedAt: Date.now(),
      })
      if (media) await task.request.onUploaded?.(media)
    } catch (error) {
      if (signal.aborted) return
      const message =
        error instanceof UploadHttpError && error.status === 0
          ? '网络断了，点重试接着传'
          : error instanceof Error &&
              error.message &&
              !/^Internal Server Error$/i.test(error.message)
            ? error.message
            : '服务暂时不可用，点重试接着传'
      this.#set(task, { status: 'failed', error: message, finishedAt: Date.now(), etaMs: null })
    }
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
          },
        })
        offset = result.received
        this.#set(task, { received: offset })
        attempt = 0
      } catch (error) {
        if (task.abort.signal.aborted) throw error
        if (error instanceof UploadHttpError && error.status === 409) {
          const data = error.data as { received?: number } | undefined
          if (typeof data?.received === 'number') {
            offset = data.received
            this.#set(task, { received: offset })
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
  const { abort: _abort, request: _request, ...rest } = task
  return { ...rest }
}
