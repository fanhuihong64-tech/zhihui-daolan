package com.zhijing.terminal.guide.map

import android.os.Bundle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.zhijing.core.content.BasemapProjection
import com.zhijing.core.content.GuideContent
import com.zhijing.core.map.CameraView
import com.zhijing.core.map.MapViewport
import com.zhijing.core.map.MarkerGeoJson
import com.zhijing.core.map.MarkerGl
import com.zhijing.core.map.MarkerImages
import com.zhijing.core.map.TargetBounds
import com.zhijing.terminal.guide.LocalRouteConnector
import com.zhijing.terminal.guide.LocalRouteLine
import com.zhijing.terminal.guide.RouteConnector
import com.zhijing.terminal.guide.MapCamera
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.geometry.LatLngBounds
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.style.layers.PropertyFactory
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.geojson.Point
import kotlin.math.abs
import kotlin.math.ln

/**
 * 正式渲染器：MapLibre Native 读本地 PMTiles。
 *
 * 本地 URL 方案：栅格源 `"url": "pmtiles://file://<绝对路径>"`（MapLibre Native 11.8 起内置 PMTiles 协议，
 * file:// 走本地文件按偏移读取，不经网络、不复制文件）。底图像素按 M2 的伪经纬度放进墨卡托网格，
 * 相机缩放 z 与「每底图像素多少 dp」互换：dpPerPixel = 2^(z − zoomOffset − maxLevel)。
 * 旋转、倾斜关闭；缩放范围 = 整图铺满 … 原图 ×2。
 *
 * 标记（点位、聚合、「您在这里」）也在 GL 里：GeoJSON 源 + 符号层，图标是按状态
 * 烘好的位图（内容包没有 glyph PBF，text-field 离线画不出中文，见 :core MarkerGeoJson 文件头）。
 * 聚合不在 GL 里做：原生 cluster 会把远景不可见的档位与异类点位一并计数（返工 R6），改由
 * :core 在构建 GeoJSON 时按旧口径预聚合（只 FAR 档、只同类），聚合要素与成员标记都在数据里，
 * 图层只负责按缩放门槛显隐。标记与底图同属一个 GL 场景、共用同一套投影逐帧渲染，拖动 /
 * 双指 / 惯性期间构造上零相对漂移；数据经 LocalMarkerFeed 从 MarkerLayer 喂进来
 * （见 [drawsMarkers]）。点选命中走 queryRenderedFeatures 查符号层，不再经过 Compose 坐标换算。
 */
object MapLibreEngine : MapEngine {
    override val drawsRoute: Boolean get() = true
    override val drawsMarkers: Boolean get() = true

    private const val ROUTE_SOURCE = "zj-route"
    private const val ROUTE_CONNECTOR_SOURCE = "zj-route-connector"
    private const val ROUTE_END_SOURCE = "zj-route-end"

    /** 导航路线 GeoJSON（伪经纬度，与底图同一投影）：每段一条 LineString */
    fun routeGeoJson(content: GuideContent, lines: List<List<Pair<Double, Double>>>): String {
        val b = content.basemap
        val features = lines.filter { it.size >= 2 }.joinToString(",") { line ->
            val coords = line.joinToString(",") { (x, y) ->
                val (lng, lat) = BasemapProjection.pixelToPseudo(b, x, y)
                "[$lng,$lat]"
            }
            "{\"type\":\"Feature\",\"properties\":{},\"geometry\":{\"type\":\"LineString\",\"coordinates\":[$coords]}}"
        }
        return "{\"type\":\"FeatureCollection\",\"features\":[$features]}"
    }

    /**
     * [unitDp]：1 个终端设计单位等于多少 MapLibre dp（终端主题按短边 1080 归一了 Compose 的 density，MapLibre 用系统 dp），
     * 路线宽度按设计单位 12 / 22 换算（终端体验设计 §6.1）。
     * [iconSize]：标记位图的尺寸补偿（位图按 max(Compose 密度, 系统密度) 生成，符号层按此缩放回设计尺寸）。
     */
    /** 终点引线：实线截断点 → 标记锚点的最短折线（虚线，已绕开终点印字区）；没有引线时为空集合 */
    fun connectorGeoJson(content: GuideContent, connector: RouteConnector?): String {
        val line = connector ?: return EMPTY_GEOJSON
        if (line.points.size < 2) return EMPTY_GEOJSON
        val b = content.basemap
        val coords = line.points.joinToString(",") { (x, y) ->
            val (lng, lat) = BasemapProjection.pixelToPseudo(b, x, y)
            "[$lng,$lat]"
        }
        return "{\"type\":\"FeatureCollection\",\"features\":[{\"type\":\"Feature\",\"properties\":{}," +
            "\"geometry\":{\"type\":\"LineString\",\"coordinates\":[$coords]}}]}"
    }

