import type { DeviceSlot, Poi, Route } from '@zhijing/contract'
import { type BasemapFrame, basemapPseudoBounds, pixelToPseudo, pseudoToPixel } from '@zhijing/core'
import { cx, IconButton, icon } from '@zhijing/ui'
import {
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type LngLatBoundsLike,
  type MapLayerMouseEvent,
  Map as MapLibreMap,
  type MapMouseEvent,
  type StyleSpecification,
  setWorkerUrl,
} from 'maplibre-gl'
// MapLibre 的 worker 默认按自己模块的相对路径找，打包后不存在；交给 Vite 单独打成 worker 文件
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { Maximize, Minus, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { buildSprites, DEFAULT_ICON, readMapColors } from './markers.ts'

setWorkerUrl(maplibreWorkerUrl)

export type Pixel = { x: number; y: number }

export interface BasemapSource {
  frame: BasemapFrame
  /** 瓦片模板（{z}/{x}/{y}）；没有切片时为空，用整张图片 */
  tiles?: { url: string; minZoom: number; maxZoom: number } | undefined
  imageUrl?: string | undefined
}

export interface EditorMapProps {
  basemap: BasemapSource
  pois: readonly Poi[]
  routes: readonly Route[]
  slots: readonly DeviceSlot[]
  selectedIds: ReadonlySet<string>
  selectedSlotId: string | null
  mode: 'select' | 'place'
  readOnly?: boolean
  showRoutes: boolean
  /** 碰撞避让预览：打开后按终端规则隐藏会互相压住的标记 */
  collisionPreview: boolean
  /** 拖动时吸附到路网节点与其他点位的对齐线 */
  snap: boolean
  focus?: { id: string; nonce: number } | null
  onSelect: (ids: string[], additive: boolean) => void
  onSelectSlot: (id: string | null) => void
  onPlace: (pixel: Pixel) => void
  onMovePois: (moves: { id: string; from: Pixel; to: Pixel }[]) => void
  onMoveSlot: (id: string, from: Pixel | null, to: Pixel) => void
  onZoomTier?: (tier: 'far' | 'mid' | 'near') => void
  className?: string
}

const POI_LAYERS = ['poi-far', 'poi-mid', 'poi-near', 'poi-selected'] as const
/** 屏幕像素：点吸附到路网节点 / 点位 */
const SNAP_POINT = 10
/** 屏幕像素：与其他点位横纵对齐 */
const SNAP_AXIS = 6

type GeoData = Parameters<GeoJSONSource['setData']>[0]
const empty = { type: 'FeatureCollection', features: [] } as GeoData

/** 三档缩放（终端体验设计 §5.1）：远 = 整图附近；中 = 金字塔中段；近 = 原图像素附近 */
export function zoomTiers(minZoom: number, maxZoom: number) {
  const mid = minZoom + Math.max(0.75, (maxZoom - minZoom) * 0.5)
  const near = Math.max(mid + 0.5, maxZoom - 0.25)
  return { far: minZoom, mid, near }
}

/**
 * 空间编辑器地图（MapLibre GL JS，与终端 MapLibre Native 同一套样式规范）：
 * 底图栅格源 + 路线 line 层 + 点位 symbol 层（按可见档分三层，minzoom 即终端的分级显示）+ 设备位层。
 * 坐标一律存底图像素，显示时换成伪经纬度（@zhijing/core basemap）。
 */
export function EditorMap(props: EditorMapProps) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const latest = useRef(props)
  latest.current = props
  const [ready, setReady] = useState(false)
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const { frame } = props.basemap
  const minZoom = props.basemap.tiles?.minZoom ?? 10
  const maxZoom = props.basemap.tiles?.maxZoom ?? 10 + frame.maxLevel
  const tiers = zoomTiers(minZoom, maxZoom)

  const toLngLat = (p: Pixel) => {
    const g = pixelToPseudo(frame, p.x, p.y)
    return [g.lng, g.lat] as [number, number]
  }
  const toPixel = (lng: number, lat: number) => pseudoToPixel(frame, lng, lat)

  // ── 建图（底图换版本时重建）──
  useEffect(() => {
    if (!container.current) return
    const colors = readMapColors(container.current)
    const bounds = basemapPseudoBounds(frame)
    const source = props.basemap.tiles
      ? {
          type: 'raster' as const,
          tiles: [props.basemap.tiles.url],
          tileSize: 512,
          minzoom: props.basemap.tiles.minZoom,
          maxzoom: props.basemap.tiles.maxZoom,
          bounds: [bounds[0][0], bounds[0][1], bounds[1][0], bounds[1][1]] as [
            number,
            number,
            number,
            number,
          ],
        }
      : {
          type: 'image' as const,
          url: props.basemap.imageUrl ?? '',
          coordinates: [
            [bounds[0][0], bounds[1][1]],
            [bounds[1][0], bounds[1][1]],
            [bounds[1][0], bounds[0][1]],
            [bounds[0][0], bounds[0][1]],
          ] as [[number, number], [number, number], [number, number], [number, number]],
        }
    const surface = getComputedStyle(container.current)
      .getPropertyValue('--zj-surface-sunken')
      .trim()
    const style: StyleSpecification = {
      version: 8,
      sources: { basemap: source },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': surface || 'transparent' } },
        { id: 'basemap', type: 'raster', source: 'basemap', paint: { 'raster-fade-duration': 0 } },
      ],
    }
    const pad = (bounds[1][0] - bounds[0][0]) * 0.15
    const map = new MapLibreMap({
      container: container.current,
      style,
      bounds: bounds as LngLatBoundsLike,
      fitBoundsOptions: { padding: 16 },
      maxBounds: [
        [bounds[0][0] - pad, bounds[0][1] - pad],
        [bounds[1][0] + pad, bounds[1][1] + pad],
      ],
      // 栅格源低于自身 minzoom 时 MapLibre 不请求任何瓦片：窄屏「适配全图」会落到 minzoom 以下变成空白，
      // 所以有底图时地图最小缩放就是瓦片最小级（窄屏看到最小级的一部分，可拖动）；没底图时留两级余量
      minZoom: props.basemap.tiles ? minZoom : minZoom - 2,
      maxZoom: maxZoom + 1,
      renderWorldCopies: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      boxZoom: false,
      keyboard: false,
      attributionControl: false,
      cooperativeGestures: false,
    })
    map.touchZoomRotate.disableRotation()
    mapRef.current = map
    // 端到端测试与截图脚本用：底图像素 → 屏幕坐标（生产包不挂）
    if (import.meta.env.MODE !== 'production')
      (window as unknown as { __zjEditorMap?: unknown }).__zjEditorMap = {
        project: (x: number, y: number) => map.project(toLngLat({ x, y })),
        zoomTo: (zoom: number, x: number, y: number) =>
          map.jumpTo({ zoom, center: toLngLat({ x, y }) }),
        loaded: () => map.loaded() && !!map.getLayer('poi-far'),
      }

    map.on('load', async () => {
      for (const sprite of await buildSprites(colors))
        if (!map.hasImage(sprite.id))
          map.addImage(sprite.id, sprite.data, { pixelRatio: sprite.pixelRatio })
      map.addSource('routes', { type: 'geojson', data: empty })
      map.addSource('pois', { type: 'geojson', data: empty })
      map.addSource('slots', { type: 'geojson', data: empty })
      map.addSource('guides', { type: 'geojson', data: empty })
      map.addLayer({
        id: 'route-casing',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': colors.ring, 'line-width': 6 },
      })
      map.addLayer({
        id: 'route',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': colors.route, 'line-width': 3 },
      })
      map.addLayer({
        id: 'guides',
        type: 'line',
        source: 'guides',
        paint: { 'line-color': colors.selected, 'line-width': 1, 'line-dasharray': [3, 3] },
      })
      const iconExpr = (selected: boolean) =>
        [
          'step',
          ['zoom'],
          selected ? 'dot-sel' : 'dot',
          minZoom + 0.5,
          ['concat', 'marker-', ['get', 'icon'], selected ? '-sel' : ''],
        ] as unknown as ExpressionSpecification
      const layerFor = (
        id: (typeof POI_LAYERS)[number],
        filter: FilterSpecification,
        minzoom: number,
      ) => {
        const selected = id === 'poi-selected'
        map.addLayer({
          id,
          type: 'symbol',
          source: 'pois',
          minzoom,
          filter,
          layout: {
            'icon-image': iconExpr(selected),
            'icon-allow-overlap': selected,
            'icon-ignore-placement': selected,
            'symbol-sort-key': ['get', 'rank'],
            'symbol-z-order': 'source',
          },
          // 终端不显示的点位在后台半透明
          paint: { 'icon-opacity': ['case', ['get', 'hidden'], 0.4, 1] },
        })
      }
      layerFor('poi-far', ['all', ['==', ['get', 'level'], 'far'], ['!', ['get', 'selected']]], 0)
      layerFor(
        'poi-mid',
        ['all', ['==', ['get', 'level'], 'mid'], ['!', ['get', 'selected']]],
        tiers.mid,
      )
      layerFor(
        'poi-near',
        ['all', ['==', ['get', 'level'], 'near'], ['!', ['get', 'selected']]],
        tiers.near,
      )
      map.addLayer({
        id: 'slots',
        type: 'symbol',
        source: 'slots',
        layout: {
          'icon-image': ['case', ['get', 'here'], 'device-here', 'device'],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      })
      layerFor('poi-selected', ['==', ['get', 'selected'], true], 0)
      setReady(true)
    })

    const zoomTier = () => {
      const z = map.getZoom()
      latest.current.onZoomTier?.(z >= tiers.near ? 'near' : z >= tiers.mid ? 'mid' : 'far')
    }
    map.on('zoomend', zoomTier)

    // ── 指针交互：点选、落点、拖动点位 / 设备位、Shift 框选 ──
    let drag:
      | { kind: 'poi'; ids: string[]; origin: Map<string, Pixel>; start: Pixel; moved: boolean }
      | { kind: 'slot'; id: string; origin: Pixel | null; moved: boolean }
      | { kind: 'box'; x0: number; y0: number; additive: boolean }
      | null = null

    const poiAt = (e: MapLayerMouseEvent | MapMouseEvent) => {
      const layers = POI_LAYERS.filter((l) => map.getLayer(l))
      const hit = map.queryRenderedFeatures(e.point, {
        layers: [...layers, 'slots'].filter((l) => map.getLayer(l)),
      })[0]
      return hit
    }

    const snapPoint = (p: Pixel, moving: ReadonlySet<string>) => {
      const s = latest.current
      if (!s.snap) return { p, guides: [] as [number, number][][] }
      const at = map.project(toLngLat(p))
      const candidates: Pixel[] = [
        ...s.routes.flatMap((r) => r.points.map(([x, y]) => ({ x, y }))),
        ...s.pois.filter((o) => !moving.has(o.id)).map((o) => o.pixel),
      ]
      let best: { d: number; q: Pixel } | null = null
      for (const q of candidates) {
        const sq = map.project(toLngLat(q))
        const d = Math.hypot(sq.x - at.x, sq.y - at.y)
        if (d < SNAP_POINT && (!best || d < best.d)) best = { d, q }
      }
      if (best) return { p: { ...best.q }, guides: [] }
      const out = { ...p }
      const guides: [number, number][][] = []
      for (const o of s.pois) {
        if (moving.has(o.id)) continue
        const so = map.project(toLngLat(o.pixel))
        if (Math.abs(so.x - at.x) < SNAP_AXIS) {
          out.x = o.pixel.x
          guides.push([toLngLat(o.pixel), toLngLat({ x: o.pixel.x, y: p.y })])
        }
        if (Math.abs(so.y - at.y) < SNAP_AXIS) {
          out.y = o.pixel.y
          guides.push([toLngLat(o.pixel), toLngLat({ x: p.x, y: o.pixel.y })])
        }
      }
      return { p: out, guides }
    }

    const setGuides = (lines: [number, number][][]) =>
      (map.getSource('guides') as GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: lines.map((coordinates) => ({
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates },
        })),
      } as GeoData)

    map.on('mousedown', (e) => {
      const s = latest.current
      if (s.readOnly || e.originalEvent.button !== 0) return
      const hit = poiAt(e)
      if (hit?.layer.id === 'slots') {
        const id = String(hit.properties?.id)
        const slot = s.slots.find((x) => x.id === id)
        drag = { kind: 'slot', id, origin: slot?.position?.pixel ?? null, moved: false }
        map.dragPan.disable()
        return
      }
      if (hit) {
        const id = String(hit.properties?.id)
        const ids = s.selectedIds.has(id) ? [...s.selectedIds] : [id]
        const origin = new Map(
          s.pois.filter((p) => ids.includes(p.id)).map((p) => [p.id, { ...p.pixel }] as const),
        )
        drag = {
          kind: 'poi',
          ids,
          origin,
          start: toPixel(e.lngLat.lng, e.lngLat.lat),
          moved: false,
        }
        map.dragPan.disable()
        return
      }
      if (e.originalEvent.shiftKey) {
        drag = { kind: 'box', x0: e.point.x, y0: e.point.y, additive: true }
        map.dragPan.disable()
      }
    })

    map.on('mousemove', (e) => {
      const hit = !drag ? poiAt(e) : null
      map.getCanvas().style.cursor = drag
        ? 'grabbing'
        : hit && !latest.current.readOnly
          ? 'grab'
          : latest.current.mode === 'place'
            ? 'crosshair'
            : ''
      if (!drag) return
      if (drag.kind === 'box') {
        setBox({ x0: drag.x0, y0: drag.y0, x1: e.point.x, y1: e.point.y })
        return
      }
      const here = toPixel(e.lngLat.lng, e.lngLat.lat)
      if (drag.kind === 'slot') {
        drag.moved = true
        const { p, guides } = snapPoint(here, new Set())
        setGuides(guides)
        renderSlots(map, latest.current, { id: drag.id, pixel: p })
        return
      }
      const dx = here.x - drag.start.x
      const dy = here.y - drag.start.y
      const screenMoved = Math.hypot(dx, dy) * map.getZoom() > 0 // 任何移动都算；点击判定见 mouseup
      if (!screenMoved) return
      drag.moved = true
      // 单个点位才做吸附（多选整体平移保持相对位置）
      let offset = { x: dx, y: dy }
      if (drag.ids.length === 1) {
        const id = drag.ids[0] as string
        const o = drag.origin.get(id) as Pixel
        const { p, guides } = snapPoint({ x: o.x + dx, y: o.y + dy }, new Set(drag.ids))
        offset = { x: p.x - o.x, y: p.y - o.y }
        setGuides(guides)
      }
      const moved = new Map(
        [...drag.origin].map(([id, o]) => [id, { x: o.x + offset.x, y: o.y + offset.y }] as const),
      )
      renderPois(map, latest.current, moved)
    })

    map.on('mouseup', (e) => {
      const s = latest.current
      const d = drag
      drag = null
      map.dragPan.enable()
      setGuides([])
      if (!d) return
      if (d.kind === 'box') {
        setBox(null)
        const a = toPixel(...(map.unproject([d.x0, d.y0]).toArray() as [number, number]))
        const b = toPixel(e.lngLat.lng, e.lngLat.lat)
        const [x0, x1] = [Math.min(a.x, b.x), Math.max(a.x, b.x)]
        const [y0, y1] = [Math.min(a.y, b.y), Math.max(a.y, b.y)]
        const ids = s.pois
          .filter((p) => p.pixel.x >= x0 && p.pixel.x <= x1 && p.pixel.y >= y0 && p.pixel.y <= y1)
          .map((p) => p.id)
        s.onSelect(ids, d.additive)
        return
      }
      const here = toPixel(e.lngLat.lng, e.lngLat.lat)
      if (d.kind === 'slot') {
        if (d.moved) {
          const { p } = snapPoint(here, new Set())
          s.onMoveSlot(d.id, d.origin, { x: Math.round(p.x), y: Math.round(p.y) })
        } else s.onSelectSlot(d.id)
        return
      }
      const startScreen = map.project(toLngLat(d.start))
      const moved = Math.hypot(startScreen.x - e.point.x, startScreen.y - e.point.y) > 3
      if (!moved) {
        renderPois(map, s)
        const id =
          d.ids.length === 1 || !s.selectedIds.has(d.ids[0] as string) ? d.ids[0] : undefined
        const clicked = String(poiAt(e)?.properties?.id ?? id ?? '')
        if (clicked) s.onSelect([clicked], e.originalEvent.shiftKey || e.originalEvent.metaKey)
        return
      }
      let offset = { x: here.x - d.start.x, y: here.y - d.start.y }
      if (d.ids.length === 1) {
        const o = d.origin.get(d.ids[0] as string) as Pixel
        const { p } = snapPoint({ x: o.x + offset.x, y: o.y + offset.y }, new Set(d.ids))
        offset = { x: p.x - o.x, y: p.y - o.y }
      }
      s.onMovePois(
        [...d.origin].map(([id, from]) => ({
          id,
          from,
          to: { x: Math.round(from.x + offset.x), y: Math.round(from.y + offset.y) },
        })),
      )
    })

    map.on('click', (e) => {
      const s = latest.current
      if (poiAt(e)) return
      if (s.mode === 'place' && !s.readOnly) {
        const p = toPixel(e.lngLat.lng, e.lngLat.lat)
        if (p.x >= 0 && p.y >= 0 && p.x <= frame.width && p.y <= frame.height)
          s.onPlace({ x: Math.round(p.x), y: Math.round(p.y) })
        return
      }
      if (!e.originalEvent.shiftKey) {
        s.onSelect([], false)
        s.onSelectSlot(null)
      }
    })

    // 触屏（手机只读）：轻点选中
    map.on('touchend', (e) => {
      const hit = poiAt(e as unknown as MapMouseEvent)
      if (hit?.layer.id === 'slots') latest.current.onSelectSlot(String(hit.properties?.id))
      else if (hit) latest.current.onSelect([String(hit.properties?.id)], false)
    })

    const ro = new ResizeObserver(() => map.resize())
    ro.observe(container.current)
    return () => {
      ro.disconnect()
      map.remove()
      mapRef.current = null
      setReady(false)
    }
  }, [props.basemap.tiles?.url, props.basemap.imageUrl, frame.width, frame.height])

  // ── 数据 → 源 ──
  useEffect(() => {
    const map = mapRef.current
    // 底图换版本重建地图时，新图的数据源还没建好
    if (!ready || !map || !map.getSource('pois')) return
    renderPois(map, props)
    renderSlots(map, props)
    ;(map.getSource('routes') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: props.showRoutes
        ? props.routes.map((r) => ({
            type: 'Feature',
            properties: { id: r.id },
            geometry: {
              type: 'LineString',
              coordinates: r.points.map(([x, y]) => toLngLat({ x, y })),
            },
          }))
        : [],
    })
    for (const id of ['poi-far', 'poi-mid', 'poi-near'])
      map.setLayoutProperty(id, 'icon-allow-overlap', !props.collisionPreview)
  })

  // 列表里点选：飞到该点位
  useEffect(() => {
    const map = mapRef.current
    const poi = props.focus && props.pois.find((p) => p.id === props.focus?.id)
    if (!ready || !map || !poi) return
    map.easeTo({
      center: toLngLat(poi.pixel),
      zoom: Math.max(map.getZoom(), tiers.mid),
      duration: 320,
    })
  }, [props.focus?.nonce, ready])

  const zoomBy = (d: number) =>
    mapRef.current?.easeTo({ zoom: (mapRef.current?.getZoom() ?? 0) + d, duration: 200 })
  const fit = () =>
    mapRef.current?.fitBounds(basemapPseudoBounds(frame) as LngLatBoundsLike, {
      padding: 16,
      duration: 320,
    })

  return (
    <div className={cx('relative overflow-hidden bg-surface-sunken', props.className)}>
      {/* MapLibre 会给容器加 position: relative，所以外面再包一层负责铺满 */}
      <div className="absolute inset-0">
        <div ref={container} className="size-full" data-testid="space-map" />
      </div>
      {box && (
        <div
          aria-hidden
          className="pointer-events-none absolute border border-accent-secondary bg-(--zj-map-marker-selected-halo)"
          style={{
            left: Math.min(box.x0, box.x1),
            top: Math.min(box.y0, box.y1),
            width: Math.abs(box.x1 - box.x0),
            height: Math.abs(box.y1 - box.y0),
          }}
        />
      )}
      <div className="absolute right-3 bottom-3 flex flex-col gap-1">
        <IconButton label="放大" size="sm" variant="secondary" onClick={() => zoomBy(1)}>
          <Plus {...icon} aria-hidden />
        </IconButton>
        <IconButton label="缩小" size="sm" variant="secondary" onClick={() => zoomBy(-1)}>
          <Minus {...icon} aria-hidden />
        </IconButton>
        <IconButton label="看全图" size="sm" variant="secondary" onClick={fit}>
          <Maximize {...icon} aria-hidden />
        </IconButton>
      </div>
    </div>
  )

  function renderPois(map: MapLibreMap, s: EditorMapProps, moved?: Map<string, Pixel>) {
    ;(map.getSource('pois') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: s.pois.map((p, i) => {
        const at = moved?.get(p.id) ?? p.pixel
        return {
          type: 'Feature',
          properties: {
            id: p.id,
            icon: p.iconKey ?? DEFAULT_ICON,
            level: p.displayLevel,
            selected: s.selectedIds.has(p.id),
            hidden: p.status === 'hidden',
            name: p.name.zh,
            // 优先级：选中 > 远档 > 中 > 近，同档按创建顺序
            rank: (p.displayLevel === 'far' ? 0 : p.displayLevel === 'mid' ? 1000 : 2000) + i,
          },
          geometry: { type: 'Point', coordinates: toLngLat(at) },
        }
      }),
    } as GeoData)
  }

  function renderSlots(map: MapLibreMap, s: EditorMapProps, moving?: { id: string; pixel: Pixel }) {
    ;(map.getSource('slots') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: s.slots
        .map((slot) => {
          const pixel = moving?.id === slot.id ? moving.pixel : slot.position?.pixel
          if (!pixel) return null
          return {
            type: 'Feature' as const,
            properties: { id: slot.id, here: slot.id === s.selectedSlotId },
            geometry: { type: 'Point' as const, coordinates: toLngLat(pixel) },
          }
        })
        .filter((f) => f !== null),
    } as GeoData)
  }
}
