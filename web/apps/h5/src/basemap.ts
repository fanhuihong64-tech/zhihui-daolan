/**
 * 底图（按需加载，不在首屏）：MapLibre GL JS + PMTiles 协议读带走的底图文件（HTTP Range，按瓦片取），
 * 叠加同一条路线（石青 + 白描边）与各站、出发点。底图像素按 M2 的伪经纬度放进墨卡托网格（与终端、后台同一公式）。
 */
import 'maplibre-gl/dist/maplibre-gl.css'
import type { TakeawayView } from '@zhijing/contract'
import { addProtocol, Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl'
// MapLibre 的 worker 默认按自己模块的相对路径找，打包后不存在；交给 Vite 单独打成 worker 文件（与后台同一做法）
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { Protocol } from 'pmtiles'
import { startPoint } from './map-svg.ts'

setWorkerUrl(maplibreWorkerUrl)

let registered = false

function pixelToPseudo(view: TakeawayView, x: number, y: number): [number, number] {
  const b = view.basemap
  const world = 512 * 2 ** (b.zoomOffset + b.maxLevel)
  const wx = world / 2 + x
  const wy = world / 2 + y
  const lng = (wx / world) * 360 - 180
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * wy) / world))) * 180) / Math.PI
  return [lng, lat]
}

export function showBasemap(
  container: HTMLElement,
  view: TakeawayView,
  fileUrl: (name: string) => string,
) {
  if (!registered) {
    addProtocol('pmtiles', new Protocol().tile)
    registered = true
  }
  const b = view.basemap
  const css = getComputedStyle(document.documentElement)
  const color = (name: string) => css.getPropertyValue(name).trim()
  const legs = (view.route?.legs ?? []).map((l) => {
    const coords: Array<[number, number]> = []
    for (let i = 0; i + 1 < l.points.length; i += 2)
      coords.push(pixelToPseudo(view, l.points[i] as number, l.points[i + 1] as number))
    return {
      type: 'Feature' as const,
      properties: {},
      geometry: { type: 'LineString' as const, coordinates: coords },
    }
  })
  const here = startPoint(view)
  const points = [
    ...view.stops.map((s) => ({
      type: 'Feature' as const,
      properties: { kind: 'stop' },
      geometry: { type: 'Point' as const, coordinates: pixelToPseudo(view, s.x, s.y) },
    })),
    ...(here
      ? [
          {
            type: 'Feature' as const,
            properties: { kind: 'here' },
            geometry: {
              type: 'Point' as const,
              coordinates: pixelToPseudo(view, here.x, here.y),
            },
          },
        ]
      : []),
  ]
  const [west, north] = pixelToPseudo(view, 0, 0)
  const [east, south] = pixelToPseudo(view, b.width, b.height)
  const all = [
    ...legs.flatMap((l) => l.geometry.coordinates),
    ...points.map((p) => p.geometry.coordinates),
  ]
  const map = new MapLibreMap({
    container,
    attributionControl: false,
    dragRotate: false,
    pitchWithRotate: false,
    maxBounds: [
      [west, south],
      [east, north],
    ],
    minZoom: b.minZoom,
    maxZoom: b.maxZoom,
    style: {
      version: 8,
      sources: {
        basemap: { type: 'raster', url: `pmtiles://${fileUrl(b.file)}`, tileSize: b.tileSize },
        route: { type: 'geojson', data: { type: 'FeatureCollection', features: legs } },
        points: { type: 'geojson', data: { type: 'FeatureCollection', features: points } },
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': color('--zj-surface-page') } },
        { id: 'basemap', type: 'raster', source: 'basemap', paint: { 'raster-fade-duration': 0 } },
        {
          id: 'route-casing',
          type: 'line',
          source: 'route',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': color('--zj-map-poi-ring'), 'line-width': 9 },
        },
        {
          id: 'route-line',
          type: 'line',
          source: 'route',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': color('--zj-map-route'), 'line-width': 5 },
        },
        {
          id: 'points',
          type: 'circle',
          source: 'points',
          paint: {
            'circle-radius': ['match', ['get', 'kind'], 'here', 8, 9],
            'circle-color': [
              'match',
              ['get', 'kind'],
              'here',
              color('--zj-map-you-are-here'),
              color('--zj-map-selected'),
            ],
            'circle-stroke-color': color('--zj-map-poi-ring'),
            'circle-stroke-width': 3,
          },
        },
      ],
    },
    bounds: all.length
      ? (all.reduce(
          (acc, [x, y]) => [
            [Math.min(acc[0][0], x), Math.min(acc[0][1], y)],
            [Math.max(acc[1][0], x), Math.max(acc[1][1], y)],
          ],
          [
            [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
            [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY],
          ] as [[number, number], [number, number]],
        ) as [[number, number], [number, number]])
      : [
          [west, south],
          [east, north],
        ],
    fitBoundsOptions: { padding: 40 },
  })
  map.touchZoomRotate.disableRotation()
  return map
}
