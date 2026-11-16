package com.zhijing.core.map

import com.zhijing.core.content.BasemapProjection
import com.zhijing.core.content.DisplayLevel
import com.zhijing.core.content.MarkerPlanner
import com.zhijing.core.generated.pkg.PackageBasemap
import kotlin.math.hypot
import kotlin.math.pow

/**
 * GL 标记的数据通路（第七件·终端地图）：点位集合 → GeoJSON FeatureCollection，喂给 MapLibre 的
 * GeoJSON 源，标记、聚合与「您在这里」全部由 GL 符号层绘制，与底图同属一个场景：
 * 拖动 / 双指 / 惯性期间标记与底图共用同一套投影逐帧渲染，构造上不存在相对漂移（旧 Compose 覆盖层
 * 按 Compose 相机重投影，与原生相机在动画帧上错位，是漂移的病根）。
 *
 * 聚合不走 GL 原生 cluster（返工 R6）：原生聚合按像素半径无差别合并，会把远景下根本不可见的
 * MID/NEAR 档点位和其他类别也算进泡里，与旧口径不符。改为构建侧预聚合 [farClusters]——只在 FAR 档、
 * 只聚同 group，对齐 [com.zhijing.core.content.MarkerPlanner] 的贪心口径，聚合结果作为带
 * point_count 属性的普通要素写进同一份集合，成员要素打 clustered 标记由图层在远景下隐藏。
 *
 * 为什么名称牌烘进图标位图而不是用符号层 text-field：内容包目前没有随包下发的 glyph PBF
 * （见 docs/内容包格式.md，spaces.json 尚无字形引用字段），离线环境下 text-field 画不出中文。
 * 所以每个点位按状态（常态 / 临时关闭 / 选中）×（带牌 / 不带牌）生成具名位图注册进样式，
 * 符号层用 icon-image = ["get", …] 按要素属性取图；聚合计数同理（zj-cluster-<n>）。
 * glyph 随包下发后可再迁回 text-field，本文件的要素属性形状不用变。
 *
 * 图层划分（样式 JSON 在 :app 的 MapLibreEngine.styleJson，图层 id 常量在 [MarkerGl]）：
 * - 显示档 level（0=FAR / 1=MID / 2=NEAR）× 带牌与否共 6 层，缩放门槛由引擎按
 *   [tierBoundaryScales] 运行时设置（Layer.setMinZoom / setMaxZoom）；
 * - 选中点位单独一个非聚合源 + 一层（icon-allow-overlap，永远可见、永远在点位层之上；
 *   单独成源是因为聚合源会把选中点吞进计数泡，旧 planner 从不聚合选中点）；
 * - 聚合两层（circle 兜底 + 计数图标），「您在这里」一层垫顶。
 * 碰撞避让交给 GL：点位层 icon-allow-overlap=false，symbol-sort-key 取 [MarkerGeoInput.priority]
 * 的相反数（GL 规则是 sort-key 越小越先摆放、越优先保留，与 planner 的「越大越重要」正好相反）。
 */

/** 一个点位标记的输入：底图原始像素坐标 + 绘制要素所需的全部属性（语言已在调用方定好） */
data class MarkerGeoInput(
    val id: String,
    val x: Double,
    val y: Double,
    /** 最远可见档（与后台 displayLevel 同义） */
    val level: DisplayLevel,
    val selected: Boolean,
    /** 导航终点：选中但不画底板，画「终点圆点 + 细环」 */
    val destination: Boolean = false,
    /** 临时关闭（底板变灰） */
    val closed: Boolean,
    /** 摆放优先级，与 MarkerPlanner 同义：越大越重要（选中 100、当前分类 10、其他 0） */
    val priority: Int,
    /** 当前语种的点位名；空串 = 无名（任何状态都不挂名称牌） */
    val title: String,
    /** 名称已印在底图上：常态不挂牌；选中仍挂牌（与 MarkerPlanner 的 wantsLabel 一致） */
    val labelPrinted: Boolean,
    /** 类别 key（与 MarkerInput.group 同义）：FAR 预聚合只聚同 group；null = 无类别，永不聚合 */
    val group: String? = null,
)

