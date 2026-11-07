import type { Device, Poi, Route } from '@zhijing/contract'
import { cx, focusRing, IconButton, icon } from '@zhijing/ui'
import { Maximize, Minus, Plus } from 'lucide-react'
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

/** 视图：屏幕坐标 = 底图像素 × k + (x, y) */
interface View {
  k: number
  x: number
  y: number
}

export interface SpaceMapProps {
  basemapUrl: string
  compassUrl?: string | undefined
  width: number
  height: number
  pois: readonly Poi[]
  routes: readonly Route[]
  devices: readonly Device[]
  showRoutes: boolean
  selectedId: string | null
  onSelect: (id: string | null) => void
  /** 每次变化都把该点位移到视图中央（列表里点选时用）；初次进入只适配全图 */
  focus?: { id: string; nonce: number } | null
  className?: string
  /** 容器高度按底图宽高比取（随宽度变化），适配全图时正好铺满、没有上下空白 */
  fitToBasemap?: boolean
}

const MAX_SCALE = 2
/** 拖动超过这个距离（px）才算平移，否则算点击 */
const DRAG_THRESHOLD = 4
/** 视口外多画一圈，平移时边缘不闪 */
const CULL_MARGIN = 48
/** 点位避让格（屏幕 px）：同一格里只画一个完整点位，其余缩成浅色小点，放大后自然展开 */
const DECLUTTER_CELL = 18

/**
 * 按当前视图给点位分"完整显示 / 弱化"两档。优先级：选中的 > 有介绍的（多为主要景点）> 编号靠前的。
 * 只看屏幕上的密度，不依赖具体类型编号，换一个项目也成立。
 */
function declutter(pois: readonly Poi[], v: View, selectedId: string | null): Set<string> {
  const ranked = [...pois].sort(
    (a, b) =>
      Number(b.id === selectedId) - Number(a.id === selectedId) ||
      Number(Boolean(b.intro)) - Number(Boolean(a.intro)) ||
      a.id.localeCompare(b.id),
  )
  const taken = new Set<string>()
  const shown = new Set<string>()
  for (const p of ranked) {
    const cx = Math.floor((p.pixel.x * v.k + v.x) / DECLUTTER_CELL)
    const cy = Math.floor((p.pixel.y * v.k + v.y) / DECLUTTER_CELL)
    let free = true
    for (let dx = -1; dx <= 1 && free; dx++) {
      for (let dy = -1; dy <= 1 && free; dy++) {
        if (taken.has(`${cx + dx}:${cy + dy}`)) free = false
      }
    }
    if (free || p.id === selectedId) {
      taken.add(`${cx}:${cy}`)
      shown.add(p.id)
    }
  }
  return shown
}

function fitView(cw: number, ch: number, w: number, h: number): View {
  const k = Math.min(cw / w, ch / h)
  return { k, x: (cw - w * k) / 2, y: (ch - h * k) / 2 }
}

/**
 * 空间底图 + 道路 + 点位 + 设备。轻量自绘：底图与道路在一个按视图变换的图层里（道路线宽不随缩放变），
 * 点位与设备在屏幕坐标里定位，大小恒定、可点、可悬停看名称。
 * 交互：拖动平移、滚轮以指针为中心缩放、双指捏合缩放、右下角按钮缩放与适配全图。
 */
