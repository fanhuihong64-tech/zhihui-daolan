import { MemoryObjectStorage } from '@zhijing/storage'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { AssetRecord } from '../src/modules/content/repository.js'
import {
  isThumbable,
  ThumbnailService,
  thumbBucket,
  thumbKey,
} from '../src/modules/content/thumbs.js'

describe('缩略图', () => {
  it('宽度按档取整：不小于请求的最近一档，超出取最大档', () => {
    expect([1, 240, 241, 480, 700, 960, 1000, 4000].map(thumbBucket)).toEqual([
      240, 240, 480, 480, 960, 960, 1600, 1600,
    ])
  })

  it('只缩略位图', () => {
    expect(isThumbable('image/png')).toBe(true)
    expect(isThumbable('image/svg+xml')).toBe(false)
    expect(isThumbable('video/mp4')).toBe(false)
  })

  it('第一次生成 WebP 并存进对象存储，不放大，第二次直接读', async () => {
    const storage = new MemoryObjectStorage()
    const png = await sharp({
      create: { width: 2000, height: 1000, channels: 3, background: '#808080' },
    })
      .png()
      .toBuffer()
    const sha = 'e'.repeat(64)
    await storage.put('t/x/src', new Uint8Array(png), { contentType: 'image/png' })
    const record: AssetRecord = {
      id: 'a',
      tenantId: 'x',
      sha256: sha,
      storageKey: 't/x/src',
      contentType: 'image/png',
      byteSize: png.byteLength,
      originalName: null,
    }
    const thumbs = new ThumbnailService(storage)
    const [a, b] = await Promise.all([thumbs.render(record, 400), thumbs.render(record, 480)])
    expect(a?.width).toBe(480)
    expect(b?.body.byteLength).toBe(a?.body.byteLength)
    const meta = await sharp(a?.body as Uint8Array).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 480, 240])
    expect(await storage.head(thumbKey(sha, 480))).not.toBeNull()
    // 原图删掉后仍能从缓存读到
    await storage.delete('t/x/src')
    expect((await thumbs.render(record, 480))?.width).toBe(480)
    // 原图比档位小时不放大
    const small = await thumbs.render(
      { ...record, sha256: 'f'.repeat(64), storageKey: 'none' },
      240,
    )
    expect(small).toBeNull()
  })
})
