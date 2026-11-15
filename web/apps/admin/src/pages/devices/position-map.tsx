/* biome-ignore-all lint/a11y/noNoninteractiveTabindex: 地图容器要能接收方向键做 1 像素微调（焦点由用户点击地图或 Tab 进入） */
import { useQuery } from '@tanstack/react-query'
import type { Space } from '@zhijing/contract'
import { indexNodes, snapToGraph } from '@zhijing/core'
import { Button, cx, focusRing, IconButton, Input, icon, useBreakpoint } from '@zhijing/ui'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Maximize,
  Minus,
  Navigation2,
  Plus,
  RotateCw,
} from 'lucide-react'
import type {
  GeoJSONSource,
  LngLatBoundsLike,
  Map as MapLibreMap,
  StyleSpecification,
} from 'maplibre-gl'
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { api } from '../../api/client.ts'
import { usePois } from '../../api/queries.ts'
import {
  type BasemapSource,
  basemapSourceOf,
  imagePerScreen,
  lngLatToPixel,
  maxZoomOf,
  minZoomOf,
  nudgeStep,
  type Pixel,
  pixelToLngLat,
  zoomTiers,
} from '../space-editor/map-shared.ts'
import { networkKeys, networkToGraph } from '../space-editor/network-data.ts'

export interface PixelPoint {
  x: number
  y: number
}

/** 屏幕像素：准星离路网多近算「吸附到路」 */
const SNAP_SCREEN = 8

type MapStatus = 'loading' | 'ready' | 'error' | 'lost'

/**
 * 选位地图（B3-1）：把终端「您在这里」落在底图上。
 *
 * 与空间页编辑器同一套 MapLibre + 底图瓦片 + 坐标换算（见 map-shared.ts）：
 * - 十字准星固定在视口中心，拖动 / 滚轮 / 双指捏合 / 双击 / ± 按钮调位置，松手即取中心坐标；
 * - 最深处 1 屏幕像素 ≤ 1 原图像素；方向键与屏幕 ↑↓←→ 一步 = 当前缩放下 1 屏幕像素（Shift ×10）；
 * - 底图叠路网（细线）与点位（小点，中档以上带名字）作参照，可关；
 * - 靠近路网 8 屏幕像素内吸附到路段垂足（不吸点位），按住 Alt 临时关闭。
 *
 * 坐标一律是原图像素整数；屏幕坐标、缩略图坐标绝不落库。地图实例随弹窗关闭销毁（map.remove），
 * MapLibre 也只在本组件挂载时按需加载，不拖慢其它页面。
 */
