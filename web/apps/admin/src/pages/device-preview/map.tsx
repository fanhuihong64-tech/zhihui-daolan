/**
 * 预览里的终端地图：MapLibre GL JS + PMTiles（读内容包里的同一个底图文件，按 Range 取瓦片），
 * 相机规则照抄安卓 guide/GuideState.kt 的 MapCamera：
 * - 缩放 = 每底图像素多少设计单位（dp）；下限整张底图刚好铺满，上限原图 ×2；
 * - 首页视野以「您在这里」为中心（竖屏偏上 1/6），缩放到能看见最近 3–5 个点位；
 * - 选中点位落在中上部；导航时缩放到看全程。
 * 地图不旋转（bearing 恒为 0，手绘底图不自动转正），左上「北」只作对照。
 * 标记是 DOM（与终端同样的黛蓝底板 + 白描边，选中石青），点击命中写进调试面板。
 */
import 'maplibre-gl/dist/maplibre-gl.css'
import type { PackagePoi } from '@zhijing/contract'
import {
  defaultViewport,
  NO_INSETS,
  pixelToPseudo,
  pseudoToPixel,
  RECENTER_ANIMATION_MS,
  scaleRange,
  type ViewPoint,
} from '@zhijing/core'
import {
  addProtocol,
  type GeoJSONSource,
  type LngLatBoundsLike,
  Map as MapLibreMap,
  Marker,
  setWorkerUrl,
} from 'maplibre-gl'
// MapLibre 的 worker 交给 Vite 单独打包（与空间编辑器同一做法）
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { Protocol } from 'pmtiles'
import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import { POI_ICON_SVG, tintSvg } from '../space-editor/markers.ts'
import type { GuideModel } from './model.ts'

setWorkerUrl(maplibreWorkerUrl)

let protocolReady = false

export interface GuideMapHandle {
  home(): void
  /** 无操作自动回中（600 ms 缓动） */
  recenter(): void
  zoomBy(factor: number): void
  /** 屏幕坐标（clientX/Y）→ 底图像素；不在地图上返回 null */
  toBasemap(clientX: number, clientY: number): { x: number; y: number } | null
}

export interface GuideMapProps {
  model: GuideModel
  /** 每设计单位多少 CSS 像素（预览缩放） */
  u: number
  portrait: boolean
  lang: string
  hereLabel: string
  category: string | null
  selectedId: string | null
  /** 导航中的路线（底图像素折线） */
  lines: [number, number][][]
  /** 导航目的地（按访问顺序） */
  stops: PackagePoi[]
  homeRevision: number
  navRevision: number
  navigating: boolean
  /** 屏保：不画点位、慢慢漂移 */
  attract?: { driftMs: number } | null
  onSelect?: (id: string) => void
  onState?: (s: { canZoomIn: boolean; canZoomOut: boolean; farFromHere: boolean }) => void
  ref?: React.Ref<GuideMapHandle>
}

const ROUTE_COLOR_VAR = '--term-route'

