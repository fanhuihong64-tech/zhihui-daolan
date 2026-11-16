package com.zhijing.terminal.lab.scroll

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import com.zhijing.core.generated.pkg.PackageBasemap
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.core.generated.pkg.PackageSpace
import kotlin.math.min

/**
 * 样板输入里的一块立牌。坐标是底图归一化坐标（0..1），换屏幕、换取景都只乘画布尺寸，不跑偏。
 * 牌面平时只写名称首字，选中时才展开全名（[ScrollBoard]）。
 */
data class ScrollMapPoint(
    val id: String,
    val name: String,
    val glyph: String,
    val x: Float,
    val y: Float,
) {
    companion object {
        /** 点位 → 牌：名称取内容包里的第一条标题，坐标按底图宽高归一 */
        fun of(poi: PackagePoi, basemap: PackageBasemap): ScrollMapPoint {
            val name = poi.texts.firstOrNull()?.title?.takeIf { it.isNotBlank() } ?: poi.id
            val w = basemap.width.toFloat().coerceAtLeast(1f)
            val h = basemap.height.toFloat().coerceAtLeast(1f)
            return ScrollMapPoint(
                id = poi.id,
                name = name,
                glyph = name.take(1),
                x = (poi.x / w).toFloat().coerceIn(0f, 1f),
                y = (poi.y / h).toFloat().coerceIn(0f, 1f),
            )
        }
    }
}

/**
 * 一张小地图的样板输入：空间、点位、一条路线。复用地图数据模型（[PackageSpace] / [PackagePoi] / 路网像素点），
 * 只做归一化，不复制、不改写内容包。
 *
 * 路线是一串底图像素点（与寻路结果的 points 同形），样板只负责把它画成一道墨；点位数 5–8 由夹具保证。
 */
data class ScrollMapScene(
    val spaceName: String,
    val aspect: Float,
    val points: List<ScrollMapPoint>,
    val route: List<Offset>,
    val destinationId: String,
) {
    init {
        require(points.size >= 2) { "样板地图至少两个点位：${points.size}" }
        require(route.size >= 2) { "样板路线至少两个点：${route.size}" }
        require(points.any { it.id == destinationId }) { "终点不在点位里：$destinationId" }
        require(aspect > 0f) { "底图宽高比必须为正：$aspect" }
    }

    val destination: ScrollMapPoint get() = points.first { it.id == destinationId }

    fun point(id: String): ScrollMapPoint? = points.firstOrNull { it.id == id }

    companion object {
        /** 内容包的一个空间 + 点位 + 路网像素点 → 样板场景 */
        fun of(
            space: PackageSpace,
            pois: List<PackagePoi>,
            routePixels: List<Pair<Double, Double>>,
            destinationId: String,
        ): ScrollMapScene {
            val basemap = space.basemap
            return ScrollMapScene(
                spaceName = space.names.firstOrNull()?.text.orEmpty(),
                aspect = (basemap.width.toFloat() / basemap.height.toFloat()).coerceAtLeast(0.2f),
                points = pois.map { ScrollMapPoint.of(it, basemap) },
                route = normalizeRoute(basemap, routePixels),
                destinationId = destinationId,
            )
        }

        fun normalizeRoute(basemap: PackageBasemap, pixels: List<Pair<Double, Double>>): List<Offset> {
            val w = basemap.width.toDouble().coerceAtLeast(1.0)
            val h = basemap.height.toDouble().coerceAtLeast(1.0)
            return pixels.map { (x, y) ->
                Offset((x / w).toFloat().coerceIn(0f, 1f), (y / h).toFloat().coerceIn(0f, 1f))
            }
        }

        /** 夹具里 5–8 个点位不可能都落在路线上：取最近的归一化点做构图参考（只读，不改路线） */
        fun nearestOnRoute(point: ScrollMapPoint, route: List<Offset>): Offset =
            route.minByOrNull { (it.x - point.x) * (it.x - point.x) + (it.y - point.y) * (it.y - point.y) }
                ?: route.first()
    }
}

/** 画布里的取景：整张纸与纸上印地图的区域（像素坐标）。纸比地图大一圈，像装裱过的长卷。 */
data class ScrollMapFrame(val paper: Rect, val map: Rect) {
    fun at(p: ScrollMapPoint): Offset = Offset(map.left + p.x * map.width, map.top + p.y * map.height)

    fun at(p: Pair<Float, Float>): Offset = at(p.first, p.second)

    fun at(x: Float, y: Float): Offset = Offset(map.left + x * map.width, map.top + y * map.height)

    companion object {
        /**
         * 在可用画布内按底图宽高比摆一张纸：地图先按比例塞进去，纸在地图四周留一圈边。
         * 竖屏时纸是一横条、居中，像把长卷摊在桌上；横屏时铺满能用的宽度。
         */
        fun fit(
            width: Float,
            height: Float,
            aspect: Float,
            edge: Float,
        ): ScrollMapFrame {
            val safeW = (width - edge * 2f).coerceAtLeast(1f)
            val safeH = (height - edge * 2f).coerceAtLeast(1f)
            val pad = min(safeW, safeH) * 0.055f
            val mapW = min(safeW - pad * 2f, (safeH - pad * 2f) * aspect).coerceAtLeast(1f)
            val mapH = (mapW / aspect).coerceAtLeast(1f)
            val cx = width / 2f
            val cy = height / 2f
            val map = Rect(cx - mapW / 2f, cy - mapH / 2f, cx + mapW / 2f, cy + mapH / 2f)
            val paper = Rect(
                map.left - pad,
                map.top - pad,
                map.right + pad,
                map.bottom + pad,
            )
            return ScrollMapFrame(paper, map)
        }
    }
}
