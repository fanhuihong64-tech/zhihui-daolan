import type { DeviceSlot, Poi } from '@zhijing/contract'
import {
  basemapPseudoBounds,
  effectiveIconKey,
  indexNodes,
  type Pt,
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
  type MapTouchEvent,
  type StyleSpecification,
  type SymbolLayerSpecification,
  setWorkerUrl,
} from 'maplibre-gl'
// MapLibre 的 worker 默认按自己模块的相对路径找，打包后不存在；交给 Vite 单独打成 worker 文件
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { Maximize, Minus, Plus, RotateCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  type BasemapSource,
  imagePerScreen as imagePerScreenAt,
  lngLatToPixel,
  type Pixel,
  pixelToLngLat,
  zoomTiers,
} from './map-shared.ts'
import { buildSprites, readMapColors, type SpriteImage } from './markers.ts'
import { pickSlotAt, SLOT_LONG_PRESS, SLOT_LONG_PRESS_CANCEL, SLOT_MOVE_MIN } from './slot-move.ts'
import { tileUrlsAround } from './tile-prefetch.ts'

setWorkerUrl(maplibreWorkerUrl)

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
  /** 移动设备模式里多选的设备位（框选 / Shift 点选） */
  selectedSlotIds?: ReadonlySet<string>
  mode: 'select' | 'place' | 'draw' | 'move'
  readOnly?: boolean
  /** 平板触屏也允许长按拖动设备位（手机仍只读） */
  touchEdit?: boolean
  showRoutes: boolean
  /** 碰撞避让预览：打开后按终端规则隐藏会互相压住的标记 */
  collisionPreview: boolean
  /** 拖动时吸附到路网节点与其他点位的对齐线 */
  snap: boolean
  focus?: { id: string; nonce: number } | null
  onSelect: (ids: string[], additive: boolean) => void
  onSelectSlot: (id: string | null) => void
  /** 框选 / Shift 点选设备位（移动设备模式）；additive 为 Shift 追加 */
  onSelectSlots?: (ids: string[], additive: boolean) => void
  onPlace: (pixel: Pixel) => void
  onMovePois: (moves: { id: string; from: Pixel; to: Pixel }[]) => void
  /** 一台或多台设备位一起挪：批量只发一次 place（B3-2） */
  onMoveSlots: (moves: { id: string; from: Pixel; to: Pixel }[]) => void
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
  /** 地图能力出口（「放到地图中心」、方向键步长）：只暴露读数与镜头，不碰业务数据 */
  apiRef?: { current: EditorMapApi | null } | undefined
}

/** 空间页从地图拿到的只读能力（B3-2） */
export interface EditorMapApi {
  /** 当前地图中心对应的底图像素（整数） */
  center: () => Pixel
  /** 当前缩放下一个屏幕像素等于多少原图像素 */
  imagePerScreen: () => number
  project: (x: number, y: number) => { x: number; y: number }
  camera: () => { lng: number; lat: number; zoom: number }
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
  /** 拖动中的设备位单独放一个数据源：静止的标记不再每帧 setData/重排（200 台帧率） */
  const draggedIds = useRef(new WeakMap<MapLibreMap, string>())
  /** 指针事件每帧最多画一次（rAF 合并），拖动高频事件不会排队堆积 */
  const dragFrame = useRef(0)
  const pendingDrag = useRef<{
    map: MapLibreMap
    props: EditorMapProps
    moving: Map<string, Pixel>
  } | null>(null)
  /** 拖动中按 id 找设备位，避免每帧遍历全部 200 台 */
  const dragLookup = useRef<Map<string, EditorMapProps['slots'][number]> | null>(null)
  const dragLookupFor = useRef<EditorMapProps['slots'] | null>(null)
  /** 单台拖动用 DOM 标记跟随指针（transform 合成，不触发地图重绘与布局） */
  const deviceSprites = useRef<{ device?: string; here?: string }>({})
  const dragMarker = useRef<HTMLDivElement | null>(null)
  const dragMarkerImg = useRef<HTMLImageElement | null>(null)
  const dragMarkerName = useRef<HTMLSpanElement | null>(null)
  const hiddenDragId = useRef<string | null>(null)
  /** 底图状态：加载中 / 好了 / 失败（可重试）/ 显卡上下文丢了（自动恢复中） */
  const [status, setStatus] = useState<MapStatus>('loading')
  const [attempt, setAttempt] = useState(0)
  /** 重建地图（重试、显卡恢复失败）时保持原来的视角，画面不跳 */
  const camera = useRef<{ key: string; center: [number, number]; zoom: number } | null>(null)
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  /** 悬停在设备位上：「拖动可移动」气泡（跟着指针走） */
  const [hover, setHover] = useState<{ x: number; y: number; name: string } | null>(null)
  const { frame } = props.basemap
  const basemapKey = `${props.basemap.tiles?.url ?? ''}|${props.basemap.imageUrl ?? ''}|${frame.width}x${frame.height}`
  const minZoom = props.basemap.tiles?.minZoom ?? 10
  const maxZoom = props.basemap.tiles?.maxZoom ?? 10 + frame.maxLevel
  const tiers = zoomTiers(minZoom, maxZoom)

