/**
 * 图片缩略图派生（B4-1）：一次解码出三档 WebP。
 *
 * 改造前的做法是三档（320/960/1920）× 两种格式（WebP/AVIF），每一档都从原图重新解码，
 * AVIF 又慢又没人用（后台与内容包都只取 WebP）：23.5MB 照片光派生就 1957ms。
 * 现在：原图解码 + 旋转（EXIF 方向烘焙）后先缩到长边 1920，再从这一份继续缩 960、320，
 * 全程只解码一次、只出 WebP（q80），既快又省内存。
 *
 * 这里只放与 sharp 直接相关、可单测的部分；入库与状态流转在 library.pg.ts / uploads.pg.ts。
 */
import type { MediaVariantValue } from '@zhijing/db'
import sharp from 'sharp'

/** 缩略图宽度档：列表 320、详情 960、大屏 1920；不超过原图 */
export const THUMB_WIDTHS = [320, 960, 1920] as const

/** 长边上限：内容包与大屏用 1920，再大只费流量 */
export const THUMB_MAX_EDGE = 1920

/** WebP 质量：与原派生一致（80），肉眼与 85 无差别，体积小一截 */
const WEBP_QUALITY = 80

/** 单张图最大像素（2 亿），防解压炸弹 */
export const MAX_IMAGE_PIXELS = 200_000_000

/**
 * 该出哪几档：恰好小于原图宽度的档位，再补上原图宽度本身（不放大）。
 * 原图比 320 还窄时只出一档同宽。
 */
export function variantWidths(sourceWidth: number): number[] {
  if (!Number.isFinite(sourceWidth) || sourceWidth <= 0) return []
  const widths: number[] = THUMB_WIDTHS.filter((w) => w < sourceWidth)
  if (widths[widths.length - 1] !== sourceWidth) widths.push(sourceWidth)
  return [...new Set(widths)]
}

/** 落一份缩略图到对象存储；由调用方决定存哪儿（媒体库传 storeAsset 的包装） */
export type VariantStore = (
  data: Uint8Array,
  width: number,
  height: number,
) => Promise<{ assetId: string }>

/**
 * 原图 → 三档 WebP。只解码一次：先 rotate（按 EXIF 摆正）+ 缩到长边 1920，出最大那档；
 * 其余档位从这份已解码的 WebP 继续缩，不再碰原图。
 */
export async function renderWebpVariants(
  source: Uint8Array,
  store: VariantStore,
): Promise<MediaVariantValue[]> {
  const base = await sharp(source, { limitInputPixels: MAX_IMAGE_PIXELS })
    .rotate()
    .resize({
      width: THUMB_MAX_EDGE,
      height: THUMB_MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer({ resolveWithObject: true })
  const baseWidth = base.info.width
  if (!baseWidth) throw new Error('解不出图片尺寸（文件可能不是图片）')
  const widths = variantWidths(baseWidth)
  const variants: MediaVariantValue[] = []
  for (const width of widths) {
    const out =
      width === baseWidth
        ? { data: base.data, info: base.info }
        : await sharp(base.data)
            .resize({ width, withoutEnlargement: true })
            .webp({ quality: WEBP_QUALITY })
            .toBuffer({ resolveWithObject: true })
    const data = new Uint8Array(out.data)
    const stored = await store(data, out.info.width, out.info.height)
    variants.push({
      format: 'webp',
      width: out.info.width,
      height: out.info.height,
      assetId: stored.assetId,
      byteSize: data.byteLength,
    })
  }
  return variants.sort((a, b) => a.width - b.width)
}