    /** 实线截断点的小圆点（在印字区外）；没有引线时为空集合 */
    fun endGeoJson(content: GuideContent, connector: RouteConnector?): String {
        val dot = connector?.dot ?: return EMPTY_GEOJSON
        val (lng, lat) = BasemapProjection.pixelToPseudo(content.basemap, dot.first, dot.second)
        return "{\"type\":\"FeatureCollection\",\"features\":[{\"type\":\"Feature\",\"properties\":{}," +
            "\"geometry\":{\"type\":\"Point\",\"coordinates\":[$lng,$lat]}}]}"
    }

    private const val EMPTY_GEOJSON = "{\"type\":\"FeatureCollection\",\"features\":[]}"

    fun styleJson(
        content: GuideContent,
        unitDp: Double = 1.0,
        edgeColor: String? = null,
        iconSize: Double = 1.0,
    ): String {
        val url = "pmtiles://file://" + content.basemapFile.absolutePath
        val lineWidth = "%.2f".format(java.util.Locale.ROOT, 12 * unitDp)
        val casingWidth = "%.2f".format(java.util.Locale.ROOT, 16 * unitDp)
        val clusterRadius = "%.2f".format(java.util.Locale.ROOT, 28 * unitDp)
        val iconSizeText = "%.4f".format(java.util.Locale.ROOT, iconSize)
        // 底图外的留白：底图边缘主色；还没取到时用黛蓝页面底 dai.950
        val bg = edgeColor ?: "#F7F4EE"
        // 点位符号层：显示档 0/1/2 × 带牌/不带牌；缩放门槛（哪档起可见、哪档起带牌）由引擎按相机运行时设置，
        // 这里只定结构：不带牌层取 iconN、带牌层取 iconL、选中层取 iconS，三者都是要素属性里的图片名。
        // FAR 档（level 0）的不带牌层是远景下唯一显示单点的层，须再排除预聚合成员（clustered=true）：
        // 它们在远景由聚合泡代表；带牌层从 MID 起显示，成员在那里恢复单点，不排除。
        val poiLayers = (0..2).joinToString(",") { level ->
            listOf(false, true).joinToString(",") { labeled ->
                val clusteredGuard = if (level == 0 && !labeled) """,["!=",["get","clustered"],true]""" else ""
                """
                {"id":"${MarkerGl.poiLayer(level, labeled)}","type":"symbol","source":"${MarkerGl.POI_SOURCE}",
                 "filter":["all",["!",["has","point_count"]],["==",["get","level"],$level],["==",["get","selected"],false]$clusteredGuard],
                 "layout":{"icon-image":["get","${if (labeled) "iconL" else "iconN"}"],"icon-anchor":"bottom",
                           "icon-allow-overlap":false,"icon-ignore-placement":false,"icon-size":$iconSizeText,
                           "symbol-sort-key":["get","sort"]}}
                """.trimIndent()
            }
        }
        return """
            {"version":8,"sources":{"basemap":{"type":"raster","url":"$url","tileSize":${BasemapProjection.TILE_SIZE}},
                                     "$ROUTE_SOURCE":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}},
                                     "$ROUTE_CONNECTOR_SOURCE":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}},
                                     "$ROUTE_END_SOURCE":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}},
                                     "${MarkerGl.POI_SOURCE}":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}},
                                     "${MarkerGl.HERE_SOURCE}":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}},
                                     "${MarkerGl.SELECTED_SOURCE}":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}}},
             "layers":[{"id":"bg","type":"background","paint":{"background-color":"$bg"}},
                       {"id":"basemap","type":"raster","source":"basemap","paint":{"raster-fade-duration":0}},
                       {"id":"route-casing","type":"line","source":"$ROUTE_SOURCE","layout":{"line-cap":"round","line-join":"round"},
                        "paint":{"line-color":"#FFFFFF","line-width":$casingWidth,"line-opacity":0.35}},
                       {"id":"route-line","type":"line","source":"$ROUTE_SOURCE","layout":{"line-cap":"round","line-join":"round"},
                        "paint":{"line-color":"#1F1B16","line-width":$lineWidth,"line-opacity":0.78}},
                       {"id":"route-connector","type":"line","source":"$ROUTE_CONNECTOR_SOURCE","layout":{"line-cap":"round"},
                        "paint":{"line-color":"#1F1B16","line-width":${"%.2f".format(java.util.Locale.ROOT, 6 * unitDp)},"line-opacity":0.78,"line-dasharray":[2,2]}},
                       {"id":"route-end","type":"circle","source":"$ROUTE_END_SOURCE",
                        "paint":{"circle-radius":${"%.2f".format(java.util.Locale.ROOT, 7 * unitDp)},"circle-color":"#C0462C","circle-stroke-color":"#FFFFFF","circle-stroke-width":${"%.2f".format(java.util.Locale.ROOT, 2 * unitDp)}}},
                       {"id":"${MarkerGl.LAYER_CLUSTER_BG}","type":"circle","source":"${MarkerGl.POI_SOURCE}",
                        "filter":["has","point_count"],
                        "paint":{"circle-color":"#1F1B16","circle-radius":$clusterRadius}},
                       $poiLayers,
                       {"id":"${MarkerGl.LAYER_CLUSTER}","type":"symbol","source":"${MarkerGl.POI_SOURCE}",
                        "filter":["has","point_count"],
                        "layout":{"icon-image":["get","iconC"],
                                  "icon-anchor":"bottom","icon-allow-overlap":true,"icon-ignore-placement":true,
                                  "icon-size":$iconSizeText,"symbol-sort-key":0}},
                       {"id":"${MarkerGl.LAYER_SELECTED}","type":"symbol","source":"${MarkerGl.SELECTED_SOURCE}",
                        "filter":["==",["get","selected"],true],
                        "layout":{"icon-image":["get","iconS"],"icon-anchor":"bottom",
                                  "icon-allow-overlap":true,"icon-ignore-placement":true,"icon-size":$iconSizeText,"symbol-sort-key":0}},
                       {"id":"${MarkerGl.LAYER_HERE}","type":"symbol","source":"${MarkerGl.HERE_SOURCE}",
                        "layout":{"icon-image":"${MarkerImages.HERE}","icon-anchor":"center",
                                  "icon-allow-overlap":true,"icon-ignore-placement":true,"icon-size":$iconSizeText}}]}
        """.trimIndent()
    }

