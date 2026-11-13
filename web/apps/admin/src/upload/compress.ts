/**
 * 上传前压缩（B4-1）：手机照片原样上传是「很慢」的头号原因——4000–8000 px、5–25 MB，
 * 跨境 5 Mbps 上行要几十秒，服务端还要再解码。这里在浏览器里先缩到长边 4096（覆盖 4K 屏），
 * 照片转 JPEG q0.85，带透明的 PNG/WebP 转 WebP（保留透明通道）。
 *
 * 不压的：GIF（动图）、SVG（矢量）、HEIC（浏览器解不了，交给服务端 sharp）、视频、音频；
 * 用户勾了「保留原图」也不压。压完反而更大就用原文件。
 *
 * 决策函数是纯函数（单测覆盖），真正解码走 createImageBitmap + OffscreenCanvas（Worker 里也可用）。
 */

/** 长边上限：4096 够 4K 屏，再大只费流量 */
export const COMPRESS_MAX_EDGE = 4096
/** 超过这个大小才考虑压缩（3 MB） */
export const COMPRESS_TRIGGER_BYTES = 3 * 1024 * 1024
/** JPEG / WebP 质量 */
export const COMPRESS_QUALITY = 0.85
/** 超过这个大小的文件不在浏览器里算哈希（算不动，也传不动秒传那点便宜） */
export const HASH_MAX_BYTES = 200 * 1024 * 1024

/** 能压的类型：照片类位图。GIF/SVG/HEIC 一律原样（动图、矢量、浏览器解不了） */
const COMPRESSIBLE = new Set(['image/jpeg', 'image/png', 'image/webp'])

export type CompressDecision =
  | { action: 'keep'; reason: 'original' | 'type' | 'small' }
  | {
      action: 'resize'
      maxEdge: number
      mime: 'image/jpeg' | 'image/webp'
      quality: number
    }

/**
 * 压不压、压成什么：
 * - 勾了「保留原图」→ keep；
 * - 不是照片类位图 → keep；
 * - 长边已知且不超过 4096、文件也不到 3 MB → keep；长边未知时只看大小（小文件不冒险重编码）；
 * - 其余 → 缩到长边 4096：JPEG 出 JPEG，PNG/WebP 出 WebP（保透明）。
 */
export function compressDecision(input: {
  type: string
  size: number
  longEdge?: number | null | undefined
  keepOriginal?: boolean
}): CompressDecision {
  if (input.keepOriginal) return { action: 'keep', reason: 'original' }
  if (!COMPRESSIBLE.has(input.type)) return { action: 'keep', reason: 'type' }
  const longEdge = input.longEdge ?? null
  const smallFile = input.size <= COMPRESS_TRIGGER_BYTES
  if (smallFile && (longEdge === null || longEdge <= COMPRESS_MAX_EDGE))
    return { action: 'keep', reason: 'small' }
  return {
    action: 'resize',
    maxEdge: COMPRESS_MAX_EDGE,
    mime: input.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp',
    quality: COMPRESS_QUALITY,
  }
}

/** 缩小后的尺寸：只缩不放，四舍五入到整数，至少 1 px */
export function scaledSize(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  const long = Math.max(width, height)
  if (long <= maxEdge)
    return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) }
  const scale = maxEdge / long
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** 压完反而更大：用原文件（体积优先，质量上原图也不差） */
export function pickSmaller<T extends { size: number }>(original: T, compressed: T): T {
  return compressed.size < original.size ? compressed : original
}

/** 浏览器能力注入点：单测用假的替代，浏览器里用真的 */
export interface CompressEnv {
  decode(
    file: File,
  ): Promise<{ source: CanvasImageSource; width: number; height: number; close?: () => void }>
  draw(
    source: CanvasImageSource,
    width: number,
    height: number,
    mime: string,
    quality: number,
  ): Promise<Blob>
}

export function browserCompressEnv(): CompressEnv {
  return {
    async decode(file) {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      }
    },
    async draw(source, width, height, mime, quality) {
      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height)
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new Error('画布不可用')
        ctx.drawImage(source, 0, 0, width, height)
        return canvas.convertToBlob({ type: mime, quality })
      }
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('画布不可用')
      ctx.drawImage(source, 0, 0, width, height)
      return new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('导出失败'))),
          mime,
          quality,
        ),
      )
    },
  }
}

export interface CompressResult {
  file: File
  /** 是否真的重编码了 */
  compressed: boolean
  originalSize: number
  width: number | null
  height: number | null
}

/**
 * 按决策压一个文件。解码失败（损坏、浏览器不认识的 HEIC）就返回原文件，不挡上传。
 * 输出文件名换成同名的 .jpg/.webp（服务端按内容看格式，文件名只是给人看的）。
 */
export async function compressFile(
  file: File,
  options: { keepOriginal?: boolean; env?: CompressEnv } = {},
): Promise<CompressResult> {
  const env = options.env ?? browserCompressEnv()
  const untouched = (): CompressResult => ({
    file,
    compressed: false,
    originalSize: file.size,
    width: null,
    height: null,
  })
  const first = compressDecision({
    type: file.type,
    size: file.size,
    ...(options.keepOriginal ? { keepOriginal: true } : {}),
  })
  if (first.action === 'keep') return untouched()
  let decoded: Awaited<ReturnType<CompressEnv['decode']>>
  try {
    decoded = await env.decode(file)
  } catch {
    return untouched()
  }
  try {
    const size = scaledSize(decoded.width, decoded.height, first.maxEdge)
    const decision = compressDecision({
      type: file.type,
      size: file.size,
      longEdge: Math.max(decoded.width, decoded.height),
      ...(options.keepOriginal ? { keepOriginal: true } : {}),
    })
    if (decision.action === 'keep')
      return { ...untouched(), width: decoded.width, height: decoded.height }
    const blob = await env.draw(
      decoded.source,
      size.width,
      size.height,
      decision.mime,
      decision.quality,
    )
    const ext = decision.mime === 'image/jpeg' ? '.jpg' : '.webp'
    const name = file.name.replace(/\.[^.]+$/, '') + ext
    const candidate = new File([blob], name, {
      type: decision.mime,
      lastModified: file.lastModified,
    })
    const chosen = pickSmaller(file, candidate)
    return {
      file: chosen,
      compressed: chosen === candidate,
      originalSize: file.size,
      width: size.width,
      height: size.height,
    }
  } catch {
    return untouched()
  } finally {
    decoded.close?.()
  }
}

/** 文件内容的 SHA-256（hex）；太大或环境不支持时返回 null（走「不秒传」的普通上传） */
export async function sha256Hex(
  file: File,
  subtle: SubtleCrypto | undefined = globalThis.crypto?.subtle,
): Promise<string | null> {
  if (!subtle || file.size > HASH_MAX_BYTES) return null
  const digest = await subtle.digest('SHA-256', await file.arrayBuffer())
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