/** GL 样式里标记相关的源 / 图层 / 图片命名（:app 的 styleJson 与引擎、位图工厂共用同一套名字） */
object MarkerGl {
    const val POI_SOURCE = "zj-pois"

    /** 选中点位单独一个源：不参与聚合（聚合会把选中点吞进计数泡，旧 planner 从不聚合选中点） */
    const val SELECTED_SOURCE = "zj-pois-selected-src"
    const val HERE_SOURCE = "zj-here"

    const val LAYER_CLUSTER_BG = "zj-clusters-bg"
    const val LAYER_CLUSTER = "zj-clusters"
    const val LAYER_SELECTED = "zj-pois-selected"
    const val LAYER_HERE = "zj-here-layer"

    /** 点位图层 id：level 0/1/2 × 带牌与否 */
    fun poiLayer(level: Int, labeled: Boolean): String = "zj-pois-$level-${if (labeled) "label" else "plain"}"

    /** 点位层全部 id（点选命中查询与缩放门槛设置用），顺序即样式内绘制顺序 */
    val POI_LAYERS: List<String> = (0..2).flatMap { listOf(poiLayer(it, false), poiLayer(it, true)) }
}

/** 样式里注册的标记图片名（:app 按名生成位图，GeoJSON 按名引用，两边必须同源） */
object MarkerImages {
    /** 「您在这里」（每屏唯一，朱砂） */
    const val HERE = "zj-here"

    /** 聚合计数上限：超过按 [CLUSTER_OVERFLOW] 一张图封顶（一个空间的点位总数通常远小于此） */
    const val CLUSTER_CAP = 99
    const val CLUSTER_OVERFLOW = "zj-cluster-99+"

    fun cluster(count: Int): String = if (count > CLUSTER_CAP) CLUSTER_OVERFLOW else "zj-cluster-$count"

    /** 点位图片名：state = n 常态 / c 临时关闭 / s 选中；labeled = 是否带名称牌 */
    fun poi(id: String, state: Char, labeled: Boolean): String = "zj-poi-$id-$state${if (labeled) "l" else ""}"

    fun poiNormal(id: String, closed: Boolean, labeled: Boolean): String =
        poi(id, if (closed) 'c' else 'n', labeled)

    fun poiSelected(id: String, labeled: Boolean): String = poi(id, 's', labeled)

    /** 导航终点（圆点 + 细环） */
    fun destination(id: String): String = poi(id, 'd', false)
}

/**
 * FAR 档预聚合的结果（成员 ≥ 2 才成泡）：位置取成员底图坐标的算术中心（与此前 GL 原生聚合
 * 的成员中心口径一致），[count] 是成员数（计数图片名在 [MarkerImages.cluster] 处封顶 99+）。
 */
data class FarCluster(
    val memberIds: List<String>,
    val count: Int,
    /** 成员中心（底图原始像素） */
    val x: Double,
    val y: Double,
)

object MarkerGeoJson {

