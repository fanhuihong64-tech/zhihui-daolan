import type { Media } from '@zhijing/contract'
import { cx, IconButton } from '@zhijing/ui'
import { ChevronLeft, ChevronRight, Download, Maximize, Minus, Plus, Scan, X } from 'lucide-react'
import { Dialog as D } from 'radix-ui'
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { assetUrl, thumbUrl } from '../api/client.ts'
import { formatBytes } from '../pages/content/shared.tsx'
import { useImageSample } from './sample.ts'
import {
  doubleTapScale,
  fitScale,
  type GestureState,
  gestureDown,
  gestureMove,
  gestureUp,
  needOriginal,
  type Point,
  type PointerSample,
  preloadWindow,
  type Size,
  stepScale,
  swipeIntent,
  type View,
  wheelScale,
  zoomAt,
} from './zoom.ts'

export type ViewerItem = {
  id: string
  title: string
  kind: 'image' | 'video'
  /** 原图地址（下载与 1:1 以上用） */
  src: string
  /** 960 档缩略图地址：打开先用它，放大到 1:1 附近再换原图 */
  thumb: string
  width: number | null
  height: number | null
  byteSize?: number | null
  contentType?: string | null
  /** 引用处数量 / 一句话用途（显示在信息栏） */
  refs?: number | null
  note?: string | null
}

/** 媒体 → 查看器条目：先 960 档，放大后再用原图 */
export function toViewerItem(m: Media): ViewerItem {
  const poster = m.kind === 'video' ? m.posterAssetId : null
  return {
    id: m.id,
    title: m.title,
    kind: m.kind === 'video' ? 'video' : 'image',
    src: assetUrl(m.assetId),
    thumb: poster ? thumbUrl(poster, 960) : thumbUrl(m.assetId, 960),
    width: m.width,
    height: m.height,
    byteSize: m.byteSize,
    contentType: m.contentType,
    refs: m.refCount,
  }
}

const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))

const iconSize = { size: 18, strokeWidth: 1.5 } as const

/**
 * 全屏看图：深底、缩放（滚轮 / 双指捏合 / 双击 / 按钮）、拖动、← → 切换、缩略条、Esc 关闭。
 * - 打开先用 960 档（已缓存时首图 ≤ 300ms），放大到 1 屏像素≈1 图像素才换原图，不预载整组原图；
 * - 同一时刻最多保留当前与前后各 1 张的解码（preloadWindow），快速翻页不会把整组原图留在内存；
 * - 焦点由 Radix Dialog 管：Tab 在按钮间循环，关闭后回到触发的卡片；Esc 只关最上层；
 * - 减弱动效（zj.motion=reduce）时不做缩放过渡。
 */