export function PositionMap({
  space,
  value,
  heading,
  onChange,
  className,
}: {
  space: Space
  value: PixelPoint | null
  heading: number | null
  onChange: (p: PixelPoint) => void
  className?: string
}) {
  const basemap = useMemo(() => basemapSourceOf(space), [space])
  const breakpoint = useBreakpoint()
  const mapHeight = breakpoint === 'mobile' ? '55dvh' : breakpoint === 'tablet' ? 360 : 400
  const container = useRef<HTMLDivElement>(null)
  const marker = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const [status, setStatus] = useState<MapStatus>('loading')
  const [attempt, setAttempt] = useState(0)
  const [zoom, setZoom] = useState<number | null>(null)
  const [snap, setSnap] = useState(true)
  const [showRefs, setShowRefs] = useState(true)
  const [snapped, setSnapped] = useState(false)
  const [xText, setXText] = useState(value ? String(value.x) : '')
  const [yText, setYText] = useState(value ? String(value.y) : '')

  const networkQuery = useQuery({
    queryKey: networkKeys.get(space.id),
    queryFn: () => api.routeNetwork.get({ spaceId: space.id }),
    staleTime: 30_000,
  })
  const poisQuery = usePois(space.projectId)
  const network = useMemo(
    () => (networkQuery.data ? networkToGraph(networkQuery.data) : { nodes: [], edges: [] }),
    [networkQuery.data],
  )
  const pois = useMemo(
    () => (poisQuery.data ?? []).filter((p) => p.spaceId === space.id && p.status !== 'hidden'),
    [poisQuery.data, space.id],
  )

  const latest = useRef({ value, heading, onChange, network, snap })
  latest.current = { value, heading, onChange, network, snap }
  // 底图对象随查询刷新会换身份，但内容不变：地图只按 basemapKey 重建
  const basemapRef = useRef(basemap)
  basemapRef.current = basemap
  const altRef = useRef(false)
  const lastCommitted = useRef<string | null>(null)

  const frame = basemap?.frame ?? null
  const frameRef = useRef(frame)
  frameRef.current = frame
  const minZoom = basemap ? minZoomOf(basemap) : 10
  const maxZoom = basemap ? maxZoomOf(basemap) : 18
  const tiers = useMemo(() => zoomTiers(minZoom, maxZoom), [minZoom, maxZoom])

  useEffect(() => {
    setXText(value ? String(value.x) : '')
    setYText(value ? String(value.y) : '')
  }, [value])

  // Alt 临时关闭吸附：按下时立即收起「已吸附」提示
  useEffect(() => {
    const update = (e: globalThis.KeyboardEvent) => {
      altRef.current = e.altKey
      if (e.altKey) setSnapped(false)
    }
    window.addEventListener('keydown', update)
    window.addEventListener('keyup', update)
    return () => {
      window.removeEventListener('keydown', update)
      window.removeEventListener('keyup', update)
    }
  }, [])

  /** 把「您在这里」放到 value 所在的屏幕位置（地图一动就跟着走） */
  const placeMarker = useCallback(() => {
    const map = mapRef.current
    const el = marker.current
    const frame = frameRef.current
    if (!map || !el || !frame) return
    const v = latest.current.value
    if (!v) {
      el.style.opacity = '0'
      return
    }
    const p = map.project(pixelToLngLat(frame, v))
    el.style.opacity = '1'
    el.style.transform = `translate3d(${p.x}px, ${p.y}px, 0)`
  }, [])

  const commitCenter = useCallback(() => {
    const map = mapRef.current
    const frame = frameRef.current
    if (!map || !frame) return
    const center = map.getCenter()
    const picked = lngLatToPixel(frame, center.lng, center.lat)
    const k = imagePerScreen(frame, map.getZoom())
    let at: Pixel = picked
    let hitRoad = false
    if (latest.current.snap && !altRef.current) {
      // 只吸路段垂足：node 半径给 0，点位不参与（不在选位里制造与点位的叠放）
      const hit = snapToGraph(latest.current.network, picked, { node: 0, edge: SNAP_SCREEN * k })
      if (hit?.kind === 'edge') {
        at = { x: hit.point.x, y: hit.point.y }
        hitRoad = true
      }
    }
    const next = {
      x: Math.round(Math.min(frame.width, Math.max(0, at.x))),
      y: Math.round(Math.min(frame.height, Math.max(0, at.y))),
    }
    lastCommitted.current = `${next.x},${next.y}`
    // 吸附后把准星也挪到垂足上：准星就是最终位置，接着微调不会从「没吸附的中心」跳一下
    if (hitRoad) map.jumpTo({ center: pixelToLngLat(frame, next) })
    setSnapped(hitRoad)
    latest.current.onChange(next)
    placeMarker()
  }, [placeMarker])

  const basemapKey = basemap
    ? `${basemap.tiles?.url ?? ''}|${basemap.imageUrl ?? ''}|${basemap.frame.width}x${basemap.frame.height}`
    : ''
  // 建图与销毁：底图换版本 / 重试 / 显卡恢复时重建；卸载时 map.remove() 释放 WebGL 上下文
  useEffect(() => {
    if (!container.current || !basemap || !frame) return
    let cancelled = false
    let map: MapLibreMap | null = null
    let lostTimer: ReturnType<typeof setTimeout> | undefined
    let resizeObserver: ResizeObserver | undefined
    let userDriven = false
    let forceCommit = false
    let tileOk = false

    setStatus('loading')
    void (async () => {
      const maplibre = await import('maplibre-gl')
      await import('maplibre-gl/dist/maplibre-gl.css')
      const worker = await import('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url')
      maplibre.setWorkerUrl(worker.default)
      if (cancelled || !container.current) return
      map = createMap(maplibre.Map, container.current, basemap, latest.current.value)
      mapRef.current = map
      // MapLibre 的容器会被它自己改成 position: relative：弹窗进出、滚动条出现时尺寸会变，
      // 跟着容器尺寸 resize，避免画布与地图内部尺寸对不上（表现为空白）
      const node = container.current
      resizeObserver = new ResizeObserver(() => map?.resize())
      resizeObserver.observe(node)

      map.once('load', () => {
        if (!map) return
        map.resize()
        addOverlayLayers(map, tiers)
        setStatus('ready')
        setZoom(map.getZoom())
        placeMarker()
      })
      map.on('data', (e) => {
        if ((e as { sourceId?: string }).sourceId === 'basemap') tileOk = true
      })
      map.on('error', (e) => {
        if ((e as { sourceId?: string }).sourceId === 'basemap' && !tileOk) setStatus('error')
      })
      map.on('webglcontextlost', () => {
        setStatus('lost')
        lostTimer = setTimeout(() => setAttempt((n) => n + 1), 4000)
      })
      map.on('webglcontextrestored', () => {
        clearTimeout(lostTimer)
        setStatus('ready')
        map?.triggerRepaint()
      })

      map.on('movestart', (e) => {
        const original = (e as { originalEvent?: unknown }).originalEvent
        if (original) userDriven = true
        setZoom(map?.getZoom() ?? null)
      })
      map.on('move', () => placeMarker())
      map.on('zoom', () => setZoom(map?.getZoom() ?? null))
      map.on('moveend', () => {
        if (!map) return
        setZoom(map.getZoom())
        placeMarker()
        if (forceCommit || userDriven) {
          forceCommit = false
          userDriven = false
          commitCenter()
        }
      })

      // 点一下把准星移到这里（也走 moveend 取坐标）；点在准星上时相机不动，直接取坐标
      map.on('click', (e) => {
        if (!map) return
        const projection = map.project([e.lngLat.lng, e.lngLat.lat])
        const rect = map.getCanvas().getBoundingClientRect()
        if (Math.hypot(projection.x - rect.width / 2, projection.y - rect.height / 2) < 0.5) {
          commitCenter()
          return
        }
        forceCommit = true
        map.easeTo({ center: [e.lngLat.lng, e.lngLat.lat], duration: 180 })
      })

      // 端到端测试与截图脚本用（生产包不挂）
      if (import.meta.env.MODE !== 'production') {
        ;(window as unknown as { __zjPositionMap?: unknown }).__zjPositionMap = {
          project: (x: number, y: number) => map?.project(pixelToLngLat(frame, { x, y })),
          zoomTo: (z: number, x: number, y: number) =>
            map?.jumpTo({ zoom: z, center: pixelToLngLat(frame, { x, y }) }),
          camera: () => (map ? { ...map.getCenter(), zoom: map.getZoom() } : null),
          loaded: () => Boolean(map?.loaded() && map.getLayer('ref-pois')),
          value: () => latest.current.value,
          imagePerScreen: () => (map ? imagePerScreen(frame, map.getZoom()) : null),
          step: (shift = false) => (map ? nudgeStep(frame, map.getZoom(), shift) : null),
          setSnap: (on: boolean) => setSnap(on),
        }
      }
    })()

    return () => {
      cancelled = true
      clearTimeout(lostTimer)
      resizeObserver?.disconnect()
      if (map) {
        map.remove()
        map = null
      }
      mapRef.current = null
      setStatus('loading')
      setZoom(null)
      if (import.meta.env.MODE !== 'production')
        delete (window as unknown as { __zjPositionMap?: unknown }).__zjPositionMap
    }
  }, [basemapKey, attempt, placeMarker, commitCenter, tiers])

  // 参照层开关
  useEffect(() => {
    const map = mapRef.current
    if (!map?.getLayer('ref-pois')) return
    const visibility = showRefs ? 'visible' : 'none'
    for (const id of ['ref-routes', 'ref-pois', 'ref-poi-labels'])
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visibility)
  }, [showRefs, status])

  // 路网 / 点位数据到位后重画
  useEffect(() => {
    const map = mapRef.current
    const current = basemapRef.current
    if (!map || status !== 'ready' || !current || !map.getSource('ref-pois')) return
    const frame = current.frame
    const index = indexNodes(network)
    ;(map.getSource('ref-routes') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: network.edges.flatMap((e) => {
        const a = index.get(e.from)
        const b = index.get(e.to)
        if (!a || !b) return []
        return [
          {
            type: 'Feature' as const,
            properties: { kind: e.kind },
            geometry: {
              type: 'LineString' as const,
              coordinates: [pixelToLngLat(frame, a), pixelToLngLat(frame, b)],
            },
          },
        ]
      }),
    } as never)
    ;(map.getSource('ref-pois') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: pois.map((p) => ({
        type: 'Feature' as const,
        properties: { id: p.id, name: p.name.zh },
        geometry: { type: 'Point' as const, coordinates: pixelToLngLat(frame, p.pixel) },
      })),
    } as never)
  }, [network, pois, status, basemapKey])

  // 外部改坐标（初始值、输入框、换空间）：把地图中心对准它，不再回写
  useEffect(() => {
    const map = mapRef.current
    const frame = frameRef.current
    if (!map || status !== 'ready' || !frame || !value) return
    const key = `${value.x},${value.y}`
    if (lastCommitted.current === key) return
    lastCommitted.current = key
    const p = map.project(pixelToLngLat(frame, value))
    const rect = map.getCanvas().getBoundingClientRect()
    if (Math.hypot(p.x - rect.width / 2, p.y - rect.height / 2) > 1.5)
      map.jumpTo({ center: pixelToLngLat(frame, value) })
    placeMarker()
  }, [value, status, placeMarker])

  // 位置或朝向变了只重画标记（箭头）；换空间清空位置时也把标记收起
  useEffect(() => {
    placeMarker()
    if (!value) setSnapped(false)
  }, [value, heading, placeMarker])

  const zoomBy = (d: number) => {
    const map = mapRef.current
    if (!map || !basemap) return
    map.easeTo({ zoom: Math.min(maxZoom, map.getZoom() + d), duration: 180 })
  }
  const fit = () => {
    const map = mapRef.current
    if (!map || !basemap) return
    map.fitBounds(basemapBounds(basemap) as LngLatBoundsLike, { padding: 12, duration: 200 })
  }

  /** 方向键 / 微调按钮：把中心挪 1 屏幕像素对应的原图像素（Shift ×10） */
  const nudge = useCallback(
    (dx: number, dy: number, shift = false) => {
      const map = mapRef.current
      if (!map || !frame) return
      const stepSize = nudgeStep(frame, map.getZoom(), shift)
      const c = lngLatToPixel(frame, map.getCenter().lng, map.getCenter().lat)
      const next = {
        x: Math.min(frame.width, Math.max(0, Math.round(c.x + dx * stepSize))),
        y: Math.min(frame.height, Math.max(0, Math.round(c.y + dy * stepSize))),
      }
      map.jumpTo({ center: pixelToLngLat(frame, next) })
      commitCenter()
    },
    [frame, commitCenter],
  )

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const d: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }
    const delta = d[e.key]
    if (!delta) return
    e.preventDefault()
    nudge(delta[0], delta[1], e.shiftKey)
  }

  const commitTyped = () => {
    if (!frame) return
    const x = Number.parseInt(xText, 10)
    const y = Number.parseInt(yText, 10)
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    const next = {
      x: Math.min(frame.width, Math.max(0, x)),
      y: Math.min(frame.height, Math.max(0, y)),
    }
    lastCommitted.current = `${next.x},${next.y}`
    setXText(String(next.x))
    setYText(String(next.y))
    setSnapped(false)
    latest.current.onChange(next)
    mapRef.current?.jumpTo({ center: pixelToLngLat(frame, next) })
    placeMarker()
  }

  if (!basemap || !frame) return null
  const perScreen = zoom === null ? null : imagePerScreen(frame, zoom)
  const stepSize = zoom === null ? null : nudgeStep(frame, zoom)

  return (
    <div className={cx('flex flex-col gap-2', className)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-text-muted">
        <span className="font-mono tabular-nums">
          原图 {frame.width}×{frame.height}
        </span>
        {perScreen !== null && (
          <span data-testid="zj-picker-scale">
            1 屏幕像素 ≈ {perScreen < 0.1 ? '0.1 以下' : perScreen.toFixed(1)} 原图像素
          </span>
        )}
        {snapped && (
          <span className="rounded-tag bg-accent-subtle px-2 py-1 text-accent-primary">
            已吸附到路
          </span>
        )}
      </div>

      <div
        role="application"
        aria-label="在底图上选终端位置：拖动或缩放地图，十字准星对准的位置就是终端位置"
        tabIndex={0}
        onKeyDown={onKeyDown}
        data-testid="zj-position-map"
        className={cx(
          'relative w-full touch-none overflow-hidden rounded-control border border-line-hairline bg-surface-raised',
          focusRing,
        )}
        style={{ touchAction: 'none', height: mapHeight, minHeight: 240 }}
      >
        <div className="absolute inset-0">
          <div ref={container} className="size-full" />
        </div>

        {/* 十字准星：四根短线，中间留出标记的位置；白描边保证在道路上也看得清 */}
        <svg
          aria-hidden
          viewBox="0 0 64 64"
          className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
          style={{ width: 64, height: 64 }}
        >
          <g stroke="currentColor" strokeWidth={3} className="text-surface-card">
            <line x1="32" y1="2" x2="32" y2="20" />
            <line x1="32" y1="44" x2="32" y2="62" />
            <line x1="2" y1="32" x2="20" y2="32" />
            <line x1="44" y1="32" x2="62" y2="32" />
          </g>
          <g stroke="currentColor" strokeWidth={1.2} className="text-text-primary/70">
            <line x1="32" y1="2" x2="32" y2="20" />
            <line x1="32" y1="44" x2="32" y2="62" />
            <line x1="2" y1="32" x2="20" y2="32" />
            <line x1="44" y1="32" x2="62" y2="32" />
          </g>
        </svg>

        {/* 「您在这里」：22px 细圈 + 箭头，不再是一大块底板 */}
        <div
          ref={marker}
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 z-10 opacity-0"
          style={{ width: 22, height: 22, marginLeft: -11, marginTop: -11 }}
        >
          <span
            className="flex items-center justify-center rounded-round border-map-you-are-here bg-surface-card/90 text-map-you-are-here"
            style={{ width: 22, height: 22, borderWidth: 1.5 }}
          >
            {heading === null ? (
              <span className="rounded-round bg-map-you-are-here" style={{ width: 6, height: 6 }} />
            ) : (
              <Navigation2
                {...icon}
                aria-hidden
                className="size-4 fill-current"
                style={{ transform: `rotate(${heading}deg)` }}
              />
            )}
          </span>
        </div>

        {status !== 'ready' && (
          <div
            className={cx(
              'absolute inset-0 flex items-center justify-center bg-surface-sunken px-4 text-center',
              status === 'loading' ? 'pointer-events-none' : '',
            )}
          >
            <div className="flex flex-col items-center gap-3">
              <p className="text-body text-text-primary">
                {status === 'loading'
                  ? '选位地图加载中…'
                  : status === 'lost'
                    ? '显卡刚才被系统收回了，正在恢复地图…'
                    : '底图没加载出来'}
              </p>
              {status === 'error' && (
                <>
                  <p className="text-small text-text-secondary">
                    可能是网络断了一下，或底图还在切片。点重新加载试试。
                  </p>
                  <Button
                    variant="secondary"
                    leading={<RotateCw {...icon} aria-hidden />}
                    onClick={() => {
                      setStatus('loading')
                      setAttempt((n) => n + 1)
                    }}
                  >
                    重新加载
                  </Button>
                </>
              )}
            </div>
          </div>
        )}

        <div className="absolute right-2 bottom-2 z-10 flex flex-col gap-1">
          <IconButton label="放大" size="sm" variant="secondary" onClick={() => zoomBy(1)}>
            <Plus {...icon} aria-hidden />
          </IconButton>
          <IconButton label="缩小" size="sm" variant="secondary" onClick={() => zoomBy(-1)}>
            <Minus {...icon} aria-hidden />
          </IconButton>
          <IconButton label="适合全图" size="sm" variant="secondary" onClick={fit}>
            <Maximize {...icon} aria-hidden />
          </IconButton>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-small text-text-secondary">
          <input
            type="checkbox"
            className="size-4 accent-(--zj-accent-primary)"
            checked={showRefs}
            onChange={(e) => setShowRefs(e.target.checked)}
          />
          参照路网与点位
        </label>
        <label className="flex items-center gap-2 text-small text-text-secondary">
          <input
            type="checkbox"
            className="size-4 accent-(--zj-accent-primary)"
            checked={snap}
            onChange={(e) => {
              setSnap(e.target.checked)
              if (!e.target.checked) setSnapped(false)
            }}
          />
          吸附到路（按住 Alt 临时关闭）
        </label>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor="zj-picker-x" className="text-small text-text-secondary">
            X（原图像素）
          </label>
          <Input
            id="zj-picker-x"
            inputMode="numeric"
            className="w-24 font-mono tabular-nums"
            value={xText}
            onChange={(e) => setXText(e.target.value.replace(/[^\d]/g, ''))}
            onBlur={commitTyped}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                commitTyped()
              }
            }}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="zj-picker-y" className="text-small text-text-secondary">
            Y（原图像素）
          </label>
          <Input
            id="zj-picker-y"
            inputMode="numeric"
            className="w-24 font-mono tabular-nums"
            value={yText}
            onChange={(e) => setYText(e.target.value.replace(/[^\d]/g, ''))}
            onBlur={commitTyped}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                commitTyped()
              }
            }}
          />
        </div>
        <div className="flex items-center gap-1">
          <NudgeButton label="向左微调" onStep={() => nudge(-1, 0)}>
            <ChevronLeft {...icon} aria-hidden />
          </NudgeButton>
          <NudgeButton label="向上微调" onStep={() => nudge(0, -1)}>
            <ChevronUp {...icon} aria-hidden />
          </NudgeButton>
          <NudgeButton label="向下微调" onStep={() => nudge(0, 1)}>
            <ChevronDown {...icon} aria-hidden />
          </NudgeButton>
          <NudgeButton label="向右微调" onStep={() => nudge(1, 0)}>
            <ChevronRight {...icon} aria-hidden />
          </NudgeButton>
        </div>
      </div>
      <p className="text-caption text-text-muted">
        {stepSize === null
          ? '方向键微调：一步 = 当前缩放的 1 屏幕像素'
          : `方向键 / 箭头按钮微调：一步 ${stepSize} 原图像素（Shift ×10）；长按箭头可连续微调`}
      </p>
    </div>
  )
}

