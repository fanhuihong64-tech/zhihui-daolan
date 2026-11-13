import { MemoryObjectStorage } from '@zhijing/storage'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { renderWebpVariants, variantWidths } from '../src/modules/media/derive.js'

/** 一张纯色图（能控宽高与透明通道），不依赖外部素材 */
async function image(width: number, height: number, alpha = false) {
  return sharp({
    create: {
      width,
      height,
      channels: alpha ? 4 : 3,
      background: alpha ? { r: 20, g: 20, b: 20, alpha: 0.4 } : '#8a8a8a',
    },
  })
    .png()
    .toBuffer()
}

describe('缩略图派生（B4-1）', () => {
  it('档位：不超过原图，且带上原图本身这一档', () => {
    expect(variantWidths(4000)).toEqual([320, 960, 1920, 4000])
    expect(variantWidths(2000)).toEqual([320, 960, 1920, 2000])
    expect(variantWidths(1920)).toEqual([320, 960, 1920])
    expect(variantWidths(500)).toEqual([320, 500])
    expect(variantWidths(200)).toEqual([200])
    expect(variantWidths(0)).toEqual([])
  })

  it('一次解码出三档 WebP，不放大，长边封顶 1920', async () => {
    const storage = new MemoryObjectStorage()
    const source = new Uint8Array(await image(4000, 3000))
    const widths: number[] = []
    const variants = await renderWebpVariants(source, async (data, width) => {
      widths.push(width)
      const key = `thumb-${width}.webp`
      await storage.put(key, data, { contentType: 'image/webp' })
      return { assetId: key }
    })
    // 原图 4000 宽 → 最大那档封顶 1920，再往下 960、320（由小到大依次出）
    expect(widths).toEqual([320, 960, 1920])
    expect(variants.map((v) => v.width)).toEqual([320, 960, 1920])
    expect(variants.every((v) => v.format === 'webp')).toBe(true)
    // 每档都是 WebP，比例保持 4:3
    for (const variant of variants) {
      const stored = await storage.get(variant.assetId)
      const meta = await sharp(stored?.body as Uint8Array).metadata()
      expect(meta.format).toBe('webp')
      expect(Math.round((meta.height / meta.width) * 100)).toBe(75)
      expect(variant.byteSize).toBeGreaterThan(0)
    }
  })

  it('原图比 320 窄时只出一档同宽，不生成 AVIF', async () => {
    const variants = await renderWebpVariants(
      new Uint8Array(await image(200, 120)),
      async (data, width) => {
        expect(data.byteLength).toBeGreaterThan(0)
        return { assetId: String(width) }
      },
    )
    expect(variants.map((v) => [v.format, v.width, v.height])).toEqual([['webp', 200, 120]])
  })

  it('破图给一句人话错误（后台卡片显示原因）', async () => {
    await expect(
      renderWebpVariants(new Uint8Array([1, 2, 3, 4]), async () => ({ assetId: 'x' })),
    ).rejects.toThrow()
  })
})