    /**
     * FAR 档预聚合（返工 R6）：把 [MarkerPlanner.plan] 的聚合口径搬到数据构建侧——
     * - 候选先按档过滤：只有 FAR 档、未选中的点位参与（MID/NEAR 点位在远景根本不可见，
     *   绝不许被泡计数；选中点位走独立源，从不聚合，与旧口径一致）；
     * - 按 priority 降序（同序按 id）贪心摆放：与已摆锚点的标记框相撞时，只有同 group
     *   （且 group 非空）并距锚点 ≤ 2 × [MarkerPlanner.CLUSTER_DISTANCE] 才并入该锚点；
     *   撞上异 group 锚点按旧口径直接让位（不并入、也不另起锚点，GL 远景下由碰撞避让藏住）；
     * - 距离一律在设计单位下算：[unitScale] = FAR→MID 边界 scale 处的「设计单位 / 底图像素」，
     *   即在最接近 MID 的远景视角下预聚合（缩放更远时重叠只增不减，多出的重叠由 GL 碰撞处理）。
     */
    fun farClusters(items: List<MarkerGeoInput>, unitScale: Double): List<FarCluster> {
        if (unitScale <= 0.0) return emptyList()
        val candidates = items
            .filter { it.level == DisplayLevel.FAR && !it.selected }
            .sortedWith(compareByDescending<MarkerGeoInput> { it.priority }.thenBy { it.id })
        // 已摆锚点：设计单位坐标 + 成员 id 列表
        class Anchor(val item: MarkerGeoInput, val dx: Double, val dy: Double) {
            val members = mutableListOf(item.id)
            var sumX = item.x
            var sumY = item.y
        }
        val anchors = mutableListOf<Anchor>()
        for (m in candidates) {
            val mx = m.x * unitScale
            val my = m.y * unitScale
            // 标记框相撞判定与 MarkerPlanner.markerBox 同形：横向 ±MARKER/2、纵向 -（MARKER+TIP）..0
            val hit = anchors.firstOrNull { a ->
                kotlin.math.abs(mx - a.dx) < MarkerPlanner.MARKER &&
                    kotlin.math.abs(my - a.dy) < MarkerPlanner.MARKER + MarkerPlanner.TIP
            }
            if (hit != null) {
                val sameGroup = m.group != null && m.group == hit.item.group
                if (sameGroup && hypot(mx - hit.dx, my - hit.dy) <= MarkerPlanner.CLUSTER_DISTANCE * 2) {
                    hit.members += m.id
                    hit.sumX += m.x
                    hit.sumY += m.y
                }
                continue
            }
            anchors += Anchor(m, mx, my)
        }
        return anchors.filter { it.members.size >= 2 }.map { a ->
            FarCluster(
                memberIds = a.members.toList(),
                count = a.members.size,
                x = a.sumX / a.members.size,
                y = a.sumY / a.members.size,
            )
        }
    }

