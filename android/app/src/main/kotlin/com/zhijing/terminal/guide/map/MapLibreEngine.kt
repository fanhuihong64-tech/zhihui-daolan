package com.zhijing.terminal.guide.map

import android.os.Bundle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import com.zhijing.core.map.TargetBounds
import com.zhijing.terminal.guide.LocalRouteLine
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
import kotlin.math.abs
import kotlin.math.ln

/**
 * 正式渲染器：MapLibre Native 读本地 PMTiles。
 *
 * 本地 URL 方案：栅格源 `"url": "pmtiles://file://<绝对路径>"`（MapLibre Native 11.8 起内置 PMTiles 协议，
 * file:// 走本地文件按偏移读取，不经网络、不复制文件）。底图像素按 M2 的伪经纬度放进墨卡托网格，
 * 相机缩放 z 与「每底图像素多少 dp」互换：dpPerPixel = 2^(z − zoomOffset − maxLevel)。
 * 旋转、倾斜关闭；缩放范围 = 整图铺满 … 原图 ×2；叠加层（点位、您在这里）由 Compose 按同一相机画在上面。
 */
object MapLibreEngine : MapEngine {
    override val drawsRoute: Boolean get() = true

    private const val ROUTE_SOURCE = "zj-route"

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
     */
    fun styleJson(content: GuideContent, unitDp: Double = 1.0, edgeColor: String? = null): String {
        val url = "pmtiles://file://" + content.basemapFile.absolutePath
        val lineWidth = "%.2f".format(java.util.Locale.ROOT, 12 * unitDp)
        val casingWidth = "%.2f".format(java.util.Locale.ROOT, 22 * unitDp)
        // 底图外的留白：底图边缘主色；还没取到时用黛蓝页面底 dai.950
        val bg = edgeColor ?: "#141B24"
        return """
            {"version":8,"sources":{"basemap":{"type":"raster","url":"$url","tileSize":${BasemapProjection.TILE_SIZE}},
                                     "$ROUTE_SOURCE":{"type":"geojson","data":{"type":"FeatureCollection","features":[]}}},
             "layers":[{"id":"bg","type":"background","paint":{"background-color":"$bg"}},
                       {"id":"basemap","type":"raster","source":"basemap","paint":{"raster-fade-duration":0}},
                       {"id":"route-casing","type":"line","source":"$ROUTE_SOURCE","layout":{"line-cap":"round","line-join":"round"},
                        "paint":{"line-color":"#FFFFFF","line-width":$casingWidth}},
                       {"id":"route-line","type":"line","source":"$ROUTE_SOURCE","layout":{"line-cap":"round","line-join":"round"},
                        "paint":{"line-color":"#2B5F92","line-width":$lineWidth}}]}
        """.trimIndent()
    }

    @Composable
    override fun Basemap(content: GuideContent, camera: MapCamera, interactive: Boolean, modifier: Modifier) {
        val context = LocalContext.current
        val density = context.resources.displayMetrics.density.toDouble()
        val unitDp = LocalDensity.current.density / density
        val lines = LocalRouteLine.current
        val b = content.basemap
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
                m.setStyle(Style.Builder().fromJson(styleJson(content, unitDp, camera.edgeColor)))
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
        LaunchedEffect(map, lines) {
            val m = map ?: return@LaunchedEffect
            m.getStyle { style ->
                style.getSourceAs<GeoJsonSource>(ROUTE_SOURCE)?.setGeoJson(routeGeoJson(content, lines))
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