export function GuideMap(props: GuideMapProps) {
  const { model, u } = props
  const box = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const markers = useRef(new Map<string, { marker: Marker; el: HTMLElement }>())
  const hereMarker = useRef<Marker | null>(null)
  const [ready, setReady] = useState(false)
  const frame = model.basemap
  const Z = frame.zoomOffset + frame.maxLevel
  const toLngLat = (x: number, y: number): [number, number] => {
    const p = pixelToPseudo(frame, x, y)
    return [p.lng, p.lat]
  }

  /** 视口（设计单位）与缩放上下限 */
  const view = () => {
    const el = box.current
    const vw = (el?.clientWidth ?? 0) / u
    const vh = (el?.clientHeight ?? 0) / u
    // 缩放范围与安卓同一规则（@zhijing/core scaleRange）：铺满屏幕 … 原图 ×2
    const r = vw > 0 ? scaleRange(frame.width, frame.height, vw, vh) : { min: 1, max: 2 }
    return { vw, vh, min: r.min, max: r.max }
  }
  const zoomFor = (scale: number) => Z + Math.log2(scale * u)
  const scaleFor = (zoom: number) => 2 ** (zoom - Z) / u

  const moveTo = (x: number, y: number, scale: number, animate = false, duration = 300) => {
    const map = mapRef.current
    if (!map) return
    const v = view()
    const s = Math.min(v.max, Math.max(v.min, scale))
    const opts = { center: toLngLat(x, y), zoom: zoomFor(s), bearing: 0 }
    if (animate) map.easeTo({ ...opts, duration })
    else map.jumpTo(opts)
  }

  /**
   * 默认视角与安卓终端同一算法（@zhijing/core defaultViewport，终端体验设计 §5.3）：
   * fit 为空时以「您在这里」为中心按比例尺 / 最近 4 个点位定缩放，并夹取到不露边、离屏幕边留安全边距；
   * fit 不为空时把这些点连同「您在这里」整段放进视野。预览的 maxBounds 不允许露边，所以设备在底图角上时
   * 终端会露出的那一小条边缘色，预览里会被 MapLibre GL 收回（「您在这里」仍可见）。
   */
  const defaultView = (fitPts: ViewPoint[] = []) => {
    const v = view()
    if (v.vw <= 0) return null
    const here = model.here
    return defaultViewport({
      basemapWidth: frame.width,
      basemapHeight: frame.height,
      viewWidth: v.vw,
      viewHeight: v.vh,
      here,
      nearby: here
        ? model
            .nearby()
            .slice(0, 4)
            .map((n) => ({ x: n.poi.x, y: n.poi.y }))
        : [],
      metersPerPixel: model.space.georef?.metersPerPixel ?? null,
      viewShortSideMm: null,
      fit: fitPts,
      anchorX: 0.5,
      anchorY: 0.5,
      insets: NO_INSETS,
    })
  }

  const home = () => {
    const r = defaultView()
    if (r) moveTo(r.cx, r.cy, r.scale)
  }

  /** 无操作自动回中：与终端一样 600 ms 缓动回默认视角（拖动 / 缩放会打断 easeTo） */
  const recenter = () => {
    const r = defaultView()
    if (r) moveTo(r.cx, r.cy, r.scale, true, RECENTER_ANIMATION_MS)
  }

  const fit = (xs: number[], ys: number[]) => {
    if (!xs.length) return
    const r = defaultView(xs.map((x, i) => ({ x, y: ys[i] as number })))
    if (r) moveTo(r.cx, r.cy, r.scale)
  }

  const report = () => {
    const map = mapRef.current
    if (!map || !props.onState) return
    const v = view()
    const s = scaleFor(map.getZoom())
    let far = false
    if (model.here) {
      const p = map.project(toLngLat(model.here.x, model.here.y))
      const el = box.current
      far = el
        ? Math.hypot(p.x - el.clientWidth / 2, p.y - el.clientHeight / 2) > el.clientWidth / 3
        : false
    }
    props.onState({ canZoomIn: s < v.max - 1e-6, canZoomOut: s > v.min + 1e-6, farFromHere: far })
  }

  useImperativeHandle(props.ref, () => ({
    home,
    recenter,
    zoomBy(factor) {
      const map = mapRef.current
      if (!map) return
      const c = map.getCenter()
      const p = pseudoToPixel(frame, c.lng, c.lat)
      moveTo(p.x, p.y, scaleFor(map.getZoom()) * factor, true)
    },
    toBasemap(clientX, clientY) {
      const map = mapRef.current
      const el = box.current
      if (!map || !el) return null
      const r = el.getBoundingClientRect()
      const ll = map.unproject([clientX - r.left, clientY - r.top])
      const p = pseudoToPixel(frame, ll.lng, ll.lat)
      return { x: Math.round(p.x), y: Math.round(p.y) }
    },
  }))

  // 建图：底图文件变了才重建（换内容但底图没变时保留相机，同安卓热更新）
  const basemapUrl = model.fileUrl(frame.file)
  useEffect(() => {
    const el = box.current
    if (!el || !basemapUrl) return
    if (!protocolReady) {
      addProtocol('pmtiles', new Protocol().tile)
      protocolReady = true
    }
    const tl = toLngLat(0, 0)
    const br = toLngLat(frame.width, frame.height)
    const bounds: LngLatBoundsLike = [
      [tl[0], br[1]],
      [br[0], tl[1]],
    ]
    const css = getComputedStyle(el)
    const route = css.getPropertyValue(ROUTE_COLOR_VAR).trim()
    const casing = css.getPropertyValue('--term-plate-stroke').trim()
    const page = css.getPropertyValue('--term-map-bg').trim()
    const absolute = new URL(basemapUrl, window.location.origin).toString()
    const map = new MapLibreMap({
      container: el,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxBounds: bounds,
      renderWorldCopies: false,
      center: toLngLat(frame.width / 2, frame.height / 2),
      zoom: Z,
      style: {
        version: 8,
        sources: {
          basemap: { type: 'raster', url: `pmtiles://${absolute}`, tileSize: frame.tileSize },
          route: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': page } },
          {
            id: 'basemap',
            type: 'raster',
            source: 'basemap',
            paint: { 'raster-fade-duration': 0 },
          },
          {
            id: 'route-casing',
            type: 'line',
            source: 'route',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': casing, 'line-width': 18 * u },
          },
          {
            id: 'route-line',
            type: 'line',
            source: 'route',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': route, 'line-width': 10 * u },
          },
        ],
      },
    })
    map.touchZoomRotate.disableRotation()
    map.keyboard.disable()
    mapRef.current = map
    map.on('load', () => setReady(true))
    map.on('moveend', report)
    // 测试钩子：e2e 等底图就绪
    ;(window as unknown as { __zjPreviewMap?: unknown }).__zjPreviewMap = {
      loaded: () => map.loaded() && map.areTilesLoaded(),
      zoom: () => map.getZoom(),
    }
    return () => {
      for (const m of markers.current.values()) m.marker.remove()
      markers.current.clear()
      hereMarker.current?.remove()
      hereMarker.current = null
      map.remove()
      mapRef.current = null
      setReady(false)
    }
    // biome-ignore lint/correctness/useExhaustiveDependencies: 只随底图文件重建
  }, [basemapUrl])

  // 预览缩放或面板尺寸变了：MapLibre 重新量容器，最小缩放跟着变
  useEffect(() => {
    const el = box.current
    const map = mapRef.current
    if (!el || !map) return
    const ro = new ResizeObserver(() => {
      map.resize()
      const v = view()
      map.setMinZoom(zoomFor(v.min) - 1e-6)
      map.setMaxZoom(zoomFor(v.max))
      if (map.getLayer('route-line')) {
        map.setPaintProperty('route-line', 'line-width', 10 * u)
        map.setPaintProperty('route-casing', 'line-width', 18 * u)
      }
      report()
    })
    ro.observe(el)
    return () => ro.disconnect()
    // biome-ignore lint/correctness/useExhaustiveDependencies: 尺寸观察只依赖缩放与地图实例
  }, [ready, u])

  // 点位标记（屏保不画）
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const want = props.attract ? [] : model.pois
    const keep = new Set(want.map((p) => p.id))
    for (const [id, m] of markers.current)
      if (!keep.has(id)) {
        m.marker.remove()
        markers.current.delete(id)
      }
    const dest = new Set(props.stops.map((p) => p.id))
    for (const poi of want) {
      let m = markers.current.get(poi.id)
      if (!m) {
        const el = document.createElement('button')
        el.type = 'button'
        el.className = 'zj-dp-marker'
        el.dataset.hit = `点位 ${poi.id}`
        el.dataset.testid = 'term-marker'
        el.addEventListener('click', (e) => {
          e.stopPropagation()
          props.onSelect?.(poi.id)
        })
        const marker = new Marker({ element: el, anchor: 'center' })
          .setLngLat(toLngLat(poi.x, poi.y))
          .addTo(map)
        m = { marker, el }
        markers.current.set(poi.id, m)
      }
      const el = m.el
      const title = model.title(poi, props.lang).text
      el.setAttribute('aria-label', title)
      el.dataset.hit = `点位「${title}」`
      const hidden = props.navigating ? !dest.has(poi.id) : !model.inCategory(poi, props.category)
      el.hidden = hidden
      const selected = props.navigating
        ? props.stops.at(-1)?.id === poi.id
        : props.selectedId === poi.id
      el.dataset.selected = String(selected)
      const custom = model.customIcons
        .get(poi.iconKey)
        ?.replace(/["'<>&()\\\s]/g, encodeURIComponent)
      // 项目自定义图标按轮廓着色（CSS 遮罩）；地址是 api 签的预览文件链接，转义引号后放进样式
      const icon = custom
        ? `<span class="zj-dp-icon-mask" data-custom-icon="${poi.iconKey}" style="mask-image:url(&quot;${custom}&quot;);-webkit-mask-image:url(&quot;${custom}&quot;)"></span>`
        : tintSvg(POI_ICON_SVG[poi.iconKey as keyof typeof POI_ICON_SVG] ?? '', 'currentColor')
      // 中档已在底图上印了名字的点位不再贴名称牌（同终端），选中时总是显示
      const label = selected || !poi.labelPrinted ? title : ''
      el.innerHTML = `<span class="zj-dp-marker-plate">${icon}</span>${
        label ? `<span class="zj-dp-marker-label"></span>` : ''
      }`
      const lab = el.querySelector('.zj-dp-marker-label')
      if (lab) lab.textContent = label
      m.marker.getElement().style.zIndex = selected ? '3' : '1'
    }
    // 「您在这里」
    if (model.here && !hereMarker.current) {
      const el = document.createElement('div')
      el.className = 'zj-dp-here'
      el.dataset.testid = 'term-here'
      el.dataset.hit = '「您在这里」'
      el.innerHTML = '<i></i><span></span>'
      hereMarker.current = new Marker({ element: el, anchor: 'center' })
        .setLngLat(toLngLat(model.here.x, model.here.y))
        .addTo(map)
    }
    if (hereMarker.current) {
      const span = hereMarker.current.getElement().querySelector('span')
      if (span) span.textContent = props.hereLabel
      if (model.here) hereMarker.current.setLngLat(toLngLat(model.here.x, model.here.y))
    }
    // biome-ignore lint/correctness/useExhaustiveDependencies: 标记随内容、语言、筛选、选中更新
  }, [
    ready,
    model,
    props.lang,
    props.category,
    props.selectedId,
    props.navigating,
    props.stops,
    props.attract,
    props.hereLabel,
  ])

  // 路线
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const src = map.getSource('route') as GeoJSONSource | undefined
    src?.setData({
      type: 'FeatureCollection',
      features: props.lines.map((line) => ({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: line.map(([x, y]) => toLngLat(x, y)) },
      })),
    })
    // biome-ignore lint/correctness/useExhaustiveDependencies: 只随路线变
  }, [ready, props.lines])

  // 相机：首页 / 回首页
  // biome-ignore lint/correctness/useExhaustiveDependencies: 回首页序号变化时飞回
  useEffect(() => {
    if (!ready || props.navigating) return
    if (props.selectedId === null) home()
  }, [ready, props.homeRevision, props.portrait])

  // 选中点位：落在可视区中上部
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只随选中变
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || props.navigating || !props.selectedId) return
    const poi = model.pois.find((p) => p.id === props.selectedId)
    if (!poi) return
    const v = view()
    const s = scaleFor(map.getZoom())
    moveTo(poi.x, poi.y + v.vh / 8 / s, s, true)
  }, [ready, props.selectedId])

  // 导航：看全程
  // biome-ignore lint/correctness/useExhaustiveDependencies: 导航序号或路线变化时
  useEffect(() => {
    if (!ready || !props.navigating) return
    const pts = [
      ...props.lines.flat(),
      ...props.stops.map((p) => [p.x, p.y] as [number, number]),
      ...(model.here ? [[model.here.x, model.here.y] as [number, number]] : []),
    ]
    fit(
      pts.map((p) => p[0]),
      pts.map((p) => p[1]),
    )
  }, [ready, props.navRevision, props.lines, props.navigating])

  // 屏保漂移：以「您在这里」为中心缓慢平移（减弱动效时静止）
  // biome-ignore lint/correctness/useExhaustiveDependencies: 屏保开关
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || !props.attract) return
    home()
    const reduce = document.documentElement.dataset.motion === 'reduce'
    if (reduce) return
    const center = model.here ?? { x: frame.width / 2, y: frame.height / 2 }
    const r = Math.min(frame.width, frame.height) / 12
    let t = 0
    const step = props.attract.driftMs
    const timer = setInterval(() => {
      t += 1
      const a = (t * Math.PI) / 4
      const z = map.getZoom()
      map.easeTo({
        center: toLngLat(center.x + Math.cos(a) * r, center.y + Math.sin(a) * r),
        zoom: z,
        duration: step / 2,
      })
    }, step / 2)
    return () => clearInterval(timer)
  }, [ready, props.attract])

  return <div ref={box} className="zj-dp-map" data-testid="term-map" />
}