    @Composable
    override fun Basemap(content: GuideContent, camera: MapCamera, interactive: Boolean, modifier: Modifier) {
        val context = LocalContext.current
        val density = context.resources.displayMetrics.density.toDouble()
        val unitDp = LocalDensity.current.density / density
        val lines = LocalRouteLine.current
        val connector = LocalRouteConnector.current
        val b = content.basemap
        // GL 标记：数据从 feed 读（MarkerLayer 写）；位图按 Compose 密度与系统密度的较大者生成保清晰，
        // 符号层 icon-size 再补偿回设计尺寸
        val feed = LocalMarkerFeed.current
        val feedState = rememberUpdatedState(feed)
        val markerData = feed.data
        val composeDensity = LocalDensity.current.density
        val fontScale = LocalDensity.current.fontScale
        val pxPerUnit = maxOf(composeDensity, density.toFloat())
        val iconSize = (composeDensity / pxPerUnit).toDouble()
        val registeredImages = remember { mutableMapOf<String, String>() }
        var loadedStyle by remember { mutableStateOf<Style?>(null) }
        val mapView = remember {
            MapLibre.getInstance(context)
            MapView(context).apply { onCreate(Bundle()) }
        }
        var map by remember { mutableStateOf<MapLibreMap?>(null) }
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        DisposableEffect(lifecycle, mapView) {
            val observer = LifecycleEventObserver { _, event ->
                when (event) {
                    Lifecycle.Event.ON_START -> mapView.onStart()
                    Lifecycle.Event.ON_RESUME -> mapView.onResume()
                    Lifecycle.Event.ON_PAUSE -> mapView.onPause()
                    Lifecycle.Event.ON_STOP -> mapView.onStop()
                    else -> Unit
                }
            }
            lifecycle.addObserver(observer)
            onDispose {
                lifecycle.removeObserver(observer)
                mapView.onDestroy()
            }
        }
        LaunchedEffect(mapView, content.basemapFile) {
            mapView.getMapAsync { m ->
                m.uiSettings.apply {
                    isRotateGesturesEnabled = false
                    isTiltGesturesEnabled = false
                    isCompassEnabled = false
                    isLogoEnabled = false
                    isAttributionEnabled = false
                    setAllGesturesEnabled(interactive)
                    isRotateGesturesEnabled = false
                    isTiltGesturesEnabled = false
                }
                setTargetBounds(m, b, wideBounds(camera))
                m.setStyle(Style.Builder().fromJson(styleJson(content, unitDp, camera.edgeColor, iconSize)))
                // 瓦片平滑（第七件·3）：先取低一级瓦片铺满再细化（prefetch delta）、跨缩放级瓦片缓存保持开——
                // 新级瓦片未到时 GL 拉伸旧级顶着（底图层 raster-fade-duration 已是 0），缩放全程不出空白块
                m.setPrefetchZoomDelta(TILE_PREFETCH_DELTA)
                m.setTileCacheEnabled(true)
                // 点选命中：查 GL 符号层（标记已不在 Compose 覆盖层上）
                m.addOnMapClickListener { latLng -> onMapTap(m, b, camera, feedState.value, latLng) }
                var boundsScale = 0.0
                m.addOnCameraMoveListener {
                    val pos = m.cameraPosition
                    val target = pos.target ?: return@addOnCameraMoveListener
                    val (x, y) = BasemapProjection.pseudoToPixel(b, target.longitude, target.latitude)
                    val s = BasemapProjection.scaleForZoom(b, pos.zoom) * density
                    camera.report(x, y, s)
                    // 手指拖动时：相机中心最多拖出不露边范围 15% 视口（缩放变了就按新缩放重算），松手回弹
                    if (!camera.programmatic && camera.viewWidth > 0 && abs(s / boundsScale - 1) > 0.05) {
                        boundsScale = s
                        setTargetBounds(
                            m,
                            b,
                            MapViewport.cameraTargetBounds(b.width.toDouble(), b.height.toDouble(), camera.viewWidth, camera.viewHeight, s),
                        )
                    }
                }
                // 松手后回弹：露出了底图外就用 250 ms 推回刚好不露边（程序摆的视角不回弹，可能是为保「您在这里」可见）
                m.addOnCameraIdleListener {
                    if (camera.programmatic || camera.animTarget != null || camera.viewWidth <= 0) return@addOnCameraIdleListener
                    val p = MapViewport.settleCenter(b.width.toDouble(), b.height.toDouble(), camera.viewWidth, camera.viewHeight, camera.scale, camera.cx, camera.cy)
                    val goal = CameraView(p.x, p.y, camera.scale)
                    if (!MapViewport.near(CameraView(camera.cx, camera.cy, camera.scale), goal)) {
                        m.animateCamera(CameraUpdateFactory.newCameraPosition(position(m, b, goal, density)), REBOUND_MS)
                    }
                }
                map = m
            }
        }
        // 导航路线：换 GeoJSON 源的数据（line 层在样式里，石青 12 + 白描边 22）
        LaunchedEffect(map, lines, connector) {
            val m = map ?: return@LaunchedEffect
            m.getStyle { style ->
                style.getSourceAs<GeoJsonSource>(ROUTE_SOURCE)?.setGeoJson(routeGeoJson(content, lines))
                style.getSourceAs<GeoJsonSource>(ROUTE_CONNECTOR_SOURCE)?.setGeoJson(connectorGeoJson(content, connector))
                style.getSourceAs<GeoJsonSource>(ROUTE_END_SOURCE)?.setGeoJson(endGeoJson(content, connector))
            }
        }
        // GL 标记同步：feed 数据变了就按内容指纹增量注册图片（样式重载后注册表作废重来），再换两个源的数据
        LaunchedEffect(map, markerData, content.basemapFile) {
            val m = map ?: return@LaunchedEffect
            val data = markerData ?: return@LaunchedEffect
            m.getStyle { style ->
                if (loadedStyle !== style) {
                    loadedStyle = style
                    registeredImages.clear()
                }
                val images = MarkerBitmaps.buildAll(context, data, pxPerUnit, fontScale)
                val fresh = java.util.HashMap<String, android.graphics.Bitmap>()
                for (image in images.values) {
                    val previous = registeredImages.put(image.name, image.key)
                    if (previous != image.key) {
                        if (previous != null) style.removeImage(image.name)
                        fresh[image.name] = image.bitmap
                    }
                }
                if (fresh.isNotEmpty()) style.addImages(fresh)
                // 聚合（R6）：构建侧预聚合，unitScale 取 FAR→MID 边界 scale 处的「设计单位 / 底图像素」
                // （设计单位 = Compose px / composeDensity，与 MarkerPlanner 的屏幕口径同源）；相机范围
                // 还没定时先不聚合，范围一经确定后续数据同步会带上（聚合只影响远景显示）。
                // 选中点位不入此源（否则远景时会被吞进聚合泡）；选中点位走自己的源、从不聚合
                val clusterUnitScale = if (camera.minScale > 0.0 && camera.maxScale > camera.minScale) {
                    MarkerGeoJson.tierBoundaryScales(camera.minScale, camera.maxScale).first / composeDensity
                } else {
                    null
                }
                style.getSourceAs<GeoJsonSource>(MarkerGl.POI_SOURCE)
                    ?.setGeoJson(MarkerGeoJson.pois(content.basemap, data.items.filter { !it.selected }.map { it.toGeoInput() }, clusterUnitScale))
                style.getSourceAs<GeoJsonSource>(MarkerGl.SELECTED_SOURCE)
                    ?.setGeoJson(MarkerGeoJson.pois(content.basemap, data.items.filter { it.selected }.map { it.toGeoInput() }))
                style.getSourceAs<GeoJsonSource>(MarkerGl.HERE_SOURCE)
                    ?.setGeoJson(MarkerGeoJson.here(content.basemap, data.here))
            }
        }
        // 分级显示的 GL 门槛：档位边界（:core 口径，与 MarkerPlanner.tier 互逆）换算成 GL zoom 设到点位层——
        // 不带牌层只在 FAR 档、带牌层从 MID 档起；MID 档点位从 MID 起、NEAR 档点位从 NEAR 起
        //（NEAR 的不带牌层 min>max 永不可见，正是「NEAR 点位出现时必带牌」）。选中层与「您在这里」层不设门槛。
        LaunchedEffect(map, camera.revision) {
            val m = map ?: return@LaunchedEffect
            val (sMid, sNear) = MarkerGeoJson.tierBoundaryScales(camera.minScale, camera.maxScale)
            val zMid = zoomFor(b, sMid, density).toFloat()
            val zNear = zoomFor(b, sNear, density).toFloat()
            m.getStyle { style ->
                // 预聚合泡只活在 FAR 档：到 MID 边界即藏（成员单点在带牌层恢复显示）
                style.getLayer(MarkerGl.LAYER_CLUSTER_BG)?.setMaxZoom(zMid)
                style.getLayer(MarkerGl.LAYER_CLUSTER)?.setMaxZoom(zMid)
                for (level in 0..2) {
                    val plain = style.getLayer(MarkerGl.poiLayer(level, labeled = false))
                    val label = style.getLayer(MarkerGl.poiLayer(level, labeled = true))
                    plain?.setMaxZoom(zMid)
                    label?.setMinZoom(zMid)
                    when (level) {
                        1 -> {
                            plain?.setMinZoom(zMid)
                            label?.setMinZoom(zMid)
                        }
                        2 -> {
                            plain?.setMinZoom(zNear)
                            label?.setMinZoom(zNear)
                        }
                    }
                }
            }
        }
        // 相机由程序设置（首页视野、选中点位、按钮缩放、屏保漂移）时跟随
        LaunchedEffect(map, camera.revision) {
            val m = map ?: return@LaunchedEffect
            m.setMinZoomPreference(zoomFor(b, camera.minScale, density))
            m.setMaxZoomPreference(zoomFor(b, camera.maxScale, density))
            val (lng, lat) = BasemapProjection.pixelToPseudo(b, camera.cx, camera.cy)
            setTargetBounds(m, b, wideBounds(camera))
            m.moveCamera(
                CameraUpdateFactory.newCameraPosition(
                    CameraPosition.Builder().target(LatLng(lat, lng)).zoom(zoomFor(b, camera.scale, density))
                        .bearing(m.cameraPosition.bearing).tilt(0.0).build(),
                ),
            )
        }
        // 自动回中：600 ms 缓动（MapLibre 自带的先加速后减速）；不改朝向；手指一碰就取消
        LaunchedEffect(map, camera.animRevision) {
            val m = map ?: return@LaunchedEffect
            val target = camera.animTarget ?: return@LaunchedEffect
            setTargetBounds(m, b, wideBounds(camera))
            m.animateCamera(
                CameraUpdateFactory.newCameraPosition(position(m, b, target, density)),
                MapViewport.RECENTER_ANIMATION_MS,
                object : MapLibreMap.CancelableCallback {
                    override fun onFinish() = camera.finishAnimation(target)
                    override fun onCancel() = Unit
                },
            )
        }
        LaunchedEffect(map, camera.lastTouchMs) {
            if (camera.lastTouchMs != 0L) map?.cancelTransitions()
        }
        // 留白填色：底图边缘主色（取到后换背景层颜色）
        LaunchedEffect(map, camera.edgeColor) {
            val m = map ?: return@LaunchedEffect
            val color = camera.edgeColor ?: return@LaunchedEffect
            m.getStyle { style -> style.getLayer("bg")?.setProperties(PropertyFactory.backgroundColor(color)) }
        }
        AndroidView(
            factory = { mapView },
            modifier = modifier.onSizeChanged { camera.setView(it.width.toDouble(), it.height.toDouble()) },
        )
    }

