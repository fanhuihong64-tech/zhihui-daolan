package com.zhijing.terminal.lab.scroll

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import com.zhijing.core.generated.pkg.PackageBasemap
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.core.generated.pkg.PackageSpace
import kotlin.math.max
import kotlin.math.min

/**
 * 样板输入里的一块立牌。坐标是底图归一化坐标（0..1），换屏幕、换取景都只乘画布尺寸，不跑偏。
 * 牌面写点位名（有中文用中文）；选中时升高、换朱砂边并保证全名一行能放下。
 */
data class ScrollMapPoint(
    val id: String,
    val name: String,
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
                x = (poi.x / w).toFloat().coerceIn(0f, 1f),
                y = (poi.y / h).toFloat().coerceIn(0f, 1f),
            )
        }
    }
}

/** 地图上的水面：圆心按底图归一化；[radius] 是相对底图高度的半径（底图像素 90 / 900 = 0.1） */
data class ScrollMapWater(val x: Float, val y: Float, val radius: Float)

/** 地图上的区块（建筑 / 场地）：按底图归一化的矩形 */
data class ScrollMapBlock(val x: Float, val y: Float, val width: Float, val height: Float)

/**
 * 印在纸上的地图本体（不是内容包里的业务数据）：水面、区块、树丛。
 * 夹具里是 PMTiles 瓦片，不是可直叠的位图；这里按夹具里真实的道路、水塘位置画淡墨图，
 * 道路（通道）就是路线本身，由 [ScrollMapScene.route] 画成一条淡墨带。
 */
data class ScrollMapInk(
    val water: ScrollMapWater? = null,
    val blocks: List<ScrollMapBlock> = emptyList(),
    val trees: List<Offset> = emptyList(),
)

/**
 * 一张小地图的样板输入：空间、点位、一条路线、纸上的地图本体。复用地图数据模型
 * （[PackageSpace] / [PackagePoi] / 路网像素点），只做归一化，不复制、不改写内容包。
 *
 * 路线是一串底图像素点（与寻路结果的 points 同形），必须从起点牌脚出发、经过途经牌脚、
 * 落在终点牌脚；样板只负责把它画成一道墨。
 */
data class ScrollMapScene(
    val spaceName: String,
    val aspect: Float,
    val points: List<ScrollMapPoint>,
    val route: List<Offset>,
    val destinationId: String,
    val ink: ScrollMapInk = ScrollMapInk(),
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
            ink: ScrollMapInk = ScrollMapInk(),
        ): ScrollMapScene {
            val basemap = space.basemap
            return ScrollMapScene(
                spaceName = space.names.firstOrNull()?.text.orEmpty(),
                aspect = (basemap.width.toFloat() / basemap.height.toFloat()).coerceAtLeast(0.2f),
                points = pois.map { ScrollMapPoint.of(it, basemap) },
                route = normalizeRoute(basemap, routePixels),
                destinationId = destinationId,
                ink = ink,
            )
        }

        fun normalizeRoute(basemap: PackageBasemap, pixels: List<Pair<Double, Double>>): List<Offset> {
            val w = basemap.width.toDouble().coerceAtLeast(1.0)
            val h = basemap.height.toDouble().coerceAtLeast(1.0)
            return pixels.map { (x, y) ->
                Offset((x / w).toFloat().coerceIn(0f, 1f), (y / h).toFloat().coerceIn(0f, 1f))
            }
        }

        /** 取离某个点最近的路网归一化点（夹具构图参考，只读，不改路线） */
        fun nearestOnRoute(point: ScrollMapPoint, route: List<Offset>): Offset =
            route.minByOrNull { (it.x - point.x) * (it.x - point.x) + (it.y - point.y) * (it.y - point.y) }
                ?: route.first()
    }
}

/**
 * 画布里的取景：整张纸与纸上印地图的区域（像素坐标）。纸比地图大一圈，像装裱过的卷轴。
 *
 * 横屏是横卷：地图按底图宽高比铺开，卷轴在左右；竖屏是立轴：地图转 90°（路口仍按底图坐标），
 * 让长边顺着屏幕高度，纸占屏高 ≥80%，卷轴在上下。牌面与文字始终正立。
 */
data class ScrollMapFrame(
    val paper: Rect,
    val map: Rect,
    val portrait: Boolean,
) {
    fun at(p: ScrollMapPoint): Offset = at(p.x, p.y)

    fun at(p: Pair<Float, Float>): Offset = at(p.first, p.second)

    fun at(p: Offset): Offset = at(p.x, p.y)

    /** 底图坐标 → 屏幕坐标；竖屏把地图顺时针转 90°（x 轴朝下、y 轴朝右），牌与印不转 */
    fun at(x: Float, y: Float): Offset = if (portrait) {
        Offset(map.left + y * map.width, map.top + (1f - x) * map.height)
    } else {
        Offset(map.left + x * map.width, map.top + y * map.height)
    }

    /** 区块矩形 → 屏幕矩形（旋转后仍是轴对齐矩形） */
    fun rectFor(block: ScrollMapBlock): Rect {
        val a = at(block.x, block.y)
        val b = at(block.x + block.width, block.y + block.height)
        return Rect(min(a.x, b.x), min(a.y, b.y), max(a.x, b.x), max(a.y, b.y))
    }

    /** 以「底图高度的比例」表示的半径 → 屏幕像素（两个方向的物理尺度一致） */
    fun radiusOfBasemapHeight(radius: Float): Float =
        radius * (if (portrait) map.width else map.height)

    companion object {
        fun fit(
            width: Float,
            height: Float,
            aspect: Float,
            edge: Float,
            portrait: Boolean,
        ): ScrollMapFrame {
            val safeW = (width - edge * 2f).coerceAtLeast(1f)
            val safeH = (height - edge * 2f).coerceAtLeast(1f)
            val mapW: Float
            val mapH: Float
            val pad: Float
            if (portrait) {
                // 立轴：地图转 90°，长边占满屏高；纸高 ≥80%
                pad = min(safeW, safeH) * 0.04f
                val rotatedAspect = (1f / aspect).coerceAtLeast(0.05f)
                var h = safeH - pad * 2f
                var w = h * rotatedAspect
                if (w > safeW - pad * 2f) {
                    w = safeW - pad * 2f
                    h = w / rotatedAspect
                }
                mapW = w.coerceAtLeast(1f)
                mapH = h.coerceAtLeast(1f)
            } else {
                // 横卷：地图按底图宽高比铺开
                pad = min(safeW, safeH) * 0.055f
                mapW = min(safeW - pad * 2f, (safeH - pad * 2f) * aspect).coerceAtLeast(1f)
                mapH = (mapW / aspect).coerceAtLeast(1f)
            }
            val cx = width / 2f
            val cy = height / 2f
            val map = Rect(cx - mapW / 2f, cy - mapH / 2f, cx + mapW / 2f, cy + mapH / 2f)
            val paper = Rect(map.left - pad, map.top - pad, map.right + pad, map.bottom + pad)
            return ScrollMapFrame(paper, map, portrait)
        }
    }
}
