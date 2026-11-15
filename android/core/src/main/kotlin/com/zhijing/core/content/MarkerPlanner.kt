package com.zhijing.core.content

import kotlin.math.hypot
import kotlin.math.ln

/** 分级显示的三档（终端体验设计 §5.1） */
enum class ZoomTier { FAR, MID, NEAR }

/** 点位最远可见档 */
enum class DisplayLevel { FAR, MID, NEAR }

/** 一个待摆放的标记：屏幕坐标（设计单位）、优先级与显示规则 */
data class MarkerInput(
    val id: String,
    val x: Float,
    val y: Float,
    /** 越大越优先：选中 > 导航目的地 > 当前分类 > 其他（您在这里作为障碍物另传） */
    val priority: Int,
    val group: String?,
    val level: DisplayLevel,
    val labelPrinted: Boolean,
    val selected: Boolean,
    /** 名称牌宽度（设计单位，按当前字号估算）；0 表示没有名称 */
    val labelWidth: Float,
)

data class PlacedMarker(
    val id: String,
    val x: Float,
    val y: Float,
    val selected: Boolean,
    /** 聚合了几个点位（1 = 单个） */
    val count: Int,
    val memberIds: List<String>,
    val showLabel: Boolean,
    /** 名称牌左上角（设计单位）：靠边时已翻到另一侧或往里挪，保证整块在可视区内 */
    val labelX: Float = 0f,
    val labelY: Float = 0f,
)

/**
 * 标记摆放：分级显示 + 碰撞避让 + 同类聚合（终端体验设计 §5.1、§9.3），保证任何时刻屏上没有互相压住的标记。
 *
 * 为什么不在 MapLibre 符号层里做：v1 的名称牌要中文字形（glyph PBF 随 M2 I3 才有），而终端上一屏点位通常几十个，
 * 这里 O(n²) 的贪心摆放在主线程只需亚毫秒；规则与后台预览一致，glyph 上线后再迁到 symbol-sort-key。
 */
object MarkerPlanner {
    const val MARKER = 56f
    const val MARKER_SELECTED = 80f
    const val TIP = 12f
    const val CLUSTER_DISTANCE = 72f
    const val LABEL_HEIGHT = 52f
    const val LABEL_GAP = 12f

    /** 名称牌离可视区边缘的最小距离（设计单位）：靠边时也不贴边被裁 */
    const val LABEL_EDGE = 8f

    /** 按当前缩放在 [min, max] 之间的位置分三档 */
    fun tier(scale: Double, minScale: Double, maxScale: Double): ZoomTier {
        if (maxScale <= minScale) return ZoomTier.MID
        val t = (ln(scale) - ln(minScale)) / (ln(maxScale) - ln(minScale))
        return when {
            t < 1.0 / 3 -> ZoomTier.FAR
            t < 2.0 / 3 -> ZoomTier.MID
            else -> ZoomTier.NEAR
        }
    }

    fun visibleAt(level: DisplayLevel, tier: ZoomTier): Boolean = level.ordinal <= tier.ordinal

    private data class Box(val l: Float, val t: Float, val r: Float, val b: Float) {
        fun hits(o: Box) = l < o.r && o.l < r && t < o.b && o.t < b
    }

    private fun markerBox(x: Float, y: Float, size: Float) = Box(x - size / 2, y - size - TIP, x + size / 2, y)

