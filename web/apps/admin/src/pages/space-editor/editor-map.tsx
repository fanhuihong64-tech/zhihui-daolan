import type { DeviceSlot, Poi } from '@zhijing/contract'
import {
  BASEMAP_ZOOM_OFFSET,
  type BasemapFrame,
  basemapPseudoBounds,
  effectiveIconKey,
  indexNodes,
  type Pt,
  pixelToPseudo,
  pseudoToPixel,
  type RouteGraph,
  type SnapTarget,
  snapToGraph,
} from '@zhijing/core'
import { Button, cx, IconButton, icon } from '@zhijing/ui'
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
import { Maximize, Minus, Plus, RotateCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { buildSprites, readMapColors } from './markers.ts'
import { tileUrlsAround } from './tile-prefetch.ts'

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
  /** 路网（本地编辑中的整张图） */
  network: RouteGraph
  slots: readonly DeviceSlot[]
  /** 选中的路段与要高亮的节点（路网检查「定位」） */
  selectedEdgeIds: ReadonlySet<string>
  highlight?: { nodeIds: string[]; edgeIds: string[]; at: Pt | null; nonce: number } | null
  /** 试走路线：每段一条折线，stops 为按顺序的目的地位置 */
  plan?: { lines: [number, number][][]; stops: Pt[] } | null
  /** 画路模式下当前路的末端节点（画预览线用） */
  drawFrom: string | null
  /** 点位名称标签（MapLibre symbol 文字，自托管字形） */
  showLabels: boolean
  selectedIds: ReadonlySet<string>
  selectedSlotId: string | null
  mode: 'select' | 'place' | 'draw'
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
  onDrawPoint: (target: SnapTarget | Pt) => void
  onDrawEnd: () => void
  onSelectEdges: (ids: string[], additive: boolean) => void
  onMoveNode: (id: string, to: Pt) => void
  /** 路网相关的面板开着：Shift 框选选路段而不是点位 */
  roadsActive?: boolean
  selectedNodeIds?: ReadonlySet<string>
  onSelectNodes?: (ids: string[], additive: boolean) => void
  /** Shift 框选（路网）：原图像素框 */
  onBoxRoads?: (box: { x0: number; y0: number; x1: number; y1: number }, additive: boolean) => void
  /** 双击路段：选中整条路（到路口为止） */
  onSelectChain?: (edgeId: string) => void
  /** 悬空端点（多半是想连没连上）与孤立段：画成提醒色 */
  marks?: { danglingNodeIds: readonly string[]; isolatedEdgeIds: readonly string[] } | null
  /** 路线检查：一台设备到全部点位的路线；active 的那条加粗，到不了的点位标红 */
  routeCheck?: {
    lines: { poiId: string; coords: [number, number][] }[]
    unreachable: { poiId: string; at: Pt }[]
    active: string | null
  } | null
  onPickCheckRoute?: (poiId: string) => void
  className?: string
  /** 项目换过的图标：图标键 → 图片地址 */
  iconOverrides?: Partial<Record<string, string>> | undefined
}

type MapStatus = 'loading' | 'ready' | 'error' | 'lost'