    private const val REBOUND_MS = 250

    /** 瓦片预取级差：先加载低 4 级瓦片铺满再细化（SDK 默认值，这里显式定死不随 MapView 选项漂移） */
    private const val TILE_PREFETCH_DELTA = 4

    /**
     * 点选命中（GL 图层查询）：聚合 → 放大一级看清成员（与旧覆盖层点聚合行为一致）；
     * 点位 → 经 feed 回调选中。命中不到任何标记要素返回 false，地图按普通点击处理。
     */
    private fun onMapTap(
        m: MapLibreMap,
        b: com.zhijing.core.generated.pkg.PackageBasemap,
        camera: MapCamera,
        feed: MarkerFeed,
        latLng: LatLng,
    ): Boolean {
        if (feed.data == null) return false
        val point = m.projection.toScreenLocation(latLng)
        val layers = arrayOf(MarkerGl.LAYER_SELECTED, MarkerGl.LAYER_CLUSTER, *MarkerGl.POI_LAYERS.toTypedArray())
        val feature = runCatching { m.queryRenderedFeatures(point, *layers) }.getOrNull()?.firstOrNull() ?: return false
        val count = runCatching { feature.getNumberProperty("point_count") }.getOrNull()
        if (count != null) {
            val coords = (feature.geometry() as? Point)?.coordinates()
            if (coords != null && coords.size >= 2) {
                val (x, y) = BasemapProjection.pseudoToPixel(b, coords[0], coords[1])
                camera.moveTo(x, y, camera.scale * 2)
            }
            return true
        }
        val poiId = runCatching { feature.getStringProperty("poiId") }.getOrNull() ?: return false
        feed.onSelect(poiId)
        return true
    }

