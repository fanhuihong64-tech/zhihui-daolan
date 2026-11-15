import { describe, expect, it } from 'vitest'
import {
  COMPRESS_MAX_EDGE,
  COMPRESS_TRIGGER_BYTES,
  compressDecision,
  pickSmaller,
  scaledSize,
} from '../src/upload/compress.ts'

describe('上传前压缩决策（B4-1）', () => {
  it('手机大照片：长边超 4096 或文件超 3MB 就缩到 4096', () => {
    expect(compressDecision({ type: 'image/jpeg', size: 23.5e6, longEdge: 6000 })).toEqual({
      action: 'resize',
      maxEdge: COMPRESS_MAX_EDGE,
      mime: 'image/jpeg',
      quality: 0.85,
    })
    expect(
      compressDecision({ type: 'image/jpeg', size: COMPRESS_TRIGGER_BYTES + 1, longEdge: 3000 }),
    ).toMatchObject({ action: 'resize', mime: 'image/jpeg' })
    // 4.8MB 但只有 1920 长边（导出过的图）：按大小照样重编码一次，省流量
    expect(compressDecision({ type: 'image/jpeg', size: 4.8e6, longEdge: 1920 })).toMatchObject({
      action: 'resize',
      maxEdge: 4096,
    })
  })

  it('小图不动：长边 ≤ 4096 且不到 3MB', () => {
    expect(compressDecision({ type: 'image/jpeg', size: 900_000, longEdge: 1920 })).toEqual({
      action: 'keep',
      reason: 'small',
    })
    // 不知道尺寸时只看大小，小文件不冒险重编码
    expect(compressDecision({ type: 'image/png', size: 400_000 })).toEqual({
      action: 'keep',
      reason: 'small',
    })
  })

  it('PNG/WebP 出 WebP（保留透明），JPEG 出 JPEG', () => {
    expect(compressDecision({ type: 'image/png', size: 21.1e6, longEdge: 4000 })).toMatchObject({
      mime: 'image/webp',
    })
    expect(compressDecision({ type: 'image/webp', size: 5e6, longEdge: 4000 })).toMatchObject({
      mime: 'image/webp',
    })
    expect(compressDecision({ type: 'image/jpeg', size: 5e6, longEdge: 4000 })).toMatchObject({
      mime: 'image/jpeg',
    })
  })

  it('GIF / SVG / HEIC / 视频 / 音频一律原样', () => {
    for (const type of [
      'image/gif',
      'image/svg+xml',
      'image/heic',
      'image/heif',
      'video/mp4',
      'audio/mpeg',
      '',
    ])
      expect(compressDecision({ type, size: 30e6, longEdge: 8000 })).toEqual({
        action: 'keep',
        reason: 'type',
      })
  })

  it('勾了「保留原图」就不压', () => {
    expect(
      compressDecision({ type: 'image/jpeg', size: 25e6, longEdge: 8000, keepOriginal: true }),
    ).toEqual({ action: 'keep', reason: 'original' })
  })

  it('缩图尺寸：只缩不放、保持比例、至少 1px', () => {
    expect(scaledSize(6000, 4000, 4096)).toEqual({ width: 4096, height: 2731 })
    expect(scaledSize(1080, 1920, 4096)).toEqual({ width: 1080, height: 1920 })
    expect(scaledSize(8000, 1000, 4096)).toEqual({ width: 4096, height: 512 })
    expect(scaledSize(1, 10000, 4096)).toEqual({ width: 1, height: 4096 })
  })

  it('压完反而更大就用原文件', () => {
    const original = { size: 100, name: 'a.jpg' }
    const bigger = { size: 120, name: 'a.webp' }
    const smaller = { size: 80, name: 'a.webp' }
    expect(pickSmaller(original, bigger)).toBe(original)
    expect(pickSmaller(original, smaller)).toBe(smaller)
  })
})
