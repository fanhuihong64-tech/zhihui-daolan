import type { Media } from '@zhijing/contract'
import { cx } from '@zhijing/ui'
import { type CSSProperties, type ReactNode, useState } from 'react'
import { thumbUrl } from '../api/client.ts'
import { Thumb } from '../pages/thumb.tsx'
import { useImageSample } from './sample.ts'

/** 缩略档位：列表卡片用 320，详情用 960；服务端按 320 / 960 / 1600 三档缓存 */
export type ThumbTier = 320 | 960

type ThumbSource = Pick<
  Media,
  'assetId' | 'thumbAssetId' | 'posterAssetId' | 'kind' | 'contentType' | 'width' | 'height'
> & { title?: string }

/**
 * 媒体 → 缩略图地址。
 * 图片走按需缩略（原图不进 <img>）；视频用上传时截的封面帧；音频没有图。
 * 有上传时生成的 thumbAssetId（约 320 宽）时优先用它，省一次服务端缩放。
 */
export function mediaThumbUrl(m: ThumbSource, tier: ThumbTier = 320): string | null {
  if (m.kind === 'audio') return null
  if (m.kind === 'video') return m.posterAssetId ? thumbUrl(m.posterAssetId, tier) : null
  if (m.thumbAssetId && tier <= 320) return thumbUrl(m.thumbAssetId, tier)
  return thumbUrl(m.assetId, tier)
}

const RATIO: Record<string, string> = {
  auto: '',
  '4/3': '4 / 3',
  '1/1': '1 / 1',
  '3/2': '3 / 2',
  '16/9': '16 / 9',
  '3/4': '3 / 4',
}

/**
 * 统一的图片卡片：固定比例容器 + object-contain 居中，不裁图（竖图左右留白、Logo 完整）。
 * 透明图（Logo、带 alpha 的 PNG/WebP）铺浅棋盘底；按图片平均亮度自动换深棋盘，浅色 Logo 不糊在浅底上。
 * 加载中 / 加载慢 / 失败重试沿用 Thumb，不另起一套。
 * 右下角可选尺寸角标（卡片里信息太多时不放）。
 */
export function MediaThumb({
  media,
  src,
  tier = 320,
  ratio = '4/3',
  alt,
  label = '图片',
  transparent,
  surface = 'auto',
  badge,
  className,
  style,
  imgClassName,
  children,
  testId,
  onClick,
  onLoaded,
}: {
  media?: ThumbSource | null
  /** 已经算好的图片地址（品牌 Logo、设备截屏等没有 Media 记录的地方） */
  src?: string | null
  tier?: ThumbTier
  ratio?: keyof typeof RATIO
  alt?: string
  label?: string
  /** 透明底图：传 false 可强制不铺棋盘（如品牌页自带深浅底） */
  transparent?: boolean
  /** auto = 按图片明暗选棋盘深浅；light / dark = 指定；none = 不铺 */
  surface?: 'auto' | 'light' | 'dark' | 'none'
  /** 右下角角标（如「1600×480」）；true 用 media 的尺寸 */
  badge?: boolean | string
  className?: string
  style?: CSSProperties
  imgClassName?: string
  children?: ReactNode
  testId?: string
  onClick?: () => void
  onLoaded?: (img: HTMLImageElement) => void
}) {
  const url = src ?? (media ? mediaThumbUrl(media, tier) : null)
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null)
  const intrinsicW = media?.width ?? natural?.width ?? 4
  const intrinsicH = media?.height ?? natural?.height ?? 3
  // 只有 PNG 可能是透明底；其余不采样，避免网格里每张图都多解码一次。
  // 有透明像素才铺棋盘；铺的时候按平均亮度选深 / 浅（浅色 Logo 用深棋盘，深色 Logo 用浅棋盘）。
  const sampled = useImageSample(
    url,
    surface !== 'none' && transparent !== false && media?.contentType === 'image/png',
  )
  const hasAlpha = transparent === true || sampled?.hasAlpha === true
  const tone =
    surface === 'none' || !hasAlpha
      ? null
      : surface === 'light' || surface === 'dark'
        ? surface
        : (sampled?.luminance ?? 1) >= 0.5
          ? 'dark'
          : 'light'
  const size =
    badge === true
      ? media?.width && media.height
        ? `${media.width}×${media.height}`
        : null
      : typeof badge === 'string'
        ? badge
        : null

  return (
    <div
      className={cx(
        'relative overflow-hidden rounded-card border border-line-hairline',
        tone ? 'zj-media-checker' : surface === 'none' ? 'bg-transparent' : 'bg-surface-raised',
        className,
      )}
      data-contrast={tone === 'dark' ? 'invert' : undefined}
      data-testid={testId}
    >
      <Thumb
        src={url}
        alt={alt ?? media?.title ?? ''}
        width={intrinsicW}
        height={intrinsicH}
        {...(ratio === 'auto' && !media?.width && !natural
          ? { ratio: '4 / 3' }
          : RATIO[ratio]
            ? { ratio: RATIO[ratio] }
            : {})}
        onLoaded={(img) => {
          if (ratio === 'auto' && !natural && img.naturalWidth > 0)
            setNatural({ width: img.naturalWidth, height: img.naturalHeight })
          onLoaded?.(img)
        }}
        fit="contain"
        label={label}
        compact
        background={false}
        style={style}
        imgClassName={cx('p-2', imgClassName)}
      />
      {onClick && (
        <button
          type="button"
          aria-label={`查看大图${alt ? `：${alt}` : ''}`}
          onClick={onClick}
          className="absolute inset-0 cursor-zoom-in rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-primary"
        />
      )}
      {size && (
        <span className="pointer-events-none absolute right-2 bottom-2 rounded-tag bg-surface-card/90 px-2 py-1 font-mono text-caption text-text-secondary tabular-nums">
          {size}
        </span>
      )}
      {children}
    </div>
  )
}