    /** 程序摆相机时放宽拖动边界（视角可能为保「您在这里」可见露一点边，不能被边界截住） */
    private fun wideBounds(camera: MapCamera): TargetBounds {
        val padX = if (camera.viewWidth > 0) camera.viewWidth / camera.scale else 0.0
        val padY = if (camera.viewHeight > 0) camera.viewHeight / camera.scale else 0.0
        return TargetBounds(-padX, -padY, camera.basemapWidth + padX, camera.basemapHeight + padY)
    }

    private fun setTargetBounds(m: MapLibreMap, b: com.zhijing.core.generated.pkg.PackageBasemap, t: TargetBounds) {
        val (west, north) = BasemapProjection.pixelToPseudo(b, t.minX, t.minY)
        val (east, south) = BasemapProjection.pixelToPseudo(b, t.maxX, t.maxY)
        m.setLatLngBoundsForCameraTarget(LatLngBounds.from(north, east, south, west))
    }

    private fun position(m: MapLibreMap, b: com.zhijing.core.generated.pkg.PackageBasemap, v: CameraView, density: Double): CameraPosition {
        val (lng, lat) = BasemapProjection.pixelToPseudo(b, v.cx, v.cy)
        return CameraPosition.Builder().target(LatLng(lat, lng)).zoom(zoomFor(b, v.scale, density))
            .bearing(m.cameraPosition.bearing).tilt(0.0).build()
    }

    private fun zoomFor(b: com.zhijing.core.generated.pkg.PackageBasemap, pxPerPixel: Double, density: Double): Double =
        (b.zoomOffset + b.maxLevel).toDouble() + ln(pxPerPixel / density) / ln(2.0)
}
