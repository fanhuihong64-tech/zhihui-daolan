import { useEffect, useState } from 'react'

export type ImageSample = { luminance: number; hasAlpha: boolean }

/**
 * 采样一张图（24×24）：平均亮度（0 黑 → 1 白）与有没有透明像素。
 * 光看 content-type 判断不了 PNG 是不是透明底（照片也可能是 PNG），所以真读一遍像素。
 * 同源图片才读得到像素；跨域或解码失败返回 null，调用方按「不透明」处理。
 */
export async function sampleImage(src: string): Promise<ImageSample | null> {
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = src
    await img.decode()
    const side = 24
    const canvas = document.createElement('canvas')
    canvas.width = side
    canvas.height = side
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, side, side)
    const { data } = ctx.getImageData(0, 0, side, side)
    let sum = 0
    let weight = 0
    let hasAlpha = false
    for (let i = 0; i < data.length; i += 4) {
      const raw = data[i + 3] ?? 0
      if (raw < 240) hasAlpha = true
      const alpha = raw / 255
      if (alpha < 0.12) continue
      const r = data[i] ?? 0
      const g = data[i + 1] ?? 0
      const b = data[i + 2] ?? 0
      sum += (0.2126 * r + 0.7152 * g + 0.0722 * b) * alpha
      weight += alpha
    }
    if (weight === 0) return { luminance: 1, hasAlpha: true }
    return { luminance: sum / weight / 255, hasAlpha }
  } catch {
    return null
  }
}

/** 采样的 React 包装：地址或开关变了重新采；不采样时返回 null */
export function useImageSample(
  src: string | null | undefined,
  enabled: boolean,
): ImageSample | null {
  const [sample, setSample] = useState<ImageSample | null>(null)
  useEffect(() => {
    setSample(null)
    if (!enabled || !src) return
    let live = true
    void sampleImage(src).then((s) => {
      if (live && s) setSample(s)
    })
    return () => {
      live = false
    }
  }, [src, enabled])
  return sample
}