/** 微调按钮：点一下走一步，按住 350ms 后每 90ms 走一步 */
function NudgeButton({
  label,
  onStep,
  children,
}: {
  label: string
  onStep: () => void
  children: ReactNode
}) {
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const delay = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stop = () => {
    if (delay.current) clearTimeout(delay.current)
    if (timer.current) clearInterval(timer.current)
    delay.current = null
    timer.current = null
  }
  useEffect(() => stop, [])
  return (
    <IconButton
      label={label}
      size="sm"
      variant="secondary"
      onClick={onStep}
      onPointerDown={() => {
        stop()
        delay.current = setTimeout(() => {
          timer.current = setInterval(onStep, 90)
        }, 350)
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
    >
      {children}
    </IconButton>
  )
}

function basemapBounds(basemap: BasemapSource): [[number, number], [number, number]] {
  const { frame } = basemap
  const tl = pixelToLngLat(frame, { x: 0, y: 0 })
  const br = pixelToLngLat(frame, { x: frame.width, y: frame.height })
  return [
    [tl[0], br[1]],
    [br[0], tl[1]],
  ]
}

/** 建 MapLibre 实例：底图源与编辑器同一口径（瓦片 / 原图两种） */
function createMap(
  MapClass: typeof import('maplibre-gl').Map,
  node: HTMLElement,
  basemap: BasemapSource,
  initialValue: Pixel | null,
) {
  const { frame } = basemap
  const bounds = basemapBounds(basemap)
  const [west, south] = bounds[0]
  const [east, north] = bounds[1]
  const pad = (east - west) * 0.15
  const source = basemap.tiles
    ? {
        type: 'raster' as const,
        tiles: [basemap.tiles.url],
        tileSize: 512,
        minzoom: basemap.tiles.minZoom,
        maxzoom: basemap.tiles.maxZoom,
        bounds: [west, south, east, north] as [number, number, number, number],
      }
    : {
        type: 'image' as const,
        url: basemap.imageUrl ?? '',
        coordinates: [
          [west, north],
          [east, north],
          [east, south],
          [west, south],
        ] as [[number, number], [number, number], [number, number], [number, number]],
      }
  const surface = getComputedStyle(node).getPropertyValue('--zj-surface-raised').trim()
  const style: StyleSpecification = {
    version: 8,
    glyphs: `${window.location.origin}/glyphs/{fontstack}/{range}.pbf`,
    sources: { basemap: source },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': surface || 'transparent' } },
      {
        id: 'basemap',
        type: 'raster',
        source: 'basemap',
        paint: { 'raster-fade-duration': 200 },
      },
    ],
  }
  // 已有位置时直接对准它（留出周边参照）；没有位置先看整张图
  const tiers = zoomTiers(minZoomOf(basemap), maxZoomOf(basemap))
  const initialCamera = initialValue
    ? {
        center: pixelToLngLat(frame, initialValue),
        zoom: Math.min(maxZoomOf(basemap), Math.max(minZoomOf(basemap), tiers.mid)),
      }
    : { bounds: bounds as LngLatBoundsLike, fitBoundsOptions: { padding: 12 } }
  const map = new MapClass({
    container: node,
    style,
    ...initialCamera,
    maxBounds: [
      [west - pad, south - pad],
      [east + pad, north + pad],
    ],
    minZoom: minZoomOf(basemap),
    maxZoom: maxZoomOf(basemap),
    renderWorldCopies: false,
    maxTileCacheSize: 128,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    boxZoom: false,
    keyboard: false,
    attributionControl: false,
    cooperativeGestures: false,
    localIdeographFontFamily: false,
  })
  map.touchZoomRotate.disableRotation()
  return map
}

/** 参照层：路网细线、点位小点、中档以上的点位名字 */
function addOverlayLayers(map: MapLibreMap, tiers: { far: number; mid: number; near: number }) {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string) => css.getPropertyValue(name).trim()
  // 令牌在 :root 上一定有值；万一取不到就画成透明，不写死颜色
  const route = v('--zj-map-route') || 'transparent'
  const poi = v('--zj-map-poi') || 'transparent'
  const ring = v('--zj-map-poi-ring') || 'transparent'
  const label = v('--zj-text-secondary') || 'transparent'
  const surface = v('--zj-surface-raised') || 'transparent'
  const empty = { type: 'FeatureCollection', features: [] } as const
  map.addSource('ref-routes', { type: 'geojson', data: empty as never })
  map.addSource('ref-pois', { type: 'geojson', data: empty as never })
  map.addLayer({
    id: 'ref-routes',
    type: 'line',
    source: 'ref-routes',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': route, 'line-width': 1, 'line-opacity': 0.65 },
  })
  map.addLayer({
    id: 'ref-pois',
    type: 'circle',
    source: 'ref-pois',
    paint: {
      'circle-radius': 3.5,
      'circle-color': poi,
      'circle-stroke-color': ring,
      'circle-stroke-width': 1,
    },
  })
  map.addLayer({
    id: 'ref-poi-labels',
    type: 'symbol',
    source: 'ref-pois',
    minzoom: tiers.mid,
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans SC Medium'],
      'text-size': 11,
      'text-offset': [0, 0.9],
      'text-anchor': 'top',
      'text-optional': true,
    },
    paint: { 'text-color': label, 'text-halo-color': surface, 'text-halo-width': 1.5 },
  })
}

/** 「您在这里」屏幕朝向（正北为 0°）：地图不自动转正，箭头按它画 */
export const HEADING_OPTIONS = [
  { value: 'none', label: '不设定（地图正北朝上）' },
  { value: '0', label: '正北' },
  { value: '45', label: '东北' },
  { value: '90', label: '正东' },
  { value: '135', label: '东南' },
  { value: '180', label: '正南' },
  { value: '225', label: '西南' },
  { value: '270', label: '正西' },
  { value: '315', label: '西北' },
]