    /**
     * 点位要素集。属性：
     * - poiId / title：点选命中回传与（将来 glyph 上线后的）text-field 备用；
     * - level：0/1/2（FAR/MID/NEAR），图层 filter 按它分档；
     * - selected / closed：布尔，选中层与位图变体按它分流；
     * - iconN / iconL / iconS：不带牌 / 带牌 / 选中三种状态的图片名（由 [MarkerImages] 生成，
     *   iconL 在该点位不挂牌时与 iconN 同名，图层无须再判 labelPrinted）；
     * - sort：symbol-sort-key = −priority（GL 低值优先摆放，见文件头）；
     * - clustered（仅预聚合成员）：true 时该点位在远景下由聚合泡代表，FAR 单点层按它过滤；
     * - 聚合要素另成一类：带 cluster=true 与 point_count（计数），iconC 是计数图片名，
     *   由聚合图层直接取图（成员中心定位，见 [farClusters]）。
     *
     * [clusterUnitScale] 非空时按 [farClusters] 预聚合（引擎在 FAR→MID 边界 scale 处取
     * 「设计单位 / 底图像素」传入）；传 null 不聚合（选中点位源用）。
     * 注意：凡拼进 JSON 的字符串一律走 [escape]——图片名里含点位 id，id 带引号 / 反斜杠时
     * 不转义会把整份 GeoJSON 拼坏（返工 R1）。
     */
    fun pois(basemap: PackageBasemap, items: List<MarkerGeoInput>, clusterUnitScale: Double? = null): String {
        val clusters = clusterUnitScale?.let { farClusters(items, it) } ?: emptyList()
        val clusteredIds = clusters.flatMap { it.memberIds }.toSet()
        val features = items.joinToString(",") { item ->
            val (lng, lat) = BasemapProjection.pixelToPseudo(basemap, item.x, item.y)
            val labeled = item.title.isNotEmpty() && !item.labelPrinted
            val iconN = MarkerImages.poiNormal(item.id, item.closed, labeled = false)
            val iconL = MarkerImages.poiNormal(item.id, item.closed, labeled)
            val iconS = if (item.destination) MarkerImages.destination(item.id) else MarkerImages.poiSelected(item.id, labeled)
            "{\"type\":\"Feature\",\"properties\":{" +
                "\"poiId\":\"${escape(item.id)}\",\"title\":\"${escape(item.title)}\"," +
                "\"level\":${item.level.ordinal},\"selected\":${item.selected},\"closed\":${item.closed}," +
                "\"iconN\":\"${escape(iconN)}\",\"iconL\":\"${escape(iconL)}\",\"iconS\":\"${escape(iconS)}\",\"sort\":${-item.priority}" +
                (if (item.id in clusteredIds) ",\"clustered\":true" else "") +
                "},\"geometry\":{\"type\":\"Point\",\"coordinates\":[$lng,$lat]}}"
        }
        val clusterFeatures = clusters.joinToString(",") { c ->
            val (lng, lat) = BasemapProjection.pixelToPseudo(basemap, c.x, c.y)
            "{\"type\":\"Feature\",\"properties\":{" +
                "\"cluster\":true,\"point_count\":${c.count},\"iconC\":\"${escape(MarkerImages.cluster(c.count))}\"" +
                "},\"geometry\":{\"type\":\"Point\",\"coordinates\":[$lng,$lat]}}"
        }
        val all = listOf(features, clusterFeatures).filter { it.isNotEmpty() }.joinToString(",")
        return "{\"type\":\"FeatureCollection\",\"features\":[$all]}"
    }

    /** 「您在这里」要素集：未设定（设备位没标位置）时为空集，符号层自然不画 */
    fun here(basemap: PackageBasemap, here: Pair<Double, Double>?): String {
        if (here == null) return "{\"type\":\"FeatureCollection\",\"features\":[]}"
        val (lng, lat) = BasemapProjection.pixelToPseudo(basemap, here.first, here.second)
        return "{\"type\":\"FeatureCollection\",\"features\":[" +
            "{\"type\":\"Feature\",\"properties\":{\"here\":true,\"icon\":\"${MarkerImages.HERE}\"}," +
            "\"geometry\":{\"type\":\"Point\",\"coordinates\":[$lng,$lat]}}]}"
    }

    /**
     * 分级显示的档位边界（相机 scale 域）：与 MarkerPlanner.tier 的 ln 三分定义严格互逆——
     * scale 低于第一个边界是 FAR、之间是 MID、高于第二个是 NEAR。引擎把边界换算成 GL zoom 后
     * 设到图层的 min/max zoom，GL 档位切换与旧 planner 口径一致。max ≤ min（视口未定）时返回 (min, min)。
     */
    fun tierBoundaryScales(minScale: Double, maxScale: Double): Pair<Double, Double> {
        if (minScale <= 0.0 || maxScale <= minScale) return minScale to minScale
        val ratio = maxScale / minScale
        return (minScale * ratio.pow(1.0 / 3)) to (minScale * ratio.pow(2.0 / 3))
    }

    /** JSON 字符串转义：引号、反斜杠与控制字符（点位名、id 都可能带） */
    internal fun escape(s: String): String {
        val out = StringBuilder(s.length + 8)
        for (ch in s) {
            when {
                ch == '"' -> out.append("\\\"")
                ch == '\\' -> out.append("\\\\")
                ch < ' ' -> out.append("\\u").append(ch.code.toString(16).padStart(4, '0'))
                else -> out.append(ch)
            }
        }
        return out.toString()
    }
}
