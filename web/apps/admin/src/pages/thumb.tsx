import { Button, cx, icon } from '@zhijing/ui'
import { ImageOff, RotateCw } from 'lucide-react'
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react'

type State = 'loading' | 'slow' | 'loaded' | 'error'

/** 超过这个时长还没出图，告诉用户「正在生成」（第一次缩略大底图要几秒） */
const SLOW_MS = 1500

function withRetry(src: string, attempt: number, custom: boolean): string {
  if (attempt === 0 || custom) return src
  return `${src}${src.includes('?') ? '&' : '?'}r=${attempt}`
}

/**
 * 缩略图/预览图：统一的加载中、加载慢、失败可重试与淡入。
 * - 加载中：静态底色占位（不闪烁）；超过 1.5 秒显示「正在生成预览」；
 * - 失败：图标 + 一句话 + 「重试」（换个参数重新请求，绕开浏览器对失败响应的缓存）；
 * - 成功：图片淡入（减弱动效时时长由 token 缩短）。
 * 按宽高比占位，图片出来前后版面不跳。children 叠在图片上（点位墨点等），只在出图后显示。
 */
export function Thumb({
  src,
  alt = '',
  width,
  height,
  fit = 'cover',
  ratio: ratioProp,
  className,
  style,
  background = true,
  imgClassName,
  label = '预览图',
  children,
  compact = false,
  onRetry,
  onLoaded,
  testId,
}: {
  src: string | null | undefined
  alt?: string
  /** 原图宽高：只用来定宽高比 */
  width: number
  height: number
  fit?: 'cover' | 'contain'
  /** 容器宽高比（如 '4 / 3'）；不给时按原图宽高。图片始终按 fit 放进这个框 */
  ratio?: string
  className?: string
  /** 容器内联样式（如 maxHeight），与比例一起用时超出部分由 contain 留白 */
  style?: CSSProperties
  /** 容器是否铺底色：透明图（Logo）要透出下面的棋盘底，传 false */
  background?: boolean
  imgClassName?: string
  /** 失败提示里说的是什么图 */
  label?: string
  children?: ReactNode
  /** 小图（列表行里）：失败时只显示图标与重试按钮 */
  compact?: boolean
  /** 自己处理重试（如签名地址过期要重新取地址）；不给时换参数重新请求同一地址 */
  onRetry?: () => void
  onLoaded?: (img: HTMLImageElement) => void
  testId?: string
}) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<State>(src ? 'loading' : 'error')
  const img = useRef<HTMLImageElement>(null)

  // 换图或重试：回到加载中；浏览器缓存命中时 onLoad 可能早于挂载，补查一次 complete
  useEffect(() => {
    if (!src) {
      setState('error')
      return
    }
    const el = img.current
    if (el?.complete && el.naturalWidth > 0) {
      setState('loaded')
      return
    }
    setState('loading')
    const timer = window.setTimeout(() => setState((s) => (s === 'loading' ? 'slow' : s)), SLOW_MS)
    return () => window.clearTimeout(timer)
  }, [src, attempt])

  const ratio = ratioProp ?? `${width} / ${height}`
  return (
    <div
      data-thumb-state={state}
      className={cx('relative overflow-hidden', background && 'bg-surface-raised', className)}
      style={{ aspectRatio: ratio, ...style }}
    >
      {src && state !== 'error' && (
        <img
          ref={img}
          key={attempt}
          src={withRetry(src, attempt, Boolean(onRetry))}
          alt={alt}
          data-testid={testId}
          decoding="async"
          loading="lazy"
          onLoad={(e) => {
            setState('loaded')
            onLoaded?.(e.currentTarget)
          }}
          onError={() => setState('error')}
          className={cx(
            'absolute inset-0 size-full transition-opacity duration-(--zj-duration-slow) ease-standard',
            fit === 'cover' ? 'object-cover' : 'object-contain',
            state === 'loaded' ? 'opacity-100' : 'opacity-0',
            imgClassName,
          )}
        />
      )}
      {state === 'loaded' && children}
      {state === 'slow' && (
        <p
          role="status"
          className="absolute inset-x-0 bottom-0 px-3 py-2 text-caption text-text-muted"
        >
          正在生成{label}
        </p>
      )}
      {state === 'error' && (
        <div
          role="status"
          className="absolute inset-0 z-(--zj-z-raised) flex flex-col items-center justify-center gap-2 p-3 text-center"
        >
          <ImageOff {...icon} aria-hidden className="text-text-muted" />
          {!compact && (
            <p className="text-small text-text-muted">
              {src ? `${label}没加载出来` : `还没有${label}`}
            </p>
          )}
          {src && (
            <Button
              size="sm"
              variant="ghost"
              leading={<RotateCw {...icon} aria-hidden />}
              onClick={(e) => {
                // 卡片整体可点：重试不触发卡片
                e.preventDefault()
                e.stopPropagation()
                if (onRetry) onRetry()
                setAttempt((n) => n + 1)
              }}
            >
              重试
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