  const toLngLat = (p: Pixel) => pixelToLngLat(frame, p)
  const toPixel = (lng: number, lat: number) => lngLatToPixel(frame, lng, lat)

  /** 设备位精灵图留一份 data URL：单台拖动时用 DOM 标记跟随指针，颜色与地图上的标记一致 */
  const rememberDeviceSprites = (sprites: SpriteImage[]) => {
    for (const sprite of sprites) {
      if (sprite.id !== 'device' && sprite.id !== 'device-here') continue
      const canvas = document.createElement('canvas')
      canvas.width = sprite.data.width
      canvas.height = sprite.data.height
      canvas.getContext('2d')?.putImageData(sprite.data, 0, 0)
      deviceSprites.current[sprite.id === 'device' ? 'device' : 'here'] = canvas.toDataURL()
    }
  }

  /** 一台设备位的 GeoJSON 要素（静态源与拖动小源共用） */
  function slotFeature(
    s: EditorMapProps,
    slot: EditorMapProps['slots'][number],
    pixel: Pixel | null | undefined,
  ) {
    if (!pixel) return null
    return {
      type: 'Feature' as const,
      properties: {
        id: slot.id,
        name: slot.name,
        label: s.mode === 'move',
        here: slot.id === s.selectedSlotId || (s.selectedSlotIds?.has(slot.id) ?? false),
        // 命中和吸附都用原图像素：屏幕上按投影后的距离判，不受缩放影响
        x: pixel.x,
        y: pixel.y,
      },
      geometry: { type: 'Point' as const, coordinates: toLngLat(pixel) },
    }
  }

