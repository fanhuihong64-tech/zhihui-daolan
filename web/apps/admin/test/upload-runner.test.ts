import type { Media } from '@zhijing/contract'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { retryDelayMs, type UploadDeps, UploadRunner } from '../src/upload/uploader.ts'

type Plan = Array<
  | { kind: 'ok'; received: number; size: number }
  | { kind: 'conflict'; received: number }
  | { kind: 'error'; status: number; message: string }
>

/** 假 XHR：按预设剧本回应，记录每次 PUT 的 offset 与请求体大小 */
class FakeXhr {
  static plans: Plan = []
  static calls: { url: string; offset: number; size: number }[] = []
  static auto = false

  status = 0
  responseText = ''
  responseType = ''
  upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number }) => void } = {}
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  #url = ''
  #bodySize = 0

  open(_method: string, url: string) {
    this.#url = url
  }

  setRequestHeader() {}

  send(body: Blob) {
    this.#bodySize = body.size
    const offset = Number(new URL(this.#url, 'http://x').searchParams.get('offset'))
    FakeXhr.calls.push({ url: this.#url, offset, size: body.size })
    const plan = FakeXhr.plans.shift() ?? { kind: 'ok', received: offset + body.size, size: 99 }
    setTimeout(() => {
      this.upload.onprogress?.({ lengthComputable: true, loaded: body.size })
      if (plan.kind === 'ok') {
        this.status = 200
        this.responseText = JSON.stringify({ received: plan.received, size: plan.size })
        this.onload?.()
      } else if (plan.kind === 'conflict') {
        this.status = 409
        this.responseText = JSON.stringify({
          code: 'MEDIA_UPLOAD_CONFLICT',
          message: '位置不对',
          data: { received: plan.received },
        })
        this.onload?.()
      } else {
        this.status = plan.status
        this.responseText = JSON.stringify({ message: plan.message })
        this.onload?.()
      }
    }, 0)
  }

  abort() {
    this.onabort?.()
  }
}

const CHUNK = 10

function media(id: string): Media {
  return {
    id,
    projectId: 'p1',
    kind: 'image',
    title: id,
    tags: [],
    assetId: 'a1',
    contentType: 'image/jpeg',
    byteSize: 30,
    sha256: 'a'.repeat(64),
    width: 10,
    height: 10,
    durationMs: null,
    videoCodec: null,
    audioCodec: null,
    needsHevc: false,
    posterAssetId: null,
    thumbAssetId: null,
    variants: [],
    refCount: 0,
    transcode: { status: 'none', progress: 0, error: null },
    version: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

function runner(overrides: Partial<UploadDeps> = {}) {
  return new UploadRunner({
    baseUrl: 'http://api.test',
    lookup: async () => ({ hit: false }),
    uploadStart: async (input) => ({
      uploadId: 'u1',
      chunkSize: CHUNK,
      received: 0,
      size: input.size,
    }),
    uploadComplete: async () => media('m1'),
    compress: async (file) => ({
      file,
      compressed: false,
      originalSize: file.size,
      width: null,
      height: null,
    }),
    hash: async () => null,
    concurrency: 1,
    ...overrides,
  })
}

function fileOf(size: number, name = 'photo.jpg') {
  return new File([new Uint8Array(size)], name, { type: 'image/jpeg' })
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('分片上传调度（B4-1）', () => {
  beforeEach(() => {
    FakeXhr.plans = []
    FakeXhr.calls = []
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('逐片发送，收到「位置不对」按服务端 received 续传（不重头来）', async () => {
    // 第一片服务端其实已经收过（role 刷新前的旧会话）：返回 409 + received=10
    FakeXhr.plans = [
      { kind: 'conflict', received: 10 },
      { kind: 'ok', received: 20, size: 25 },
      { kind: 'ok', received: 25, size: 25 },
    ]
    const r = runner()
    const uploaded: Media[] = []
    const id = r.add({
      file: fileOf(25),
      projectId: 'p1',
      onUploaded: (m) => {
        uploaded.push(m)
      },
    })
    const done = await r.waitFor(id)
    expect(done.id).toBe('m1')
    expect(uploaded).toHaveLength(1)
    // 第一次 offset 0 撞 409，接着从 10 继续，再 20（只补传剩下的，不重发已收的片）
    expect(FakeXhr.calls.map((c) => c.offset)).toEqual([0, 10, 20])
  })

  it('网络类失败自动重试，第三次之后才放弃', async () => {
    const delay = vi.spyOn(globalThis, 'setTimeout')
    FakeXhr.plans = [
      { kind: 'error', status: 500, message: '炸了' },
      { kind: 'ok', received: 10, size: 10 },
    ]
    const r = runner()
    const id = r.add({ file: fileOf(10), projectId: 'p1' })
    await expect(r.waitFor(id)).resolves.toMatchObject({ id: 'm1' })
    expect(FakeXhr.calls).toHaveLength(2)
    expect(delay).toHaveBeenCalled()
  })

  it('一直在失败：状态变 failed 并给出人话原因', async () => {
    FakeXhr.plans = Array.from({ length: 10 }, () => ({
      kind: 'error' as const,
      status: 500,
      message: '服务端忙',
    }))
    const r = runner()
    const id = r.add({ file: fileOf(10), projectId: 'p1' })
    await expect(r.waitFor(id)).rejects.toThrow()
    const task = r.tasks().find((t) => t.id === id)
    expect(task?.status).toBe('failed')
    await wait(10)
  })

  it('秒传命中：一个字节都不发，直接完成', async () => {
    const r = runner({
      hash: async () => 'a'.repeat(64),
      lookup: async () => ({ hit: true, media: media('existing') }),
    })
    const id = r.add({ file: fileOf(25), projectId: 'p1' })
    const done = await r.waitFor(id)
    expect(done.id).toBe('existing')
    expect(FakeXhr.calls).toHaveLength(0)
    expect(r.tasks()[0]?.deduped).toBe(true)
  })

  it('取消：状态 cancelled，等待中的调用收到错误', async () => {
    const r = runner()
    const id = r.add({ file: fileOf(25), projectId: 'p1' })
    // 让第一片卡在「还没回应」的状态再取消
    const pending = r.waitFor(id)
    await wait(0)
    r.cancel(id)
    await expect(pending).rejects.toThrow()
    expect(r.tasks()[0]?.status).toBe('cancelled')
  })

  it('退避间隔递增（400 / 800 / 1600ms）', () => {
    expect([0, 1, 2].map((n) => retryDelayMs(n, () => 0))).toEqual([400, 800, 1600])
  })
})