export function SpaceMap({
  basemapUrl,
  compassUrl,
  width,
  height,
  pois,
  routes,
  devices,
  showRoutes,
  selectedId,
  onSelect,
  focus,
  className,
  fitToBasemap,
}: SpaceMapProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [view, setView] = useState<View | null>(null)
  const viewRef = useRef<View | null>(null)
  viewRef.current = view

  const minScale = size.w ? fitView(size.w, size.h, width, height).k * 0.9 : 0.01

  const clamp = useCallback(
    (v: View): View => {
      const k = Math.min(MAX_SCALE, Math.max(minScale, v.k))
      // 至少留四分之一底图在视口里，不会拖丢
      const minX = size.w / 4 - width * k
      const maxX = (size.w * 3) / 4
      const minY = size.h / 4 - height * k
      const maxY = (size.h * 3) / 4
      return {
        k,
        x: Math.min(maxX, Math.max(minX, v.x)),
        y: Math.min(maxY, Math.max(minY, v.y)),
      }
    },
    [minScale, size.w, size.h, width, height],
  )

  /** 以屏幕点 (sx, sy) 为中心缩放 factor 倍 */
  const zoomAt = useCallback(
    (factor: number, sx: number, sy: number) => {
      setView((v) => {
        if (!v) return v
        const k = Math.min(MAX_SCALE, Math.max(minScale, v.k * factor))
        const mx = (sx - v.x) / v.k
        const my = (sy - v.y) / v.k
        return clamp({ k, x: sx - mx * k, y: sy - my * k })
      })
    },
    [clamp, minScale],
  )

  // 容器尺寸：第一次拿到尺寸时适配全图；之后尺寸变化保持中心
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const w = entry.contentRect.width
      const h = entry.contentRect.height
      setSize({ w, h })
      setView((v) => v ?? fitView(w, h, width, height))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [width, height])

  // 滚轮缩放要 preventDefault，React 的 onWheel 是 passive，只能原生监听
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - rect.left, e.clientY - rect.top)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  // 列表里点选：把点位移到中央，必要时放大到能看清
  useEffect(() => {
    if (!focus || !size.w) return
    const poi = pois.find((p) => p.id === focus.id)
    if (!poi) return
    setView((v) => {
      if (!v) return v
      const fitK = fitView(size.w, size.h, width, height).k
      const k = Math.max(v.k, Math.min(MAX_SCALE, fitK * 2))
      return clamp({ k, x: size.w / 2 - poi.pixel.x * k, y: size.h / 2 - poi.pixel.y * k })
    })
  }, [focus, pois, size.w, size.h, width, height, clamp])

  // ---- 指针：单指平移、双指捏合 ----
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ dragged: boolean; startX: number; startY: number; pinch?: number }>({
    dragged: false,
    startX: 0,
    startY: 0,
  })

  const local = (e: ReactPointerEvent) => {
    const rect = (ref.current as HTMLDivElement).getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const p = local(e)
    pointers.current.set(e.pointerId, p)
    if (pointers.current.size === 1) {
      gesture.current = { dragged: false, startX: p.x, startY: p.y }
    }
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    const p = local(e)
    pointers.current.set(e.pointerId, p)
    const g = gesture.current
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()] as [
        { x: number; y: number },
        { x: number; y: number },
      ]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      if (g.pinch) zoomAt(dist / g.pinch, (a.x + b.x) / 2, (a.y + b.y) / 2)
      g.pinch = dist
      g.dragged = true
      return
    }
    if (!g.dragged && Math.hypot(p.x - g.startX, p.y - g.startY) < DRAG_THRESHOLD) return
    if (!g.dragged) {
      g.dragged = true
      ref.current?.setPointerCapture(e.pointerId)
    }
    const dx = p.x - prev.x
    const dy = p.y - prev.y
    setView((v) => (v ? clamp({ ...v, x: v.x + dx, y: v.y + dy }) : v))
  }

  const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) delete gesture.current.pinch
  }

  // 拖动结束时浏览器仍会派发 click：在捕获阶段拦掉，避免拖完误选
  const onClickCapture = (e: React.MouseEvent) => {
    if (gesture.current.dragged) {
      e.stopPropagation()
      e.preventDefault()
      gesture.current.dragged = false
    }
  }

  const v = view
  const prominent = v ? declutter(pois, v, selectedId) : new Set<string>()
  const visible = (x: number, y: number) =>
    v !== null &&
    x * v.k + v.x > -CULL_MARGIN &&
    x * v.k + v.x < size.w + CULL_MARGIN &&
    y * v.k + v.y > -CULL_MARGIN &&
    y * v.k + v.y < size.h + CULL_MARGIN

  return (
    <div
      ref={ref}
      role="application"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: 地图要能获得焦点，才能用键盘缩放与取消选中
      tabIndex={0}
      aria-label="空间底图：拖动平移，滚轮或双指缩放，加减号键缩放，Esc 取消选中"
      className={cx(
        focusRing,
        'relative touch-none overflow-hidden bg-surface-raised select-none',
        gesture.current.dragged ? 'cursor-grabbing' : 'cursor-grab',
        className,
      )}
      style={fitToBasemap ? { aspectRatio: `${width} / ${height}` } : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onClickCapture={onClickCapture}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onSelect(null)
        if (e.key === '+' || e.key === '=') zoomAt(1.5, size.w / 2, size.h / 2)
        if (e.key === '-') zoomAt(1 / 1.5, size.w / 2, size.h / 2)
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.layer) onSelect(null)
      }}
    >
      {v && (
        <div
          data-layer="map"
          className="absolute top-0 left-0 origin-top-left"
          style={{ width, height, transform: `translate(${v.x}px, ${v.y}px) scale(${v.k})` }}
        >
          <img
            src={basemapUrl}
            alt=""
            width={width}
            height={height}
            draggable={false}
            data-layer="map"
            className="pointer-events-none block max-w-none saturate-50"
          />
          {showRoutes && (
            <svg
              aria-hidden
              data-layer="map"
              viewBox={`0 0 ${width} ${height}`}
              className="pointer-events-none absolute inset-0 size-full overflow-visible"
            >
              {routes.map((r) => (
                <polyline
                  key={r.id}
                  points={r.points.map(([x, y]) => `${x},${y}`).join(' ')}
                  vectorEffect="non-scaling-stroke"
                  className="fill-none stroke-text-primary opacity-50"
                  strokeWidth={1.5}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ))}
            </svg>
          )}
        </div>
      )}

      {v &&
        devices.map((d) => {
          if (!d.position || !visible(d.position.pixel.x, d.position.pixel.y)) return null
          return (
            <span
              key={d.id}
              className="group absolute z-(--zj-z-raised) flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
              style={{ left: d.position.pixel.x * v.k + v.x, top: d.position.pixel.y * v.k + v.y }}
            >
              <span
                aria-hidden
                className="size-3 rounded-tag border-2 border-text-primary bg-surface-card"
              />
              <span className="pointer-events-none absolute bottom-full mb-1 hidden rounded-tag border border-line-hairline bg-surface-card px-2 py-1 text-caption whitespace-nowrap text-text-primary shadow-sm group-hover:block">
                设备 · {d.name}
              </span>
            </span>
          )
        })}

      {v &&
        pois.map((p) => {
          if (!visible(p.pixel.x, p.pixel.y)) return null
          const selected = p.id === selectedId
          return (
            <button
              key={p.id}
              type="button"
              tabIndex={-1}
              aria-label={p.name.zh}
              aria-pressed={selected}
              data-poi={p.id}
              onClick={() => onSelect(p.id)}
              className={cx(
                'group absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-round',
                selected ? 'z-(--zj-z-sticky)' : 'z-(--zj-z-raised) hover:z-(--zj-z-sticky)',
              )}
              style={{ left: p.pixel.x * v.k + v.x, top: p.pixel.y * v.k + v.y }}
            >
              <svg aria-hidden viewBox="0 0 12 12" className="size-3 overflow-visible">
                {selected ? (
                  <circle
                    cx={6}
                    cy={6}
                    r={5}
                    strokeWidth={1.5}
                    className="fill-accent-primary stroke-surface-card"
                  />
                ) : prominent.has(p.id) ? (
                  <circle
                    cx={6}
                    cy={6}
                    r={4}
                    strokeWidth={1.5}
                    fillOpacity={0.8}
                    className="fill-text-primary stroke-surface-card group-hover:fill-accent-primary"
                  />
                ) : (
                  <circle
                    cx={6}
                    cy={6}
                    r={2}
                    fillOpacity={0.45}
                    className="fill-text-primary group-hover:fill-accent-primary"
                  />
                )}
              </svg>
              <span
                className={cx(
                  'pointer-events-none absolute bottom-full mb-1 rounded-tag border px-2 py-1 text-caption whitespace-nowrap shadow-sm',
                  selected
                    ? 'block border-accent-primary bg-surface-card text-accent-primary'
                    : 'hidden border-line-hairline bg-surface-card text-text-primary group-hover:block',
                )}
              >
                {p.name.zh}
              </span>
            </button>
          )
        })}

      {compassUrl && (
        <img
          src={compassUrl}
          alt="指北"
          draggable={false}
          className="pointer-events-none absolute top-3 right-3 size-8 opacity-80"
        />
      )}

      <div className="absolute right-3 bottom-3 z-(--zj-z-sticky) flex flex-col rounded-control border border-line-hairline bg-surface-card shadow-sm">
        <IconButton label="放大" size="sm" onClick={() => zoomAt(1.5, size.w / 2, size.h / 2)}>
          <Plus {...icon} aria-hidden />
        </IconButton>
        <IconButton label="缩小" size="sm" onClick={() => zoomAt(1 / 1.5, size.w / 2, size.h / 2)}>
          <Minus {...icon} aria-hidden />
        </IconButton>
        <IconButton
          label="适配全图"
          size="sm"
          onClick={() => setView(fitView(size.w, size.h, width, height))}
        >
          <Maximize {...icon} aria-hidden />
        </IconButton>
      </div>
    </div>
  )
}
