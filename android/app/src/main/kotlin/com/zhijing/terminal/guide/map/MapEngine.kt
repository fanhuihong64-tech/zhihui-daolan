package com.zhijing.terminal.guide.map

import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import com.zhijing.core.content.BasemapProjection
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.PmTiles
import com.zhijing.core.generated.pkg.PackageBasemap
import com.zhijing.terminal.guide.MapCamera
import java.io.File
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * 底图渲染引擎（终端体验设计 §11.3「MapEngine 接口」）：负责底图与手势。
 * 叠加层分工：导航线路由 [drawsRoute] 决定谁画；点位标记与「您在这里」由 [drawsMarkers] 决定——
 * MapLibre 引擎把标记画进 GL 符号层（与底图同一场景，拖动缩放零漂移，数据经 LocalMarkerFeed 喂入），
 * 后备渲染器没有 GL，仍由 MarkerLayer 按 [MapCamera] 用 Compose 画在上面。
 *
 * - [MapLibreEngine]：正式渲染器（GPU 瓦片引擎，直接读本地 PMTiles）。
 * - [TileMapEngine]：Compose 后备渲染器（自己读 PMTiles 解码瓦片）。用于 JVM 截图测试（Robolectric 不能加载
 *   MapLibre 的 native 库）、屏保与 MapLibre 初始化失败时的降级。
 */
interface MapEngine {
    @Composable
    fun Basemap(content: GuideContent, camera: MapCamera, interactive: Boolean, modifier: Modifier)

    /** 引擎自己画导航路线（line 层，读 LocalRouteLine）；为 false 时由 Compose 叠加层 RouteLayer 画 */
    val drawsRoute: Boolean get() = false

    /**
     * 引擎自己画点位标记与「您在这里」（GL 符号层，读 LocalMarkerFeed）；为 true 时 MarkerLayer
     * 只负责把标记数据写进 feed、不再画 Compose 覆盖层。为 false（后备渲染器）时 MarkerLayer 照旧画。
     */
    val drawsMarkers: Boolean get() = false
}

val LocalMapEngine = staticCompositionLocalOf<MapEngine> { TileMapEngine }

/** 一份底图的瓦片读取与解码缓存（同一个 PMTiles 文件整个进程共用一份） */
class TileSource(val basemap: PackageBasemap, file: File) {
    private val tiles = PmTiles(file)
    private val cache = object : LruCache<Long, ImageBitmap>(48) {}
    private val missing = HashSet<Long>()

    fun tile(level: Int, tx: Int, ty: Int): ImageBitmap? {
        val key = (level.toLong() shl 48) or (tx.toLong() shl 24) or ty.toLong()
        cache.get(key)?.let { return it }
        if (key in missing) return null
        val (z, x, y) = BasemapProjection.tileZxy(basemap, level, tx, ty)
        val bytes = runCatching { tiles.tile(z, x, y) }.getOrNull()
        val image = bytes?.let { BitmapFactory.decodeByteArray(it, 0, it.size)?.asImageBitmap() }
        if (image == null) missing += key else cache.put(key, image)
        return image
    }

    /** 不进缓存地解一张瓦片（取底图边缘色用，调用方负责 recycle） */
    fun decodeRaw(level: Int, tx: Int, ty: Int): android.graphics.Bitmap? {
        val (z, x, y) = BasemapProjection.tileZxy(basemap, level, tx, ty)
        val bytes = runCatching { tiles.tile(z, x, y) }.getOrNull() ?: return null
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    }

    fun close() = tiles.close()
}

/** 画底图：先画整图最小级占位（任何时候不出现空白块），再画当前缩放对应级别的瓦片 */
fun DrawScope.drawBasemap(source: TileSource, camera: MapCamera) {
    val b = source.basemap
    val maxLevel = b.maxLevel.toInt()
    val ts = BasemapProjection.TILE_SIZE
    fun drawLevel(level: Int) {
        val factor = (1 shl (maxLevel - level)).toDouble() // 这一级 1 像素 = 原图多少像素
        val span = ts * factor
        val x0 = max(0, floor(camera.mapX(0.0) / span).toInt())
        val y0 = max(0, floor(camera.mapY(0.0) / span).toInt())
        val x1 = min(ceil(b.width / span).toInt() - 1, floor(camera.mapX(size.width.toDouble()) / span).toInt())
        val y1 = min(ceil(b.height / span).toInt() - 1, floor(camera.mapY(size.height.toDouble()) / span).toInt())
        for (ty in y0..y1) for (tx in x0..x1) {
            val image = source.tile(level, tx, ty) ?: continue
            val left = camera.screenX(tx * span)
            val top = camera.screenY(ty * span)
            val right = camera.screenX((tx + 1) * span)
            val bottom = camera.screenY((ty + 1) * span)
            drawImage(
                image = image,
                srcOffset = IntOffset.Zero,
                srcSize = IntSize(image.width, image.height),
                dstOffset = IntOffset(left.roundToInt(), top.roundToInt()),
                dstSize = IntSize((right - left).roundToInt() + 1, (bottom - top).roundToInt() + 1),
                filterQuality = FilterQuality.Medium,
            )
        }
    }
    drawLevel(0)
    val wanted = ceil(maxLevel + ln(camera.scale) / ln(2.0) - 0.01).toInt().coerceIn(0, maxLevel)
    if (wanted > 0) drawLevel(wanted)
}

/** #RRGGBB → Compose 颜色 */
fun edgeFill(hex: String): androidx.compose.ui.graphics.Color =
    androidx.compose.ui.graphics.Color(0xFF000000 or hex.substring(1).toLong(16))

object TileMapEngine : MapEngine {
    @Composable
    override fun Basemap(content: GuideContent, camera: MapCamera, interactive: Boolean, modifier: Modifier) {
        val source = remember(content.basemapFile) { TileSource(content.basemap, content.basemapFile) }
        DisposableEffect(source) { onDispose { source.close() } }
        var gestures = modifier.onSizeChanged { camera.setView(it.width.toDouble(), it.height.toDouble()) }
        if (interactive) {
            gestures = gestures
                .pointerInput(camera) {
                    detectTransformGestures { centroid, pan, zoom, _ ->
                        camera.gesture(centroid.x.toDouble(), centroid.y.toDouble(), zoom.toDouble(), pan.x.toDouble(), pan.y.toDouble())
                    }
                }
                .pointerInput(camera) {
                    detectTapGestures(onDoubleTap = { p: Offset ->
                        camera.moveTo(camera.mapX(p.x.toDouble()), camera.mapY(p.y.toDouble()), camera.scale * 2)
                    })
                }
        }
        AnimateCamera(camera)
        val fill = camera.edgeColor?.let { edgeFill(it) }
        Canvas(gestures) {
            // 读这几个状态，让 Compose 在相机变化时重画
            camera.cx + camera.cy + camera.scale
            // 底图外的留白（底图比屏幕小、或为保「您在这里」可见露的边）用底图边缘主色铺满，不出黑边
            if (fill != null) drawRect(fill)
            drawBasemap(source, camera)
        }
    }
}