  /** 单台拖动的跟随标记：只改 transform（合成层），不触发布局、不触发地图重绘 */
  const showDragMarker = (
    point: { x: number; y: number },
    slot: EditorMapProps['slots'][number] | undefined,
    here: boolean,
    withLabel: boolean,
  ) => {
    const host = container.current
    if (!host) return
    if (!dragMarker.current) {
      const el = document.createElement('div')
      el.setAttribute('data-testid', 'drag-slot-marker')
      el.style.cssText =
        'position:absolute;left:0;top:0;display:none;pointer-events:none;z-index:5;will-change:transform'
      const img = document.createElement('img')
      img.alt = ''
      img.style.cssText = 'display:block;width:28px;height:28px;margin:-14px 0 0 -14px'
      const name = document.createElement('span')
      name.style.cssText = [
        'position:absolute',
        'left:0',
        'top:15px',
        'transform:translateX(-50%)',
        'white-space:nowrap',
        'font-size:12px',
        'line-height:1.2',
        'color:var(--zj-map-poi)',
      ].join(';')
      el.append(img, name)
      host.append(el)
      dragMarker.current = el
      dragMarkerImg.current = img
      dragMarkerName.current = name
    }
    const el = dragMarker.current
    const img = dragMarkerImg.current
    const name = dragMarkerName.current
    if (!el || !img || !name) return
    const url = here ? deviceSprites.current.here : deviceSprites.current.device
    if (url && img.getAttribute('src') !== url) img.setAttribute('src', url)
    const size = here ? 32 : 28
    img.style.width = `${size}px`
    img.style.height = `${size}px`
    img.style.marginLeft = `${-size / 2}px`
    img.style.marginTop = `${-size / 2}px`
    name.textContent = withLabel ? (slot?.name ?? '') : ''
    el.style.display = 'block'
    el.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`
  }

  const hideDragMarker = () => {
    if (dragMarker.current) dragMarker.current.style.display = 'none'
  }

  /** 单台拖动开始：把这一台从地图数据源里摘掉，交给 DOM 标记跟随 */
  const hideSlotForDrag = (map: MapLibreMap, s: EditorMapProps, id: string) => {
    if (hiddenDragId.current === id) return
    hiddenDragId.current = id
    const source = map.getSource('slots') as GeoJSONSource | undefined
    if (!source) return
    const features = s.slots
      .map((slot) => slotFeature(s, slot, slot.position?.pixel))
      .filter((f) => f !== null && f.properties.id !== id)
    source.setData({ type: 'FeatureCollection', features } as GeoData)
    ;(map.getSource('slots-drag') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: [],
    } as GeoData)
    draggedIds.current.delete(map)
  }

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
      rememberDeviceSprites(sprites)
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
      const nw = toPixel(b.getWest(), b.getNorth())
      const se = toPixel(b.getEast(), b.getSouth())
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
    if (props.apiRef)
      props.apiRef.current = {
        center: () => {
          const c = map.getCenter()
          const p = toPixel(c.lng, c.lat)
          return { x: Math.round(p.x), y: Math.round(p.y) }
        },
        imagePerScreen: () => imagePerScreenAt(frame, map.getZoom()),
        project: (x, y) => map.project(toLngLat({ x, y })),
        camera: () => ({ lng: map.getCenter().lng, lat: map.getCenter().lat, zoom: map.getZoom() }),
      }

    map.on('load', async () => {
      const sprites = await buildSprites(colors, undefined, latest.current.iconOverrides)
      rememberDeviceSprites(sprites)
      for (const sprite of sprites)
        if (!map.hasImage(sprite.id))
          map.addImage(sprite.id, sprite.data, { pixelRatio: sprite.pixelRatio })
      map.addSource('routes', { type: 'geojson', data: empty })
      map.addSource('nodes', { type: 'geojson', data: empty })
      map.addSource('plan', { type: 'geojson', data: empty })
      map.addSource('draw', { type: 'geojson', data: empty })
      map.addSource('mark', { type: 'geojson', data: empty })
      map.addSource('pois', { type: 'geojson', data: empty })
      map.addSource('slots', { type: 'geojson', data: empty })
      map.addSource('slots-drag', { type: 'geojson', data: empty })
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
      // 任何缩放都画分类图标（与概览同一套），不再退成纯墨点；看全图（中档以下）点位最挤，
      // 图标缩到概览的尺寸（28→约 19px），放大到中档恢复原大。开「碰撞避让」时压住的自动让位
      const iconExpr = (selected: boolean) =>
        [
          'concat',
          'marker-',
          ['get', 'icon'],
          selected ? '-sel' : '',
        ] as unknown as ExpressionSpecification
      const iconSize = ['step', ['zoom'], 0.68, tiers.mid, 1] as unknown as ExpressionSpecification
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
            'icon-size': selected ? 1 : iconSize,
            'icon-padding': 1,
            'icon-allow-overlap': selected,
            'icon-ignore-placement': selected,
            'symbol-sort-key': ['get', 'rank'],
            'symbol-z-order': 'source',
            // 名称标签：远档只有小图标不出字；文字参与碰撞（互相压住的标签自动隐藏，图标保留）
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
            // 移动设备模式里点位退到背景（只当参照物，不再抢按下）
            'icon-opacity': ['case', ['get', 'dim'], 0.35, ['case', ['get', 'hidden'], 0.4, 1]],
            'text-opacity': ['case', ['get', 'dim'], 0.45, ['case', ['get', 'hidden'], 0.5, 1]],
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
      const slotLayer = (id: string, source: string): SymbolLayerSpecification => ({
        id,
        type: 'symbol' as const,
        source,
        layout: {
          'icon-image': ['case', ['get', 'here'], 'device-here', 'device'],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          // 移动设备模式才显示名字（其余时候底图保持干净）
          'text-field': ['case', ['get', 'label'], ['get', 'name'], ''],
          'text-font': [LABEL_FONT],
          'text-size': 12,
          'text-offset': [0, 1.5],
          'text-anchor': 'top',
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': colors.poi, 'text-halo-color': colors.ring, 'text-halo-width': 1.6 },
      })
      map.addLayer(slotLayer('slots', 'slots'))
      // 拖动中的设备位：单独一层压在静态标记之上，只喂被拖的几台
      map.addLayer(slotLayer('slots-drag', 'slots-drag'))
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

    const poiAt = (e: MapLayerMouseEvent | MapMouseEvent | MapTouchEvent) => {
      const layers = POI_LAYERS.filter((l) => map.getLayer(l))
      if (!layers.length) return undefined
      const point = 'point' in e ? e.point : (e as MapTouchEvent).points[0]
      return point ? map.queryRenderedFeatures(point, { layers })[0] : undefined
    }

    /**
     * 设备位命中：先在小方框里取候选（精灵本身 28px），再按「投影到屏幕的中心」算方框距离，
     * 落在 44×44 内才算命中。矩形粗查 + 中心精判，30px 外不会再误抓到设备位。
     */
    const slotAt = (point: { x: number; y: number } | undefined) => {
      if (!point || !map.getLayer('slots')) return null
      const cand = map.queryRenderedFeatures(
        [
          [point.x - 48, point.y - 48],
          [point.x + 48, point.y + 48],
        ],
        { layers: ['slots'] },
      )
      const projected = cand.flatMap((f) => {
        const props = f.properties ?? {}
        const x = Number(props.x ?? Number.NaN)
        const y = Number(props.y ?? Number.NaN)
        if (!Number.isFinite(x) || !Number.isFinite(y)) return []
        const sp = map.project(toLngLat({ x, y }))
        return [{ id: String(props.id), x: sp.x, y: sp.y, name: String(props.name ?? '') }]
      })
      const best = pickSlotAt(projected, point)
      return best ? { id: best.item.id, name: best.item.name, d: best.distance } : null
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
    const imagePerScreen = () => imagePerScreenAt(frame, map.getZoom())

    /**
     * 设备位只吸附路网垂足（B3-2）：不吸点位、不吸节点，和点位叠放时不会被拉过去重合。
     * Alt 临时关掉吸附；半径按屏幕像素算（8px），缩放不影响手感。
     */
    const snapSlot = (p: Pixel, alt: boolean) => {
      if (!latest.current.snap || alt) return { p, snapped: false }
      const k = imagePerScreen()
      const hit = snapToGraph(latest.current.network, p, { node: 0, edge: SNAP_EDGE * k })
      if (hit?.kind !== 'edge') return { p, snapped: false }
      return { p: { x: Math.round(hit.point.x), y: Math.round(hit.point.y) }, snapped: true }
    }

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

    type SlotDrag = {
      ids: string[]
      origin: Map<string, Pixel>
      startPix: Pixel
      start: { x: number; y: number }
      moved: boolean
      last: Map<string, Pixel> | null
    }

    let drag:
      | { kind: 'poi'; ids: string[]; origin: Map<string, Pixel>; start: Pixel; moved: boolean }
      | { kind: 'node'; id: string; moved: boolean }
      | ({ kind: 'slot' } & SlotDrag)
      | { kind: 'box'; x0: number; y0: number; additive: boolean; slotsOnly: boolean }
      | null = null

    /** 地图自身在平移/缩放：这期间不做悬停命中（queryRenderedFeatures），停下再算 */
    let cameraMoving = false
    map.on('movestart', () => {
      cameraMoving = true
      setHover(null)
    })
    map.on('moveend', () => {
      cameraMoving = false
    })

    /** 一次拖动的目标位置：单台吸附路网垂足，多台保持相对位置整体平移 */
    const slotTargets = (d: SlotDrag, here: Pixel, alt: boolean) => {
      const dx = here.x - d.startPix.x
      const dy = here.y - d.startPix.y
      const out = new Map<string, Pixel>()
      if (d.ids.length === 1) {
        const id = d.ids[0] as string
        const o = d.origin.get(id) as Pixel
        const { p } = snapSlot({ x: o.x + dx, y: o.y + dy }, alt)
        out.set(id, { x: Math.round(p.x), y: Math.round(p.y) })
        return out
      }
      for (const [id, o] of d.origin)
        out.set(id, { x: Math.round(o.x + dx), y: Math.round(o.y + dy) })
      return out
    }

    const beginSlotDrag = (hit: { id: string }, startScreen: { x: number; y: number }) => {
      const s = latest.current
      const ids =
        s.mode === 'move' && s.selectedSlotIds?.has(hit.id) ? [...s.selectedSlotIds] : [hit.id]
      const origin = new Map<string, Pixel>()
      for (const slot of s.slots)
        if (ids.includes(slot.id) && slot.position) origin.set(slot.id, { ...slot.position.pixel })
      if (!origin.size) return null
      return {
        ids: [...origin.keys()],
        origin,
        startPix: toPixel(
          ...(map.unproject([startScreen.x, startScreen.y]).toArray() as [number, number]),
        ),
        start: { ...startScreen },
        moved: false,
        last: null,
      }
    }

    map.on('mousedown', (e) => {
      const s = latest.current
      if (s.readOnly || e.originalEvent.button !== 0 || s.mode === 'draw') return
      const slotHit = slotAt(e.point)
      const poiHit = poiAt(e)
      // 移动设备模式：设备位图层置顶，按下永远先拿设备位（与点位叠放也拖得动）
      const takeSlot =
        !!slotHit &&
        (s.mode === 'move' ||
          !poiHit ||
          s.selectedSlotId === slotHit.id ||
          (s.selectedSlotIds?.has(slotHit.id) ?? false))
      if (takeSlot && slotHit) {
        const next = beginSlotDrag(slotHit, { x: e.point.x, y: e.point.y })
        if (next) {
          drag = { kind: 'slot', ...next, moved: false, last: null }
          map.dragPan.disable()
          return
        }
      }
      const node = map.getLayer('nodes')
        ? map.queryRenderedFeatures(e.point, { layers: ['nodes'] })[0]
        : undefined
      if (node && !poiHit && !slotHit) {
        drag = { kind: 'node', id: String(node.properties?.id), moved: false }
        map.dragPan.disable()
        return
      }
      if (poiHit) {
        const id = String(poiHit.properties?.id)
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
        drag = {
          kind: 'box',
          x0: e.point.x,
          y0: e.point.y,
          additive: true,
          slotsOnly: s.mode === 'move',
        }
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
      if (drag?.kind === 'slot') {
        const d = drag
        const dx = e.point.x - d.start.x
        const dy = e.point.y - d.start.y
        if (!d.moved && Math.hypot(dx, dy) < SLOT_MOVE_MIN) return
        if (!d.moved) setHover(null)
        d.moved = true
        const here = toPixel(e.lngLat.lng, e.lngLat.lat)
        const targets = slotTargets(d, here, e.originalEvent.altKey)
        d.last = targets
        if (d.ids.length === 1) {
          // 单台：用 DOM 标记跟随（transform），地图数据源在拖动期间不动，不重绘整张图
          const id = d.ids[0] as string
          const slot = st.slots.find((x) => x.id === id)
          hideSlotForDrag(map, st, id)
          const target = targets.get(id) ?? here
          showDragMarker(
            map.project(toLngLat(target)),
            slot,
            id === st.selectedSlotId || (st.selectedSlotIds?.has(id) ?? false),
            st.mode === 'move',
          )
        } else {
          hideDragMarker()
          renderSlots(map, st, targets)
        }
        map.getCanvas().style.cursor = 'grabbing'
        return
      }
      // 地图自己在平移/缩放：这期间不做悬停命中，停下再把指针状态算回来
      if (cameraMoving && !drag) return
      const slotHover = !drag ? slotAt(e.point) : null
      const hit = !drag ? poiAt(e) : undefined
      map.getCanvas().style.cursor = drag
        ? 'grabbing'
        : slotHover && !st.readOnly
          ? 'grab'
          : hit && !st.readOnly
            ? 'grab'
            : st.mode === 'place'
              ? 'crosshair'
              : ''
      // 气泡只在名字变了或指针走了 8px 才更新，避免每个 mousemove 都重渲染整张地图的数据源
      setHover((prev) => {
        if (!slotHover) return prev === null ? prev : null
        if (
          prev &&
          prev.name === slotHover.name &&
          Math.abs(prev.x - e.point.x) < 8 &&
          Math.abs(prev.y - e.point.y) < 8
        )
          return prev
        return { x: e.point.x, y: e.point.y, name: slotHover.name }
      })
      if (!drag) return
      if (drag.kind === 'box') {
        setBox({ x0: drag.x0, y0: drag.y0, x1: e.point.x, y1: e.point.y })
        return
      }
      const here = toPixel(e.lngLat.lng, e.lngLat.lat)
      const dx = here.x - drag.start.x
      const dy = here.y - drag.start.y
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
      setHover(null)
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
        if (d.slotsOnly) {
          const ids = s.slots
            .filter(
              (slot) =>
                slot.position &&
                slot.position.pixel.x >= x0 &&
                slot.position.pixel.x <= x1 &&
                slot.position.pixel.y >= y0 &&
                slot.position.pixel.y <= y1,
            )
            .map((slot) => slot.id)
          s.onSelectSlots?.(ids, d.additive)
          return
        }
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
          const targets = d.last ?? slotTargets(d, here, e.originalEvent.altKey)
          s.onMoveSlots(
            [...d.origin]
              .filter(([id]) => targets.has(id))
              .map(([id, from]) => ({ id, from, to: targets.get(id) as Pixel })),
          )
          hideDragMarker()
          // 乐观更新会把新位置写进缓存、触发数据 effect 重画；保存失败或批量拖动时兜底清掉拖动源
          window.setTimeout(() => {
            if (!drag) paintSlots(map, latest.current)
          }, 800)
        } else if (s.mode === 'move' && e.originalEvent.shiftKey) {
          s.onSelectSlots?.(d.ids, true)
        } else s.onSelectSlot(d.ids[0] ?? null)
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

    /** 触屏轻点后浏览器还会补一个 click：别让它把刚选中的东西清掉 */
    let lastTouchAt = 0
    map.on('click', (e) => {
      const s = latest.current
      if (Date.now() - lastTouchAt < 500) return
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
      if (poiAt(e) || slotAt(e.point)) return
      if (s.mode === 'move') {
        if (!e.originalEvent.shiftKey) s.onSelectSlots?.([], false)
        return
      }
      if (s.mode === 'select' && !s.readOnly) {
        const edge = edgeAt(e)
        if (edge) {
          s.onSelectEdges([edge], e.originalEvent.shiftKey)
          return
        }
      }
      // 点位页签：点空白就是落点（不用先按「落点」）。选中着东西时先取消选中（防误触），
      // 画路时不落点。落点后名称框聚焦、侧栏打开，5 秒内可撤销。
      if ((s.mode === 'select' || s.mode === 'place') && !s.readOnly && !s.roadsActive) {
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
      setHover(null)
    })

    // ── 触屏：平板长按 300ms 进入拖动；手机 readOnly，不接 ──
    type PoiTouchDrag = {
      kind: 'poi-drag'
      ids: string[]
      origin: Map<string, Pixel>
      startPix: Pixel
      start: { x: number; y: number }
      moved: boolean
    }
    let touch:
      | {
          kind: 'pending'
          id: string
          origin: Map<string, Pixel>
          startPix: Pixel
          start: { x: number; y: number }
          timer: ReturnType<typeof setTimeout>
        }
      | {
          kind: 'pending-poi'
          id: string
          origin: Pixel
          start: { x: number; y: number }
          timer: ReturnType<typeof setTimeout>
        }
      | ({ kind: 'drag' } & SlotDrag)
      | PoiTouchDrag
      | null = null

    const endTouch = () => {
      if (touch?.kind === 'pending' || touch?.kind === 'pending-poi') clearTimeout(touch.timer)
      touch = null
      map.dragPan.enable()
      setHover(null)
    }

    map.on('touchstart', (e) => {
      const s = latest.current
      if (s.readOnly || !s.touchEdit || s.mode === 'draw') return
      if (e.points.length !== 1) {
        endTouch()
        return
      }
      const point = e.points[0] as { x: number; y: number }
      const hit = slotAt(point)
      if (!hit) {
        // 触屏：长按点位 300ms 后拖动（轻点仍是选中 / 点空白落点）
        const poi = poiAt(e)
        if (poi && !s.roadsActive) {
          const id = String(poi.properties?.id)
          const row = s.pois.find((x) => x.id === id)
          if (!row) {
            endTouch()
            return
          }
          const start = { x: point.x, y: point.y }
          const origin = { ...row.pixel }
          const timer = setTimeout(() => {
            if (touch?.kind !== 'pending-poi') return
            touch = {
              kind: 'poi-drag',
              ids: [id],
              origin: new Map([[id, origin]]),
              startPix: toPixel(e.lngLats[0]?.lng ?? 0, e.lngLats[0]?.lat ?? 0),
              start,
              moved: false,
            }
            map.dragPan.disable()
            navigator.vibrate?.(10)
            setHover({ x: start.x, y: start.y, name: row.name.zh })
          }, SLOT_LONG_PRESS)
          touch = { kind: 'pending-poi', id, origin, start, timer }
          return
        }
        endTouch()
        return
      }
      const next = beginSlotDrag(hit, point)
      if (!next) return
      const start = { x: point.x, y: point.y }
      const timer = setTimeout(() => {
        if (touch?.kind !== 'pending') return
        touch = { kind: 'drag', ...next, moved: false, last: null }
        // 长按成立：立刻停掉地图平移，同一个手势里不会出现「设备位和地图一起跑」
        map.dragPan.disable()
        navigator.vibrate?.(10)
        setHover({ x: start.x, y: start.y, name: hit.name })
      }, SLOT_LONG_PRESS)
      touch = {
        kind: 'pending',
        id: hit.id,
        origin: next.origin,
        startPix: next.startPix,
        start,
        timer,
      }
    })

    map.on('touchmove', (e) => {
      const d = touch
      if (!d) return
      const point = e.points[0] as { x: number; y: number } | undefined
      if (!point) return
      if (d.kind === 'pending-poi') {
        if (Math.hypot(point.x - d.start.x, point.y - d.start.y) > SLOT_LONG_PRESS_CANCEL) {
          clearTimeout(d.timer)
          touch = null
          setHover(null)
        }
        return
      }
      if (d.kind === 'poi-drag') {
        const lngLat = e.lngLats[0]
        if (!lngLat) return
        d.moved = true
        const here = toPixel(lngLat.lng, lngLat.lat)
        const from = d.origin.get(d.ids[0] as string) as Pixel
        const dx = here.x - d.startPix.x
        const dy = here.y - d.startPix.y
        const next = { x: Math.round(from.x + dx), y: Math.round(from.y + dy) }
        const s = latest.current
        const ghost = s.pois.map((p) => (p.id === d.ids[0] ? { ...p, pixel: next } : p))
        renderPois(map, { ...s, pois: ghost })
        d.origin.set(d.ids[0] as string, from)
        ;(d as PoiTouchDrag & { next?: Pixel }).next = next
        return
      }
      if (d.kind === 'pending') {
        // 还没到 300ms 就移动了：这是要平移地图，取消长按
        if (Math.hypot(point.x - d.start.x, point.y - d.start.y) > SLOT_LONG_PRESS_CANCEL) {
          clearTimeout(d.timer)
          touch = null
          setHover(null)
        }
        return
      }
      const lngLat = e.lngLats[0]
      if (!lngLat) return
      const here = toPixel(lngLat.lng, lngLat.lat)
      const targets = slotTargets(d, here, false)
      d.moved = true
      d.last = targets
      const s = latest.current
      if (d.ids.length === 1) {
        const id = d.ids[0] as string
        const slot = s.slots.find((x) => x.id === id)
        hideSlotForDrag(map, s, id)
        const target = targets.get(id) ?? here
        showDragMarker(
          map.project(toLngLat(target)),
          slot,
          id === s.selectedSlotId || (s.selectedSlotIds?.has(id) ?? false),
          s.mode === 'move',
        )
      } else {
        hideDragMarker()
        renderSlots(map, s, targets)
      }
    })

    map.on('touchend', (e) => {
      const d = touch
      // 只在这次触摸自己处理了（点中点位 / 设备位、长按拖动）时吞掉随后补的 click；
      // 轻点空白要留给 click 去落点（t3g：触屏点一下就放点位）
      lastTouchAt = d ? Date.now() : 0
      endTouch()
      if (d?.kind === 'poi-drag') {
        const next = (d as PoiTouchDrag & { next?: Pixel }).next
        if (d.moved && next) {
          latest.current.onMovePois([
            { id: d.ids[0] as string, from: d.origin.get(d.ids[0] as string) as Pixel, to: next },
          ])
        }
        renderPois(map, latest.current)
        return
      }
      if (d?.kind === 'drag') {
        if (d.moved && d.last) {
          latest.current.onMoveSlots(
            [...d.origin]
              .filter(([id]) => d.last?.has(id))
              .map(([id, from]) => ({ id, from, to: d.last?.get(id) as Pixel })),
          )
          hideDragMarker()
          window.setTimeout(() => {
            if (!drag) paintSlots(map, latest.current)
          }, 800)
        }
        return
      }
      if (d?.kind === 'pending') {
        latest.current.onSelectSlot(d.id)
        return
      }
      if (d?.kind === 'pending-poi') {
        latest.current.onSelect([d.id], false)
        return
      }
      // 轻点：设备位优先，其次点位（手机只读时也能看）
      const point = e.points[0]
      const hit = slotAt(point)
      if (hit) latest.current.onSelectSlot(hit.id)
      else {
        const poi = poiAt(e)
        if (poi) latest.current.onSelect([String(poi.properties?.id)], false)
      }
    })

    map.on('touchcancel', () => {
      endTouch()
      hideDragMarker()
      if (hiddenDragId.current) paintSlots(map, latest.current)
    })

    const ro = new ResizeObserver(() => map.resize())
    ro.observe(container.current)
    return () => {
      ro.disconnect()
      clearTimeout(slowTimer)
      clearTimeout(lostTimer)
      clearTimeout(prefetchTimer)
      if (dragFrame.current) cancelAnimationFrame(dragFrame.current)
      dragFrame.current = 0
      pendingDrag.current = null
      const c = map.getCenter()
      camera.current = { key: basemapKey, center: [c.lng, c.lat], zoom: map.getZoom() }
      if (props.apiRef) props.apiRef.current = null
      hideDragMarker()
      dragMarker.current?.remove()
      dragMarker.current = null
      dragMarkerImg.current = null
      dragMarkerName.current = null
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
    // 移动设备模式：设备位图层置顶，按下先拿到设备位；退出后回到点位选中层之下
    if (props.mode === 'move') {
      map.moveLayer('slots')
      if (map.getLayer('slots-drag')) map.moveLayer('slots-drag')
    } else if (map.getLayer('poi-selected')) {
      map.moveLayer('slots', 'poi-selected')
      if (map.getLayer('slots-drag')) map.moveLayer('slots-drag', 'poi-selected')
    }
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
      {hover && (
        <div
          aria-hidden
          data-testid="slot-hover-tip"
          className="pointer-events-none absolute z-(--zj-z-raised) rounded-control border border-line-hairline bg-surface-raised px-2 py-1 text-caption text-text-secondary"
          style={{ left: hover.x + 16, top: hover.y + 16 }}
        >
          {hover.name ? `${hover.name} · 拖动可移动` : '拖动可移动'}
        </div>
      )}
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
            dim: s.mode === 'move',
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

  function renderSlots(map: MapLibreMap, s: EditorMapProps, moving?: Map<string, Pixel>) {
    // 拖动中：指针事件可能一帧来好几次，合并到下一帧画一次
    if (moving?.size) {
      pendingDrag.current = { map, props: s, moving }
      if (!dragFrame.current)
        dragFrame.current = requestAnimationFrame(() => {
          dragFrame.current = 0
          const pending = pendingDrag.current
          if (pending) paintSlots(pending.map, pending.props, pending.moving)
        })
      return
    }
    if (dragFrame.current) cancelAnimationFrame(dragFrame.current)
    dragFrame.current = 0
    pendingDrag.current = null
    paintSlots(map, s)
  }

  /**
   * 设备位图层：静止的标记与拖动中的标记分两个数据源。
   * 单台拖动由 DOM 标记跟随指针（showDragMarker，地图不重绘）；
   * 批量拖动只把小源（被拖的那几台）每帧 setData，主源在拖动开始时摘掉它们一次，
   * 其余 199 台的符号不再每帧重新排版——200 台在场也不掉帧。
   */
  function paintSlots(map: MapLibreMap, s: EditorMapProps, moving?: Map<string, Pixel>) {
    const source = map.getSource('slots') as GeoJSONSource | undefined
    if (!source) return
    const dragSource = map.getSource('slots-drag') as GeoJSONSource | undefined
    if (!moving?.size) {
      const features = s.slots
        .map((slot) => slotFeature(s, slot, slot.position?.pixel))
        .filter((f) => f !== null)
      source.setData({ type: 'FeatureCollection', features } as GeoData)
      dragSource?.setData({ type: 'FeatureCollection', features: [] } as GeoData)
      draggedIds.current.delete(map)
      dragLookup.current = null
      dragLookupFor.current = null
      hiddenDragId.current = null
      hideDragMarker()
      return
    }
    const moved = new Set(moving.keys())
    const key = [...moved].sort().join(',')
    let lookup = dragLookup.current
    if (draggedIds.current.get(map) !== key || dragLookupFor.current !== s.slots) {
      // 拖动开始（或换了一批 / 设备位列表变了）：主源只更新一次，把被拖的几台摘出去
      lookup = new Map(s.slots.map((slot) => [slot.id, slot]))
      dragLookup.current = lookup
      dragLookupFor.current = s.slots
      const features = s.slots
        .map((slot) => slotFeature(s, slot, slot.position?.pixel))
        .filter((f) => f !== null)
      source.setData({
        type: 'FeatureCollection',
        features: features.filter((f) => !moved.has(f.properties.id)),
      } as GeoData)
      draggedIds.current.set(map, key)
    }
    // 每帧只构造被拖的这几台，不动其余 199 台（200 台在场也不掉帧）
    const dragFeatures = [...moving].flatMap(([id, pixel]) => {
      const slot = lookup?.get(id)
      const feature = slot ? slotFeature(s, slot, pixel) : null
      return feature ? [feature] : []
    })
    dragSource?.setData({ type: 'FeatureCollection', features: dragFeatures } as GeoData)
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
