import { THUMB_WIDTHS } from '@zhijing/contract'
import type { ObjectStorage } from '@zhijing/storage'
import sharp from 'sharp'
import type { AssetRecord } from './repository.js'

/** 和底图上传上限一致（M2 §10.2）：5 亿像素 */
const MAX_INPUT_PIXELS = 500_000_000

/** 按档取宽度：不小于请求的最近一档，超过最大档取最大档 */
export function thumbBucket(width: number): number {
  return THUMB_WIDTHS.find((w) => w >= width) ?? 1600
}

export const thumbKey = (sha256: string, width: number) => `thumbs/${sha256}/${width}.webp`

/** 能缩略的图片类型（SVG 不走位图缩略，前端直接用原图） */
export function isThumbable(contentType: string): boolean {
  return /^image\/(jpeg|png|webp|gif|tiff|avif)$/.test(contentType)
}

/**
 * 图片缩略图：第一次请求时用 sharp 生成 WebP 存进对象存储（key 由内容哈希 + 档位决定），之后直接读。
 * 同一张图同一档的并发请求只生成一次。后台各处的底图缩略、媒体缩略都走这里，避免把几十 MB 的原图塞进 <img>。
 */
export class ThumbnailService {
  readonly #storage: ObjectStorage
  readonly #inflight = new Map<string, Promise<Uint8Array>>()

  constructor(storage: ObjectStorage) {
    this.#storage = storage
  }

  /** 返回 WebP 字节；原图不存在或不是位图返回 null */
  async render(
    record: AssetRecord,
    requested: number,
  ): Promise<{ body: Uint8Array; width: number } | null> {
    if (!isThumbable(record.contentType)) return null
    const width = thumbBucket(requested)
    const key = thumbKey(record.sha256, width)
    const cached = await this.#storage.get(key)
    if (cached) return { body: cached.body as Uint8Array, width }
    let job = this.#inflight.get(key)
    if (!job) {
      job = this.#generate(record, width, key).finally(() => this.#inflight.delete(key))
      this.#inflight.set(key, job)
    }
    const body = await job
    return body.byteLength ? { body, width } : null
  }

  async #generate(record: AssetRecord, width: number, key: string): Promise<Uint8Array> {
    const source = await this.#storage.get(record.storageKey)
    if (!source) return new Uint8Array()
    const body = await sharp(source.body as Uint8Array, {
      limitInputPixels: MAX_INPUT_PIXELS,
      sequentialRead: true,
      animated: false,
    })
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 78, effort: 3 })
      .toBuffer()
    const bytes = new Uint8Array(body)
    await this.#storage.put(key, bytes, { contentType: 'image/webp' })
    return bytes
  }
}