    /**
     * @param obstacles 已占用的区域（您在这里标记与名称牌、地图按钮、空间切换条等浮层），任何标记都不压它们
     */
    fun plan(inputs: List<MarkerInput>, tier: ZoomTier, viewWidth: Float, viewHeight: Float, obstacles: List<FloatArray> = emptyList()): List<PlacedMarker> {
        val placed = mutableListOf<Triple<MarkerInput, Box, MutableList<String>>>()
        val blocked = obstacles.map { Box(it[0], it[1], it[2], it[3]) }.toMutableList()
        val labels = mutableListOf<Box>()
        val candidates = inputs
            .filter { it.selected || visibleAt(it.level, tier) }
            .filter { it.x in -MARKER..viewWidth + MARKER && it.y in -MARKER..viewHeight + MARKER * 2 }
            .sortedWith(compareByDescending<MarkerInput> { it.priority }.thenBy { it.id })
        for (m in candidates) {
            val box = markerBox(m.x, m.y, if (m.selected) MARKER_SELECTED else MARKER)
            val hit = placed.firstOrNull { it.second.hits(box) }
            if (hit != null) {
                val anchor = hit.first
                val sameGroup = m.group != null && m.group == anchor.group && !m.selected && !anchor.selected
                if (tier == ZoomTier.FAR && sameGroup && hypot(m.x - anchor.x, m.y - anchor.y) <= CLUSTER_DISTANCE * 2) hit.third += m.id
                continue
            }
            if (!m.selected && blocked.any { it.hits(box) }) continue
            placed += Triple(m, box, mutableListOf(m.id))
        }
        val result = mutableListOf<PlacedMarker>()
        for ((m, box, members) in placed) {
            // 底图上已印着名字的点位不再贴第二张名称牌（含选中 / 导航目的地）：名字只出现一次
            val wantsLabel = m.labelWidth > 0 && members.size == 1 && !m.labelPrinted &&
                (m.selected || tier != ZoomTier.FAR)
            if (!wantsLabel) {
                result += PlacedMarker(m.id, m.x, m.y, m.selected, members.size, members.toList(), false)
                continue
            }
            val size = box.r - box.l
            val top = box.t + (size - LABEL_HEIGHT) / 2
            // 先放点位右侧（与原来一致）；右边放不下就翻到左侧；两边都放不下时往里挪，但不许出可视区
            val gapRight = box.r + MarkerPlanner.LABEL_GAP
            val gapLeft = box.l - MarkerPlanner.LABEL_GAP - m.labelWidth
            val fitsRight = gapRight + m.labelWidth <= viewWidth - LABEL_EDGE
            val fitsLeft = gapLeft >= LABEL_EDGE
            val candidates = buildList {
                if (fitsRight) add(labelBox(gapRight, top, m.labelWidth, viewWidth, viewHeight))
                if (fitsLeft) add(labelBox(gapLeft, top, m.labelWidth, viewWidth, viewHeight))
            }
            fun free(l: Box) = placed.none { it.second !== box && it.second.hits(l) } &&
                labels.none { it.hits(l) } && blocked.none { it.hits(l) }
            val outward = if (box.r > viewWidth / 2) labelBox(gapLeft, top, m.labelWidth, viewWidth, viewHeight)
            else labelBox(gapRight, top, m.labelWidth, viewWidth, viewHeight)
            val chosen = when {
                candidates.isNotEmpty() && candidates.firstOrNull(::free) != null -> candidates.first(::free)
                // 选中的名牌永远挂牌：两份都压着东西时就近选一个（相机取景已让它落在安全区里）
                m.selected -> (candidates + outward).minByOrNull { c ->
                    (if (blocked.any { it.hits(c) }) 1 else 0) + (if (labels.any { it.hits(c) }) 1 else 0) +
                        (if (placed.any { it.second !== box && it.second.hits(c) }) 1 else 0)
                }
                // 名牌比可视区还宽：横竖放不下，往里挪到边缘（整块尽量可见）
                m.labelWidth + 2 * LABEL_EDGE > viewWidth -> outward
                else -> null
            }
            if (chosen == null) {
                result += PlacedMarker(m.id, m.x, m.y, m.selected, members.size, members.toList(), false)
                continue
            }
            labels += chosen
            result += PlacedMarker(m.id, m.x, m.y, m.selected, members.size, members.toList(), true, chosen.l, chosen.t)
        }
        return result
    }

    /** 名称牌框：左上角按需往里挪（不超出 [LABEL_EDGE] 与可视区另一边） */
    private fun labelBox(l: Float, t: Float, width: Float, viewWidth: Float, viewHeight: Float): Box {
        val loX = LABEL_EDGE
        val hiX = maxOf(loX, viewWidth - LABEL_EDGE - width)
        val loY = LABEL_EDGE
        val hiY = maxOf(loY, viewHeight - LABEL_EDGE - LABEL_HEIGHT)
        val x = l.coerceIn(loX, hiX)
        val y = t.coerceIn(loY, hiY)
        return Box(x, y, x + width, y + LABEL_HEIGHT)
    }
}
