package com.zhijing.terminal.guide.map

import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.zhijing.core.content.DisplayLevel
import com.zhijing.core.generated.pkg.PackageDisplayLevel
import com.zhijing.core.map.MarkerGeoInput
import java.io.File

/**
 * GL 标记的数据通道（第七件·终端地图）：MarkerLayer（数据在导览状态里）把当前要画的标记算好写进
 * [MarkerFeed]，MapLibreEngine 从 feed 读、同步进 GL 源与样式图片；后备渲染器（TileMapEngine）不读
 * feed，仍由 MarkerLayer 自己用 Compose 画（见 MapEngine.drawsMarkers）。
 *
 * feed 实例由 MapPane / AttractScreen 各自 remember 并经 [LocalMarkerFeed] 同时提供给引擎与
 * MarkerLayer（与 LocalRouteLine 同一种传法）；[MarkerFeed.data] 是快照状态，引擎用
 * LaunchedEffect 订阅它做增量同步；[MarkerFeed.onSelect] 是普通回调引用（不进 data 的相等性，
 * 避免每次重组都触发 GL 同步）。
 */

/** 一个标记的全部绘制输入：底图原始像素坐标 + 当前语种的名称 + 状态（投影与分档在 GL 里做） */
data class MarkerItem(
    val id: String,
    val x: Double,
    val y: Double,
    val iconKey: String,
    /** 项目自定义图标（内容包位图）；null 用内置线性图标 */
    val customIcon: File?,
    val title: String,
    val closed: Boolean,
    val selected: Boolean,
    /** 导航终点：用「终点圆点 + 细环」而不是选中底板（形态区分「要去的地方」与「正在看的点位」） */
    val destination: Boolean = false,
    val level: DisplayLevel,
    val labelPrinted: Boolean,
    /** 与 MarkerPlanner 同义：选中 100、当前分类 10、其他 0 */
    val priority: Int,
    /** 类别 key：FAR 档预聚合只聚同类（R6），与后备路径 MarkerInput.group 同源 */
    val group: String?,
)

/** 一帧完整的标记数据（data class 相等性决定引擎是否需要重新同步 GL） */
data class MarkerData(
    val items: List<MarkerItem>,
    /** 「您在这里」（底图像素）；设备位没标位置时为 null */
    val here: Pair<Double, Double>?,
    val hereLabel: String,
)

class MarkerFeed {
    var data by mutableStateOf<MarkerData?>(null)
    var onSelect: (String) -> Unit = {}
}

val LocalMarkerFeed = compositionLocalOf { MarkerFeed() }

fun PackageDisplayLevel.toDisplayLevel(): DisplayLevel = when (this) {
    PackageDisplayLevel.FAR -> DisplayLevel.FAR
    PackageDisplayLevel.MID -> DisplayLevel.MID
    PackageDisplayLevel.NEAR -> DisplayLevel.NEAR
}

fun MarkerItem.toGeoInput(): MarkerGeoInput = MarkerGeoInput(
    id = id,
    x = x,
    y = y,
    level = level,
    selected = selected,
    destination = destination,
    closed = closed,
    priority = priority,
    title = title,
    labelPrinted = labelPrinted,
    group = group,
)
