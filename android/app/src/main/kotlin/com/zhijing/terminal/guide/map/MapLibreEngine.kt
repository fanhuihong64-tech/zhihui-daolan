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
import org.maplibre.android.style.sources.GeoJsonSource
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
    fun styleJson(content: GuideContent, unitDp: Double = 1.0): String {
        val url = "pmtiles://file://" + content.basemapFile.absolutePath
        val lineWidth = "%.2f".format(java.util.Locale.ROOT, 12 * unitDp)
        val casingWidth = "%.2f".format(java.util.Locale.ROOT, 22 * unitDp)
        val bg = "#141B24" // 黛蓝页面底 dai.950（底图外的空白）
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
                val (west, north) = BasemapProjection.pixelToPseudo(b, 0.0, 0.0)
                val (east, south) = BasemapProjection.pixelToPseudo(b, b.width.toDouble(), b.height.toDouble())
                m.setLatLngBoundsForCameraTarget(LatLngBounds.from(north, east, south, west))
                m.setStyle(Style.Builder().fromJson(styleJson(content, unitDp)))
                m.addOnCameraMoveListener {
                    val pos = m.cameraPosition
                    val target = pos.target ?: return@addOnCameraMoveListener
                    val (x, y) = BasemapProjection.pseudoToPixel(b, target.longitude, target.latitude)
                    camera.report(x, y, BasemapProjection.scaleForZoom(b, pos.zoom) * density)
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
            m.moveCamera(
                CameraUpdateFactory.newCameraPosition(
                    CameraPosition.Builder().target(LatLng(lat, lng)).zoom(zoomFor(b, camera.scale, density)).bearing(0.0).tilt(0.0).build(),
                ),
            )
        }
        AndroidView(
            factory = { mapView },
            modifier = modifier.onSizeChanged { camera.setView(it.width.toDouble(), it.height.toDouble()) },
        )
    }

    private fun zoomFor(b: com.zhijing.core.generated.pkg.PackageBasemap, pxPerPixel: Double, density: Double): Double =
        (b.zoomOffset + b.maxLevel).toDouble() + ln(pxPerPixel / density) / ln(2.0)
}