export function MediaViewer({
  open,
  items,
  index,
  onIndexChange,
  onClose,
  label = '图片',
}: {
  open: boolean
  items: readonly ViewerItem[]
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
  label?: string
}) {
  const item = items[Math.min(index, items.length - 1)]
  const stage = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<Size>({ width: 0, height: 0 })
  const [loadedSize, setLoadedSize] = useState<Size | null>(null)
  const [view, setView] = useState<View>({ scale: 0, x: 0, y: 0 })
  const [showOriginal, setShowOriginal] = useState(false)
  const [originalReady, setOriginalReady] = useState(false)
  const gesture = useRef<GestureState>({ mode: 'idle' })
  const pointers = useRef(new Map<number, PointerSample>())
  const lastTap = useRef(0)
  /** 关闭后焦点回到触发的卡片（没有 D.Trigger，Radix 不会自己记） */
  const returnTo = useRef<HTMLElement | null>(null)
  // 布局阶段先记住触发元素，Radix 的自动聚焦在被动副作用里，晚于这里
  useLayoutEffect(() => {
    if (!open) return
    returnTo.current = document.activeElement as HTMLElement | null
  }, [open])
  useEffect(() => {
    if (open) return
    const el = returnTo.current
    returnTo.current = null
    if (el && document.contains(el)) el.focus({ preventScroll: true })
  }, [open])

  // 透明图（Logo）：在大图后面铺棋盘，深色 Logo 用浅棋盘，否则黑底上看不见
  const sample = useImageSample(
    item?.thumb,
    open && item?.kind === 'image' && item?.contentType === 'image/png',
  )
  const plate = sample?.hasAlpha ? ((sample.luminance ?? 1) >= 0.5 ? 'dark' : 'light') : null
  const image: Size = useMemo(
    () => ({
      width: item?.width ?? loadedSize?.width ?? 4,
      height: item?.height ?? loadedSize?.height ?? 3,
    }),
    [item?.width, item?.height, loadedSize],
  )
  const fit = fitScale(image, box)
  const isVideo = item?.kind === 'video'
  const canPan = !isVideo && view.scale > fit + 0.001

  // 舞台尺寸：ref 回调里量一次，之后交给 ResizeObserver（弹层是 Portal 挂载，effect 里可能还拿不到节点）
  const stageObserver = useRef<ResizeObserver | null>(null)
  const setStage = useCallback((el: HTMLDivElement | null) => {
    stageObserver.current?.disconnect()
    stageObserver.current = null
    stage.current = el
    if (!el) return
    const measure = () => setBox({ width: el.clientWidth, height: el.clientHeight })
    measure()
    stageObserver.current = new ResizeObserver(measure)
    stageObserver.current.observe(el)
  }, [])

  // 换图 / 尺寸变化：回到适合屏幕（尺寸已知后才设，避免 4×3 占位闪一下）
  const resetKey = `${item?.id ?? ''}:${box.width}x${box.height}:${image.width}x${image.height}`
  const lastReset = useRef('')
  useEffect(() => {
    if (!open || box.width === 0 || image.width <= 4) return
    if (lastReset.current === resetKey) return
    lastReset.current = resetKey
    const scale = fitScale(image, box)
    setView({
      scale,
      x: (box.width - image.width * scale) / 2,
      y: (box.height - image.height * scale) / 2,
    })
  }, [open, resetKey, box, image])

  // 换图时丢掉上一张的「原图」与自然尺寸
  useEffect(() => {
    setShowOriginal(false)
    setOriginalReady(false)
    setLoadedSize(null)
  }, [item?.id])

  // 放大到 1 屏像素≈1 图像素才加载原图
  const shouldUseOriginal =
    item?.kind === 'image' &&
    needOriginal({
      scale: view.scale,
      pixelRatio: typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1,
      thumbWidth: 960,
      imageWidth: image.width,
    })
  useEffect(() => {
    if (!shouldUseOriginal) return
    setShowOriginal(true)
  }, [shouldUseOriginal])

  // 预载当前与前后各 1 张（最多 3 张），离开窗口的清掉 src 释放解码
  const preloaded = useRef(new Map<number, HTMLImageElement>())
  useEffect(() => {
    if (!open) return
    const keep = new Set(preloadWindow(index, items.length))
    for (const [i, img] of preloaded.current) {
      if (keep.has(i)) continue
      img.src = ''
      preloaded.current.delete(i)
    }
    for (const i of keep) {
      const it = items[i]
      if (it?.kind !== 'image' || preloaded.current.has(i)) continue
      const img = new Image()
      img.decoding = 'async'
      img.src = it.thumb
      preloaded.current.set(i, img)
    }
  }, [open, index, items])

  useEffect(() => {
    if (!open) {
      gesture.current = { mode: 'idle' }
      pointers.current.clear()
    }
  }, [open])

  const go = useCallback(
    (delta: number) => {
      if (items.length < 2) return
      const next = (index + delta + items.length) % items.length
      onIndexChange(next)
    },
    [index, items.length, onIndexChange],
  )

  const zoomTo = useCallback(
    (next: number, point?: Point) => {
      const center = point ?? { x: box.width / 2, y: box.height / 2 }
      setView((v) => zoomAt(v, center, next, image, box))
    },
    // zoomAt 只依赖传入值
    [box, image],
  )

  // 滚轮：原生监听（被动监听里 preventDefault 无效）并只作用于图片区
  useEffect(() => {
    const el = stage.current
    if (!el || !open || isVideo) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault()
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const point = { x: e.clientX - rect.left, y: e.clientY - rect.top }
      setView((v) => zoomAt(v, point, wheelScale(v.scale, e.deltaY, fit), image, box))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [open, isVideo, fit, image, box])

  const localPoint = (e: { clientX: number; clientY: number }): Point => {
    const rect = stage.current?.getBoundingClientRect()
    if (!rect) return { x: e.clientX, y: e.clientY }
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const onPointerDown = (e: ReactPointerEvent) => {
    if (isVideo) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const point = localPoint(e)
    const sample: PointerSample = { ...point, id: e.pointerId }
    pointers.current.set(e.pointerId, sample)
    const result = gestureDown(gesture.current, sample, view, fit)
    gesture.current = result.state
    if (result.view) setView(result.view)
    // 双击 / 双指的第二次落下：切换 1× ↔ 2×
    if (e.pointerType !== 'mouse') {
      const now = performance.now()
      if (now - lastTap.current < 300) {
        setView((v) => zoomAt(v, point, doubleTapScale(v.scale, fit), image, box))
        lastTap.current = 0
      } else {
        lastTap.current = now
      }
    }
  }

  const onPointerMove = (e: ReactPointerEvent) => {
    if (isVideo || !pointers.current.has(e.pointerId)) return
    const sample: PointerSample = { ...localPoint(e), id: e.pointerId }
    pointers.current.set(e.pointerId, sample)
    const result = gestureMove(gesture.current, sample, image, box)
    gesture.current = result.state
    if (result.view) setView(result.view)
  }

  const endPointer = (e: ReactPointerEvent) => {
    if (isVideo) return
    pointers.current.delete(e.pointerId)
    const before = view
    const result = gestureUp(gesture.current, e.pointerId, before)
    gesture.current = result.state
    if (result.swipe) {
      const atFit = Math.abs(before.scale - fit) < 0.01
      if (atFit) {
        const intent = swipeIntent(result.swipe.dx, result.swipe.dy)
        if (intent === 'next') go(1)
        else if (intent === 'prev') go(-1)
        else if (intent === 'close') onClose()
      }
    }
  }

  const onDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (isVideo) return
    const point = localPoint(e)
    setView((v) => zoomAt(v, point, doubleTapScale(v.scale, fit), image, box))
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (isEditable(e.target)) return
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      go(1)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      go(-1)
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault()
      if (!isVideo) zoomTo(stepScale(view.scale, 1, fit))
    } else if (e.key === '-') {
      e.preventDefault()
      if (!isVideo) zoomTo(stepScale(view.scale, -1, fit))
    } else if (e.key === '0') {
      e.preventDefault()
      if (!isVideo) zoomTo(fit)
    } else if (e.key === '1') {
      e.preventDefault()
      if (!isVideo) zoomTo(1)
    }
  }

  if (!item) return null
  const percent = Math.round((view.scale || fit || 1) * 100)
  const sizeText = item.width && item.height ? `${item.width}×${item.height}` : null
  const meta = [
    sizeText,
    item.byteSize ? formatBytes(item.byteSize) : null,
    item.contentType,
    item.refs ? `引用 ${item.refs} 处` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const stageClass = cx(
    'relative min-h-0 flex-1 overflow-hidden',
    !isVideo && (canPan ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'),
  )

  return (
    <D.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-(--zj-z-modal-stacked) bg-surface-overlay" />
        <D.Content asChild aria-label={`${label}查看器`}>
          <div
            data-theme="dark"
            data-testid="media-viewer"
            data-scale={view.scale}
            data-box={`${box.width}x${box.height}`}
            data-image={`${image.width}x${image.height}`}
            role="dialog"
            aria-modal="true"
            onKeyDown={onKeyDown}
            className="fixed inset-0 z-(--zj-z-modal-stacked) flex flex-col bg-surface-page text-text-primary outline-hidden"
          >
            <D.Title className="sr-only">{item.title}</D.Title>
            <D.Description className="sr-only">
              {items.length > 1 ? `第 ${index + 1} 张，共 ${items.length} 张。` : ''}
              方向键切换，加减号缩放，Esc 关闭
            </D.Description>

            <header className="flex items-center gap-3 px-4 pt-4 tablet:px-6">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-body text-text-primary">{item.title}</span>
                <span className="flex gap-2 truncate font-mono text-caption text-text-secondary tabular-nums">
                  {items.length > 1 && (
                    <span>
                      {index + 1} / {items.length}
                    </span>
                  )}
                  {meta && <span className="truncate">{meta}</span>}
                </span>
              </div>
              <D.Close asChild>
                <IconButton label="关闭（Esc）" size="lg">
                  <X {...iconSize} aria-hidden />
                </IconButton>
              </D.Close>
            </header>

            <div className="relative flex min-h-0 flex-1 items-stretch">
              {items.length > 1 && (
                <IconButton
                  label="上一张（←）"
                  size="lg"
                  onClick={() => go(-1)}
                  className="absolute top-1/2 left-2 z-(--zj-z-raised) -translate-y-1/2 bg-surface-card/90"
                >
                  <ChevronLeft {...iconSize} aria-hidden />
                </IconButton>
              )}
              <div
                ref={setStage}
                className={stageClass}
                data-testid="media-viewer-stage"
                role="application"
                aria-label="图片缩放与拖动，方向键切换"
                style={{ touchAction: 'none' }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endPointer}
                onPointerCancel={endPointer}
                onDoubleClick={onDoubleClick}
              >
                {isVideo ? (
                  <div className="flex size-full items-center justify-center p-4">
                    <video
                      key={item.id}
                      src={item.src}
                      controls
                      autoPlay
                      playsInline
                      className="max-h-full max-w-full"
                    >
                      <track kind="captions" />
                    </video>
                  </div>
                ) : view.scale > 0 ? (
                  <div
                    className={cx(
                      'absolute top-0 left-0 will-change-transform',
                      plate && 'zj-media-checker',
                    )}
                    data-theme={plate ?? undefined}
                    style={
                      {
                        width: image.width,
                        height: image.height,
                        transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale || fit})`,
                        transformOrigin: '0 0',
                      } as CSSProperties
                    }
                  >
                    <img
                      src={item.thumb}
                      alt={item.title}
                      draggable={false}
                      className="absolute inset-0 size-full select-none"
                      onLoad={(e) => {
                        if (item.width && item.height) return
                        const el = e.currentTarget
                        if (el.naturalWidth > 0)
                          setLoadedSize({ width: el.naturalWidth, height: el.naturalHeight })
                      }}
                    />
                    {showOriginal && (
                      <img
                        src={item.src}
                        alt=""
                        aria-hidden
                        draggable={false}
                        className={cx(
                          'absolute inset-0 size-full select-none transition-opacity duration-(--zj-duration-slow)',
                          originalReady ? 'opacity-100' : 'opacity-0',
                        )}
                        onLoad={() => setOriginalReady(true)}
                      />
                    )}
                  </div>
                ) : null}

                {!isVideo && showOriginal && !originalReady && (
                  <p
                    role="status"
                    className="pointer-events-none absolute inset-x-0 top-3 mx-auto w-fit rounded-tag bg-surface-card/90 px-3 py-1 text-caption text-text-secondary"
                  >
                    正在载入原图…
                  </p>
                )}
              </div>
              {items.length > 1 && (
                <IconButton
                  label="下一张（→）"
                  size="lg"
                  onClick={() => go(1)}
                  className="absolute top-1/2 right-2 z-(--zj-z-raised) -translate-y-1/2 bg-surface-card/90"
                >
                  <ChevronRight {...iconSize} aria-hidden />
                </IconButton>
              )}
            </div>

            <footer className="flex flex-col gap-3 px-4 pb-4 tablet:px-6">
              {!isVideo && (
                <div className="flex flex-wrap items-center gap-2">
                  <IconButton
                    label="缩小（-）"
                    onClick={() => zoomTo(stepScale(view.scale, -1, fit))}
                  >
                    <Minus {...iconSize} aria-hidden />
                  </IconButton>
                  <span
                    className="w-(--zj-layout-tooltip) text-center font-mono text-caption text-text-secondary tabular-nums"
                    data-testid="media-viewer-scale"
                  >
                    {percent}%
                  </span>
                  <IconButton
                    label="放大（+）"
                    onClick={() => zoomTo(stepScale(view.scale, 1, fit))}
                  >
                    <Plus {...iconSize} aria-hidden />
                  </IconButton>
                  <button
                    type="button"
                    onClick={() => zoomTo(fit)}
                    className="inline-flex items-center gap-2 rounded-control px-3 py-2 text-small text-text-secondary hover:bg-surface-hover hover:text-text-primary"
                  >
                    <Maximize {...iconSize} aria-hidden /> 适合屏幕
                  </button>
                  <button
                    type="button"
                    onClick={() => zoomTo(1)}
                    className="inline-flex items-center gap-2 rounded-control px-3 py-2 text-small text-text-secondary hover:bg-surface-hover hover:text-text-primary"
                  >
                    <Scan {...iconSize} aria-hidden /> 1:1
                  </button>
                </div>
              )}
              <div className="flex flex-wrap items-end gap-3">
                {items.length > 1 ? (
                  <ul className="flex min-w-0 flex-1 gap-2 overflow-x-auto" aria-label="同组图片">
                    {items.map((it, i) => (
                      <li key={it.id} className="shrink-0">
                        <button
                          type="button"
                          aria-label={`第 ${i + 1} 张：${it.title}`}
                          aria-current={i === index || undefined}
                          onClick={() => onIndexChange(i)}
                          className={cx(
                            'size-12 overflow-hidden rounded-tag border bg-surface-raised',
                            i === index
                              ? 'border-accent-primary'
                              : 'border-line-hairline hover:border-line-strong',
                          )}
                        >
                          {it.kind === 'image' ? (
                            <img
                              src={it.thumb}
                              alt=""
                              className="size-full object-contain"
                              loading="lazy"
                            />
                          ) : (
                            <span className="flex size-full items-center justify-center text-caption text-text-muted">
                              视频
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="min-w-0 flex-1 text-caption text-text-secondary">
                    {item.note && <span className="truncate">{item.note}</span>}
                  </div>
                )}
                <a
                  href={item.src}
                  download
                  className="inline-flex shrink-0 items-center gap-2 rounded-control px-3 py-2 text-small text-text-secondary hover:bg-surface-hover hover:text-text-primary"
                >
                  <Download {...iconSize} aria-hidden /> 下载原图
                </a>
              </div>
            </footer>
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}