/** 地图字形：后台静态发布的思源黑体子集（见 @zhijing/fonts/glyphs），终端读同一份 */
export const LABEL_FONT = 'Noto Sans SC Medium'
/** 屏幕像素：画路吸附到节点 / 线段（M2 计划 §7） */
const SNAP_NODE = 12
const SNAP_EDGE = 8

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
  /** 底图状态：加载中 / 好了 / 失败（可重试）/ 显卡上下文丢了（自动恢复中） */
  const [status, setStatus] = useState<MapStatus>('loading')
  const [attempt, setAttempt] = useState(0)
  /** 重建地图（重试、显卡恢复失败）时保持原来的视角，画面不跳 */
  const camera = useRef<{ key: string; center: [number, number]; zoom: number } | null>(null)
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const { frame } = props.basemap
  const basemapKey = `${props.basemap.tiles?.url ?? ''}|${props.basemap.imageUrl ?? ''}|${frame.width}x${frame.height}`
  const minZoom = props.basemap.tiles?.minZoom ?? 10
  const maxZoom = props.basemap.tiles?.maxZoom ?? 10 + frame.maxLevel
  const tiers = zoomTiers(minZoom, maxZoom)

  const toLngLat = (p: Pixel) => {
    const g = pixelToPseudo(frame, p.x, p.y)
    return [g.lng, g.lat] as [number, number]
  }
  const toPixel = (lng: number, lat: number) => pseudoToPixel(frame, lng, lat)

  // 项目换了图标：重画点位精灵图（底板、选中态照旧）
  const overridesKey = JSON.stringify(props.iconOverrides ?? {})
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || !container.current) return
    void overridesKey
    let cancelled = false
    void buildSprites(
      readMapColors(container.current),
      undefined,
      latest.current.iconOverrides,
    ).then((sprites) => {
      if (cancelled) return
      for (const sprite of sprites)
        if (map.hasImage(sprite.id)) map.updateImage(sprite.id, sprite.data)
        else map.addImage(sprite.id, sprite.data, { pixelRatio: sprite.pixelRatio })
      map.triggerRepaint()
    })
    return () => {
      cancelled = true
    }
  }, [overridesKey, ready])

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
      glyphs: `${window.location.origin}/glyphs/{fontstack}/{range}.pbf`,
      sources: { basemap: source },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': surface || 'transparent' } },
        {
          id: 'basemap',
          type: 'raster',
          source: 'basemap',
          // 淡入 300ms（原为 0）：新瓦片就绪前旧瓦片一直在下面显示，淡入完成后才换下，
          // 缩放途中不闪空白；配合下面放大的瓦片缓存与 moveend 预取（第七件 13）
          paint: { 'raster-fade-duration': 300 },
        },
      ],
    }
    const pad = (bounds[1][0] - bounds[0][0]) * 0.15
    setStatus('loading')
    // 只有同一张底图重建（重试、显卡恢复）才沿用旧视角；换了底图回到全图
    const kept = camera.current?.key === basemapKey ? camera.current : null
    const map = new MapLibreMap({
      container: container.current,
      style,
      ...(kept
        ? { center: kept.center, zoom: kept.zoom }
        : { bounds: bounds as LngLatBoundsLike, fitBoundsOptions: { padding: 16 } }),
      maxBounds: [
        [bounds[0][0] - pad, bounds[0][1] - pad],
        [bounds[1][0] + pad, bounds[1][1] + pad],
      ],
      // 栅格源低于自身 minzoom 时 MapLibre 不请求任何瓦片：窄屏「适配全图」会落到 minzoom 以下变成空白，
      // 所以有底图时地图最小缩放就是瓦片最小级（窄屏看到最小级的一部分，可拖动）；没底图时留两级余量
      minZoom: props.basemap.tiles ? minZoom : minZoom - 2,
      maxZoom: maxZoom + 1,
      renderWorldCopies: false,
      // 瓦片缓存放大（默认按视口估算、几十块量级）：缩放后上一级瓦片留在缓存里当覆盖，
      // 新瓦片到达前先显示放大的旧瓦片，不露底（第七件 13）
      maxTileCacheSize: 256,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      boxZoom: false,
      keyboard: false,
      attributionControl: false,
      cooperativeGestures: false,
      // 汉字也走自托管字形（默认会用本机字体现画，和终端不一致，缺字体的机器上还会成方块）
      localIdeographFontFamily: false,
    })
    map.touchZoomRotate.disableRotation()
    mapRef.current = map

    // ── 底图健康：瓦片连续失败、长时间没出图、显卡上下文丢失 → 明确的状态与恢复 ──
    let tileOk = !props.basemap.tiles
    let tileErrors = 0
    let lostTimer: ReturnType<typeof setTimeout> | undefined
    let loadedOnce = false
    // 20 秒一块瓦片都没出来（或样式都没加载完）才算失败；之后瓦片再慢也只是在加载，不挡操作
    const slowTimer = setTimeout(() => {
      if (!tileOk || !loadedOnce) setStatus('error')
    }, 20_000)
    map.once('load', () => {
      loadedOnce = true
    })
    map.on('data', (e) => {
      if ((e as { sourceId?: string }).sourceId === 'basemap' && (e as { tile?: unknown }).tile) {
        tileOk = true
        tileErrors = 0
      }
    })
    map.on('error', (e) => {
      const source = (e as { sourceId?: string }).sourceId
      if (source !== 'basemap') return
      tileErrors++
      // 一块也没出来就连错 3 次：多半是瓦片没生成或服务端读不出来，别让用户对着黑屏等
      if (!tileOk && tileErrors >= 3) setStatus('error')
    })
    map.on('idle', () => {
      if (tileOk) setStatus((s) => (s === 'lost' ? s : 'ready'))
    })
    map.on('webglcontextlost', () => {
      setStatus('lost')
      // 浏览器通常几百毫秒内还回上下文；4 秒还没回来就整张重建
      lostTimer = setTimeout(() => setAttempt((n) => n + 1), 4000)
    })
    map.on('webglcontextrestored', () => {
      clearTimeout(lostTimer)
      setStatus('ready')
      map.triggerRepaint()
    })

    // ── 瓦片预取（第七件 13）：停稳后把视口外一圈与下一级的瓦片先热进浏览器缓存，
    // 接着缩放时 MapLibre 取同地址直接命中，不出现空白瓦片。已热过的地址不重复请求 ──
    const warmed = new Set<string>()
    let prefetchTimer: ReturnType<typeof setTimeout> | undefined
    const prefetch = () => {
      const tiles = props.basemap.tiles
      if (!tiles) return
      const b = map.getBounds()
      const nw = pseudoToPixel(frame, b.getWest(), b.getNorth())
      const se = pseudoToPixel(frame, b.getEast(), b.getSouth())
      const urls = tileUrlsAround(
        tiles.url,
        frame,
        { x0: nw.x, y0: nw.y, x1: se.x, y1: se.y },
        map.getZoom(),
      )
      for (const u of urls) {
        if (warmed.has(u)) continue
        warmed.add(u)
        void fetch(u).catch(() => undefined)
      }
    }
    const schedulePrefetch = () => {
      clearTimeout(prefetchTimer)
      prefetchTimer = setTimeout(prefetch, 350)
    }
    map.on('moveend', schedulePrefetch)
    map.once('idle', schedulePrefetch)
    // 端到端测试与截图脚本用：底图像素 → 屏幕坐标（生产包不挂）
    if (import.meta.env.MODE !== 'production')
      (window as unknown as { __zjEditorMap?: unknown }).__zjEditorMap = {
        project: (x: number, y: number) => map.project(toLngLat({ x, y })),
        status: () => statusRef.current,
        /** 某个 GeoJSON 源里有几个要素（draw = 橡皮筋线，check = 路线检查） */
        featureCount: (id: string) =>
          (
            (map.getSource(id) as GeoJSONSource | undefined)?.serialize() as
              | { data?: { features?: unknown[] } }
              | undefined
          )?.data?.features?.length ?? 0,
        camera: () => ({ ...map.getCenter(), zoom: map.getZoom() }),
        /** 测试用：模拟显卡上下文丢失 */
        loseContext: () =>
          (map.getCanvas().getContext('webgl2') ?? map.getCanvas().getContext('webgl'))
            ?.getExtension('WEBGL_lose_context')
            ?.loseContext(),
        zoomTo: (zoom: number, x: number, y: number) =>
          map.jumpTo({ zoom, center: toLngLat({ x, y }) }),
        loaded: () => map.loaded() && !!map.getLayer('poi-far'),
      }

    map.on('load', async () => {
      for (const sprite of await buildSprites(colors, undefined, latest.current.iconOverrides))
        if (!map.hasImage(sprite.id))
          map.addImage(sprite.id, sprite.data, { pixelRatio: sprite.pixelRatio })
      map.addSource('routes', { type: 'geojson', data: empty })
      map.addSource('nodes', { type: 'geojson', data: empty })
      map.addSource('plan', { type: 'geojson', data: empty })
      map.addSource('draw', { type: 'geojson', data: empty })
      map.addSource('mark', { type: 'geojson', data: empty })
      map.addSource('pois', { type: 'geojson', data: empty })
      map.addSource('slots', { type: 'geojson', data: empty })
      map.addSource('guides', { type: 'geojson', data: empty })
      map.addSource('marks', { type: 'geojson', data: empty })
      map.addSource('check', { type: 'geojson', data: empty })
      const round = { 'line-cap': 'round', 'line-join': 'round' } as const
      // 路网：墨色细线 + 白描边；台阶虚线；车行道略粗；选中石青 + 藤黄光晕
      map.addLayer({
        id: 'route-halo',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'selected'], true],
        layout: round,
        paint: { 'line-color': colors.halo, 'line-width': 14 },
      })
      map.addLayer({
        id: 'route-casing',
        type: 'line',
        source: 'routes',
        layout: round,
        paint: {
          'line-color': colors.ring,
          'line-width': ['case', ['==', ['get', 'kind'], 'road'], 7, 5],
        },
      })
      map.addLayer({
        id: 'route',
        type: 'line',
        source: 'routes',
        filter: ['!=', ['get', 'kind'], 'stairs'],
        layout: round,
        paint: {
          'line-color': ['case', ['get', 'selected'], colors.selected, colors.poi],
          'line-width': ['case', ['==', ['get', 'kind'], 'road'], 3.5, 2.5],
          'line-opacity': ['case', ['get', 'accessible'], 1, 0.7],
        },
      })
      map.addLayer({
        id: 'route-stairs',
        type: 'line',
        source: 'routes',
        filter: ['==', ['get', 'kind'], 'stairs'],
        paint: {
          'line-color': ['case', ['get', 'selected'], colors.selected, colors.poi],
          'line-width': 3,
          'line-dasharray': [1, 1],
        },
      })
      // 试走路线：石青 + 白色描边（终端体验设计 §6.1，后台按比例缩小）
      map.addLayer({
        id: 'plan-casing',
        type: 'line',
        source: 'plan',
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: round,
        paint: { 'line-color': colors.ring, 'line-width': 11 },
      })
      map.addLayer({
        id: 'plan',
        type: 'line',
        source: 'plan',
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: round,
        paint: { 'line-color': colors.route, 'line-width': 6 },
      })
      // 孤立段：提醒色描在路下面
      map.addLayer({
        id: 'marks-isolated',
        type: 'line',
        source: 'marks',
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: round,
        paint: { 'line-color': colors.warning, 'line-width': 9, 'line-opacity': 0.55 },
      })
      // 路线检查：全部路线细线，选中那条粗线（石青 + 白描边）
      map.addLayer({
        id: 'check-all',
        type: 'line',
        source: 'check',
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!', ['get', 'active']]],
        layout: round,
        paint: { 'line-color': colors.route, 'line-width': 2, 'line-opacity': 0.45 },
      })
      map.addLayer({
        id: 'check-active-casing',
        type: 'line',
        source: 'check',
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['get', 'active']],
        layout: round,
        paint: { 'line-color': colors.ring, 'line-width': 11 },
      })
      map.addLayer({
        id: 'check-active',
        type: 'line',
        source: 'check',
        filter: ['all', ['==', ['geometry-type'], 'LineString'], ['get', 'active']],
        layout: round,
        paint: { 'line-color': colors.route, 'line-width': 6 },
      })
      map.addLayer({
        id: 'nodes',
        type: 'circle',
        source: 'nodes',
        minzoom: tiers.mid - 0.5,
        paint: {
          'circle-radius': ['case', ['get', 'selected'], 6, ['get', 'linked'], 4, 3],
          'circle-color': [
            'case',
            ['get', 'selected'],
            colors.selected,
            ['get', 'linked'],
            colors.poi,
            colors.ring,
          ],
          'circle-stroke-color': ['case', ['get', 'selected'], colors.ring, colors.poi],
          'circle-stroke-width': ['case', ['get', 'selected'], 2, 1.5],
        },
      })
      // 悬空端点：提醒色圆圈（各缩放档都显示，好找）
      map.addLayer({
        id: 'marks-dangling',
        type: 'circle',
        source: 'marks',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 9,
          'circle-color': 'transparent',
          'circle-stroke-color': colors.warning,
          'circle-stroke-width': 2.5,
        },
      })
      // 路线检查：到不了的点位标红
      map.addLayer({
        id: 'check-bad',
        type: 'circle',
        source: 'check',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 13,
          'circle-color': 'transparent',
          'circle-stroke-color': colors.danger,
          'circle-stroke-width': 3,
        },
      })
      map.addLayer({
        id: 'draw',
        type: 'line',
        source: 'draw',
        filter: ['==', ['geometry-type'], 'LineString'],
        paint: { 'line-color': colors.selected, 'line-width': 2.5, 'line-dasharray': [2, 1.5] },
      })
      map.addLayer({
        id: 'draw-snap',
        type: 'circle',
        source: 'draw',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 6,
          'circle-color': colors.halo,
          'circle-stroke-color': colors.selected,
          'circle-stroke-width': 2,
        },
      })
      // 路网检查「定位」：藤黄光圈
      map.addLayer({
        id: 'mark',
        type: 'circle',
        source: 'mark',
        paint: {
          'circle-radius': 26,
          'circle-color': colors.halo,
          'circle-stroke-color': colors.selected,
          'circle-stroke-width': 2.5,
        },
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
            // 名称标签：远档只有墨点不出字；文字参与碰撞（互相压住的标签自动隐藏，图标保留）
            'text-field': [
              'step',
              ['zoom'],
              '',
              minZoom + 0.5,
              ['case', ['get', 'label'], ['get', 'name'], ''],
            ] as unknown as ExpressionSpecification,
            'text-font': [LABEL_FONT],
            'text-size': 13,
            'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
            'text-radial-offset': 1.6,
            'text-justify': 'auto',
            'text-optional': true,
            'text-allow-overlap': false,
            'text-padding': 4,
          },
          // 终端不显示的点位在后台半透明
          paint: {
            'icon-opacity': ['case', ['get', 'hidden'], 0.4, 1],
            'text-opacity': ['case', ['get', 'hidden'], 0.5, 1],
            'text-color': selected ? colors.selected : colors.poi,
            'text-halo-color': colors.ring,
            'text-halo-width': 1.6,
          },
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
      map.addLayer({
        id: 'plan-stops',
        type: 'circle',
        source: 'plan',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 10,
          'circle-color': colors.route,
          'circle-stroke-color': colors.ring,
          'circle-stroke-width': 2,
        },
      })
      map.addLayer({
        id: 'plan-stop-no',
        type: 'symbol',
        source: 'plan',
        filter: ['==', ['geometry-type'], 'Point'],
        layout: {
          'text-field': ['to-string', ['get', 'no']],
          'text-font': [LABEL_FONT],
          'text-size': 12,
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': colors.ring },
      })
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
      | { kind: 'node'; id: string; moved: boolean }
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
        ...s.network.nodes.map((n) => ({ x: n.x, y: n.y })),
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

    /** 当前缩放下一个屏幕像素是多少原图像素 */
    const imagePerScreen = () =>
      2 ** ((frame.zoomOffset ?? BASEMAP_ZOOM_OFFSET) + frame.maxLevel - map.getZoom())
    const drawSnap = (e: MapMouseEvent): SnapTarget | Pt => {
      const p = toPixel(e.lngLat.lng, e.lngLat.lat)
      const k = imagePerScreen()
      const hit = snapToGraph(latest.current.network, p, {
        node: SNAP_NODE * k,
        edge: SNAP_EDGE * k,
      })
      return hit ?? { x: Math.round(p.x), y: Math.round(p.y) }
    }
    const inImage = (p: Pt) => p.x >= 0 && p.y >= 0 && p.x <= frame.width && p.y <= frame.height
    const edgeAt = (e: MapMouseEvent) => {
      const layers = ['route', 'route-stairs'].filter((l) => map.getLayer(l))
      const hit = map.queryRenderedFeatures(
        [
          [e.point.x - 5, e.point.y - 5],
          [e.point.x + 5, e.point.y + 5],
        ],
        { layers },
      )[0]
      return hit ? String(hit.properties?.id) : null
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
      if (s.readOnly || e.originalEvent.button !== 0 || s.mode === 'draw') return
      const node = map.getLayer('nodes')
        ? map.queryRenderedFeatures(e.point, { layers: ['nodes'] })[0]
        : undefined
      if (node && !poiAt(e)) {
        drag = { kind: 'node', id: String(node.properties?.id), moved: false }
        map.dragPan.disable()
        return
      }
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
      const st = latest.current
      if (st.mode === 'draw' && !st.readOnly) {
        map.getCanvas().style.cursor = 'crosshair'
        const target = drawSnap(e)
        const at = 'kind' in target ? target.point : target
        const from = st.drawFrom ? st.network.nodes.find((n) => n.id === st.drawFrom) : null
        ;(map.getSource('draw') as GeoJSONSource | undefined)?.setData({
          type: 'FeatureCollection',
          features: [
            ...(from
              ? [
                  {
                    type: 'Feature',
                    properties: {},
                    geometry: { type: 'LineString', coordinates: [toLngLat(from), toLngLat(at)] },
                  },
                ]
              : []),
            ...('kind' in target
              ? [
                  {
                    type: 'Feature',
                    properties: {},
                    geometry: { type: 'Point', coordinates: toLngLat(at) },
                  },
                ]
              : []),
          ],
        } as GeoData)
        return
      }
      if (drag?.kind === 'node') {
        drag.moved = true
        const here = toPixel(e.lngLat.lng, e.lngLat.lat)
        const moved = {
          ...st.network,
          nodes: st.network.nodes.map((n) =>
            n.id === (drag as { id: string }).id ? { ...n, ...here } : n,
          ),
        }
        renderNetwork(map, { ...st, network: moved })
        return
      }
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

    /** 刚点了节点：随后的 click 不再当成点空白处清空选择 */
    let nodeClicked = false
    map.on('mouseup', (e) => {
      const s = latest.current
      const d = drag
      drag = null
      map.dragPan.enable()
      setGuides([])
      if (!d) return
      if (d.kind === 'node') {
        if (d.moved) {
          const p = toPixel(e.lngLat.lng, e.lngLat.lat)
          s.onMoveNode(d.id, { x: Math.round(p.x), y: Math.round(p.y) })
        } else s.onSelectNodes?.([d.id], e.originalEvent.shiftKey)
        nodeClicked = true
        return
      }
      if (d.kind === 'box') {
        setBox(null)
        const a = toPixel(...(map.unproject([d.x0, d.y0]).toArray() as [number, number]))
        const b = toPixel(e.lngLat.lng, e.lngLat.lat)
        const [x0, x1] = [Math.min(a.x, b.x), Math.max(a.x, b.x)]
        const [y0, y1] = [Math.min(a.y, b.y), Math.max(a.y, b.y)]
        if (s.roadsActive && s.onBoxRoads) {
          s.onBoxRoads({ x0, y0, x1, y1 }, d.additive)
          return
        }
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
      if (nodeClicked) {
        nodeClicked = false
        return
      }
      if (s.routeCheck && s.onPickCheckRoute && map.getLayer('check-all')) {
        const hit = map.queryRenderedFeatures(
          [
            [e.point.x - 5, e.point.y - 5],
            [e.point.x + 5, e.point.y + 5],
          ],
          { layers: ['check-active', 'check-all'] },
        )[0]
        if (hit) {
          s.onPickCheckRoute(String(hit.properties?.poiId))
          return
        }
      }
      if (s.mode === 'draw' && !s.readOnly) {
        const target = drawSnap(e)
        if (inImage('kind' in target ? target.point : target)) s.onDrawPoint(target)
        return
      }
      if (poiAt(e)) return
      if (s.mode === 'select' && !s.readOnly) {
        const edge = edgeAt(e)
        if (edge) {
          s.onSelectEdges([edge], e.originalEvent.shiftKey)
          return
        }
      }
      if (s.mode === 'place' && !s.readOnly) {
        const p = toPixel(e.lngLat.lng, e.lngLat.lat)
        if (p.x >= 0 && p.y >= 0 && p.x <= frame.width && p.y <= frame.height)
          s.onPlace({ x: Math.round(p.x), y: Math.round(p.y) })
        return
      }
      if (!e.originalEvent.shiftKey) {
        s.onSelect([], false)
        s.onSelectSlot(null)
        s.onSelectEdges([], false)
        s.onSelectNodes?.([], false)
      }
    })
    map.on('dblclick', (e) => {
      const s = latest.current
      if (s.mode === 'select' && !s.readOnly && s.onSelectChain) {
        const edge = edgeAt(e)
        if (edge) {
          e.preventDefault()
          s.onSelectChain(edge)
        }
        return
      }
      if (s.mode !== 'draw') return
      e.preventDefault()
      s.onDrawEnd()
    })
    // 指针离开地图（比如去点「保存」）：橡皮筋线收起，不留一条拖到半路的虚线
    map.getCanvasContainer().addEventListener('mouseleave', () => {
      ;(map.getSource('draw') as GeoJSONSource | undefined)?.setData(empty)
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
      clearTimeout(slowTimer)
      clearTimeout(lostTimer)
      clearTimeout(prefetchTimer)
      const c = map.getCenter()
      camera.current = { key: basemapKey, center: [c.lng, c.lat], zoom: map.getZoom() }
      map.remove()
      mapRef.current = null
      setReady(false)
    }
  }, [props.basemap.tiles?.url, props.basemap.imageUrl, frame.width, frame.height, attempt])

  const statusRef = useRef(status)
  statusRef.current = status

  // ── 数据 → 源 ──
  useEffect(() => {
    const map = mapRef.current
    // 底图换版本重建地图时，新图的数据源还没建好
    if (!ready || !map?.getSource('pois')) return
    renderPois(map, props)
    renderSlots(map, props)
    renderNetwork(map, props)
    if (props.mode === 'draw') map.doubleClickZoom.disable()
    else map.doubleClickZoom.enable()
    if (props.mode !== 'draw' || !props.drawFrom)
      (map.getSource('draw') as GeoJSONSource).setData(empty)
    ;(map.getSource('plan') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: props.plan
        ? [
            ...props.plan.lines.map((coords) => ({
              type: 'Feature' as const,
              properties: {},
              geometry: {
                type: 'LineString' as const,
                coordinates: coords.map(([x, y]) => toLngLat({ x, y })),
              },
            })),
            ...props.plan.stops.map((p, i) => ({
              type: 'Feature' as const,
              properties: { no: i + 1 },
              geometry: { type: 'Point' as const, coordinates: toLngLat(p) },
            })),
          ]
        : [],
    } as GeoData)
    for (const id of ['poi-far', 'poi-mid', 'poi-near'])
      map.setLayoutProperty(id, 'icon-allow-overlap', !props.collisionPreview)
    const nodeIndex = indexNodes(props.network)
    const marks = props.showRoutes && !props.readOnly ? props.marks : null
    ;(map.getSource('marks') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: marks
        ? [
            ...marks.danglingNodeIds.flatMap((id) => {
              const n = nodeIndex.get(id)
              return n
                ? [
                    {
                      type: 'Feature' as const,
                      properties: {},
                      geometry: { type: 'Point' as const, coordinates: toLngLat(n) },
                    },
                  ]
                : []
            }),
            ...marks.isolatedEdgeIds.flatMap((id) => {
              const e = props.network.edges.find((x) => x.id === id)
              const a = e && nodeIndex.get(e.from)
              const b = e && nodeIndex.get(e.to)
              return a && b
                ? [
                    {
                      type: 'Feature' as const,
                      properties: {},
                      geometry: {
                        type: 'LineString' as const,
                        coordinates: [toLngLat(a), toLngLat(b)],
                      },
                    },
                  ]
                : []
            }),
          ]
        : [],
    } as GeoData)
    ;(map.getSource('check') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: props.routeCheck
        ? [
            ...props.routeCheck.lines.map((l) => ({
              type: 'Feature' as const,
              properties: { poiId: l.poiId, active: l.poiId === props.routeCheck?.active },
              geometry: {
                type: 'LineString' as const,
                coordinates: l.coords.map(([x, y]) => toLngLat({ x, y })),
              },
            })),
            ...props.routeCheck.unreachable.map((u) => ({
              type: 'Feature' as const,
              properties: { poiId: u.poiId },
              geometry: { type: 'Point' as const, coordinates: toLngLat(u.at) },
            })),
          ]
        : [],
    } as GeoData)
  })

  // 路网检查「定位」：画藤黄光圈并飞过去
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const h = props.highlight
    ;(map.getSource('mark') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: h?.at
        ? [
            {
              type: 'Feature',
              properties: {},
              geometry: { type: 'Point', coordinates: toLngLat(h.at) },
            },
          ]
        : [],
    } as GeoData)
    if (h?.at)
      map.easeTo({
        center: toLngLat(h.at),
        zoom: Math.max(map.getZoom(), tiers.near - 0.5),
        duration: 320,
      })
  }, [props.highlight?.nonce, ready])

  // 路线检查点了某一条：把整条路线放进视野
  useEffect(() => {
    const map = mapRef.current
    const rc = props.routeCheck
    const line = rc?.active ? rc.lines.find((l) => l.poiId === rc.active) : null
    if (!ready || !map || !line || line.coords.length < 2) return
    const pts = line.coords.map(([x, y]) => toLngLat({ x, y }))
    const lngs = pts.map((p) => p[0])
    const lats = pts.map((p) => p[1])
    map.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      { padding: 64, duration: 320, maxZoom: tiers.near },
    )
  }, [props.routeCheck?.active, ready])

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
      {status !== 'ready' && (
        <MapStatusOverlay
          status={status}
          onRetry={() => {
            setStatus('loading')
            setAttempt((n) => n + 1)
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
            icon: effectiveIconKey(p.iconKey, p.name.zh),
            level: p.displayLevel,
            selected: s.selectedIds.has(p.id),
            hidden: p.status === 'hidden',
            name: p.name.zh,
            label: s.showLabels && p.labelVisible,
            // 优先级：选中 > 远档 > 中 > 近，同档按创建顺序
            rank: (p.displayLevel === 'far' ? 0 : p.displayLevel === 'mid' ? 1000 : 2000) + i,
          },
          geometry: { type: 'Point', coordinates: toLngLat(at) },
        }
      }),
    } as GeoData)
  }

  function renderNetwork(map: MapLibreMap, s: EditorMapProps) {
    const nodes = indexNodes(s.network)
    const hl = new Set(s.highlight?.edgeIds ?? [])
    ;(map.getSource('routes') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: s.showRoutes
        ? s.network.edges.flatMap((e) => {
            const a = nodes.get(e.from)
            const b = nodes.get(e.to)
            if (!a || !b) return []
            return [
              {
                type: 'Feature',
                properties: {
                  id: e.id,
                  kind: e.kind,
                  accessible: e.kind !== 'stairs' && e.accessible,
                  selected: s.selectedEdgeIds.has(e.id) || hl.has(e.id),
                },
                geometry: { type: 'LineString', coordinates: [toLngLat(a), toLngLat(b)] },
              },
            ]
          })
        : [],
    } as GeoData)
    ;(map.getSource('nodes') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features:
        s.showRoutes && !s.readOnly
          ? s.network.nodes.map((n) => ({
              type: 'Feature',
              properties: {
                id: n.id,
                linked: Boolean(n.poiId || n.slotId),
                selected: s.selectedNodeIds?.has(n.id) ?? false,
              },
              geometry: { type: 'Point', coordinates: toLngLat(n) },
            }))
          : [],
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

/** 底图状态：加载中轻提示（不挡操作）；失败与显卡恢复给明确的话和「重新加载」 */
function MapStatusOverlay({ status, onRetry }: { status: MapStatus; onRetry: () => void }) {
  if (status === 'loading')
    return (
      <div
        role="status"
        className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-control border border-line-hairline bg-surface-raised px-3 py-2 text-small text-text-secondary"
      >
        底图加载中…
      </div>
    )
  return (
    <div
      role="alert"
      data-testid="map-status"
      className="absolute inset-0 flex items-center justify-center bg-surface-sunken"
    >
      <div className="flex w-(--zj-layout-toast) max-w-full flex-col items-center gap-3 rounded-card border border-line-hairline bg-surface-raised p-6 text-center">
        <p className="text-body text-text-primary">
          {status === 'lost' ? '显卡刚才被系统收回了，正在恢复地图…' : '底图没加载出来'}
        </p>
        {status === 'error' && (
          <p className="text-small text-text-secondary">
            可能是网络断了一下，或底图还在切片。点重新加载试试；一直不行就到「底图」里看切片状态。
          </p>
        )}
        <Button variant="secondary" leading={<RotateCw {...icon} aria-hidden />} onClick={onRetry}>
          重新加载
        </Button>
      </div>
    </div>
  )
}
