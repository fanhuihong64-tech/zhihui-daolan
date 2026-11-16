package com.zhijing.terminal.guide.map

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.MarkerInput
import com.zhijing.core.content.MarkerPlanner
import com.zhijing.terminal.R
import com.zhijing.terminal.media.ImageStore
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.guide.reducedMotion
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjMono
import com.zhijing.terminal.ui.theme.ZjObject
import java.io.File
import kotlin.math.roundToInt

/** 地图叠加层的固定色（标记在任何主题下都不变色，终端体验设计 §5.2 / §10.2） */
object MapInk {
    val plate = Color(0xFF1F1B16) // 墨黑
    val selected = Color(0xFFC0462C) // 朱砂：选中的点位
    /**
     * 临时关闭的点位：标记变灰（详情里写明原因）。颜色取 :core 的设计令牌
     * [com.zhijing.core.design.TerminalTokens.Map.closedPlate]（#6E675C），不在这里写裸色值：
     * 对白字 5.6:1、对图标墨色 #F2EEE7 4.9:1，均 ≥ 4.5:1（R29；旧值 #8A94A0 对白只有约 3.08:1）。
     */
    val closed = com.zhijing.core.design.TerminalTokens.Map.closedPlate
    val here = Color(0xFFC0462C) // 朱砂：您在这里
    val hereHalo = Color(0x33C0462C)
    val stroke = Color.White
    val icon = Color(0xFFF2EEE7)
}

/** 图标 key → VectorDrawable（docs/assets/terminal-icons 生成的 21 枚） */
fun poiIcon(key: String): Int = when (key) {
    "ic_poi_scenic" -> R.drawable.ic_poi_scenic
    "ic_poi_exhibition" -> R.drawable.ic_poi_exhibition
    "ic_poi_memorial" -> R.drawable.ic_poi_memorial
    "ic_poi_visitor_center" -> R.drawable.ic_poi_visitor_center
    "ic_poi_ticket" -> R.drawable.ic_poi_ticket
    "ic_poi_toilet" -> R.drawable.ic_poi_toilet
    "ic_poi_toilet_accessible" -> R.drawable.ic_poi_toilet_accessible
    "ic_poi_nursery" -> R.drawable.ic_poi_nursery
    "ic_poi_parking" -> R.drawable.ic_poi_parking
    "ic_poi_bus" -> R.drawable.ic_poi_bus
    "ic_poi_entrance" -> R.drawable.ic_poi_entrance
    "ic_poi_food" -> R.drawable.ic_poi_food
    "ic_poi_shop" -> R.drawable.ic_poi_shop
    "ic_poi_medical" -> R.drawable.ic_poi_medical
    "ic_poi_rest" -> R.drawable.ic_poi_rest
    "ic_poi_viewpoint" -> R.drawable.ic_poi_viewpoint
    "ic_poi_photo" -> R.drawable.ic_poi_photo
    "ic_poi_charging" -> R.drawable.ic_poi_charging
    "ic_poi_water" -> R.drawable.ic_poi_water
    "ic_poi_info" -> R.drawable.ic_poi_info
    "ic_poi_accessible" -> R.drawable.ic_poi_accessible
    else -> R.drawable.ic_poi_scenic
}

/**
 * 点位图标：项目上传了这个图标位的（内容包 icons 的终端位图）就用它，否则用内置墨白线性图标。
 * 调用方照旧用 ColorFilter.tint 着色：位图按单色剪影上色，和内置图标同一种颜色，换图不会跳出墨白风格。
 * 大图按全 App 同一套采样（[ImageStore]，长边不超过 256）解码并缓存；读不了就用内置图标。
 */
@Composable
fun poiIconPainter(iconKey: String, custom: File?): Painter {
    val bitmap = remember(custom?.path) { custom?.let(::decodeIcon) }
    return if (bitmap != null) remember(bitmap) { BitmapPainter(bitmap) } else painterResource(poiIcon(iconKey))
}

/** 地图图标解码的上限像素（底板上只画 54%，再大只是占内存） */
internal const val MAP_ICON_MAX_EDGE = 256

private fun decodeIcon(file: File) = runCatching {
    ImageStore.loadShrunk(file, MAP_ICON_MAX_EDGE)?.asImageBitmap()
}.getOrNull()

/** 名称牌宽度估算（设计单位）：中日韩字 1 em、其余 0.6 em，字号 30，左右内边距 20 */
fun labelWidth(text: String, fontScale: Float): Float =
    (text.sumOf { (if (it.code > 0x2E80) 1.0 else 0.6) * 30 } * fontScale + 40).toFloat()

/** 标记底板：圆角方底 + 白描边 + 白色下尖角（尖端指向确切位置） */
@Composable
fun MarkerPlate(
    iconKey: String,
    size: Dp,
    color: Color,
    modifier: Modifier = Modifier,
    count: Int = 1,
    customIcon: File? = null,
) {
    val stroke = if (size > 60.dp) 4.dp else 3.dp
    Box(modifier.size(size, size + MarkerPlanner.TIP.dp), contentAlignment = Alignment.TopCenter) {
        Canvas(Modifier.matchParentSize()) {
            val w = this.size.width
            val plateH = w
            val tip = MarkerPlanner.TIP.dp.toPx()
            val path = Path().apply {
                moveTo(w / 2 - tip, plateH - 2)
                lineTo(w / 2, plateH + tip)
                lineTo(w / 2 + tip, plateH - 2)
                close()
            }
            drawPath(path, MapInk.stroke)
        }
        if (count > 1) {
            Box(
                Modifier
                    .size(size)
                    .clip(CircleShape)
                    .background(MapInk.stroke)
                    .padding(stroke)
                    .clip(CircleShape)
                    .background(color),
                contentAlignment = Alignment.Center,
            ) { Txt(count.toString(), TerminalType.item.copy(fontFamily = ZjMono), MapInk.icon) }
        } else {
            val outer = RoundedCornerShape(if (size > 60.dp) ZjObject.card else ZjObject.grip)
            Box(
                Modifier
                    .size(size)
                    .clip(outer)
                    .background(MapInk.stroke)
                    .padding(stroke)
                    .clip(RoundedCornerShape(if (size > 60.dp) ZjObject.grip else ZjObject.control))
                    .background(color),
                contentAlignment = Alignment.Center,
            ) {
                Image(
                    painter = poiIconPainter(iconKey, customIcon),
                    contentDescription = null,
                    colorFilter = ColorFilter.tint(MapInk.icon),
                    modifier = Modifier.size(size * 0.54f),
                )
            }
        }
    }
}

/** 名称牌：黛蓝底（选中时石青）+ 白描边，30 字 */
@Composable
fun NamePlate(text: String, color: Color, modifier: Modifier = Modifier) {
    Box(
        modifier
            .clip(RoundedCornerShape(ZjObject.grip))
            .background(MapInk.stroke)
            .padding(2.dp)
            .clip(RoundedCornerShape(ZjObject.control))
            .background(color)
            .padding(horizontal = 18.dp, vertical = 6.dp),
    ) { Txt(text, TerminalType.body.copy(lineHeight = TerminalType.body.fontSize * 1.3f), MapInk.stroke, maxLines = 1) }
}

/**
 * 「您在这里」：朱砂实心圆 40 + 白描边 6 + 浅朱砂外圈 88 + 下方朱砂名称牌（每屏唯一，永远在最上层）。
 * 外圈 2 s 呼吸一次（[ZjObject.hereBreathMs]，全系统唯一允许的循环动效）；系统减弱动效时保持静止。
 */
@Composable
fun YouAreHere(label: String, modifier: Modifier = Modifier) {
    val reduced = reducedMotion()
    val phase = if (reduced) {
        0f
    } else {
        val t = rememberInfiniteTransition(label = "you-are-here")
        val v by t.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(ZjObject.hereBreathMs, easing = ZjObject.ease), RepeatMode.Reverse),
            label = "here-breath",
        )
        v
    }
    Column(modifier.semantics { contentDescription = label }, horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(88.dp), contentAlignment = Alignment.Center) {
            Canvas(Modifier.matchParentSize()) {
                val halo = 44.dp.toPx()
                drawCircle(
                    MapInk.hereHalo.copy(alpha = 0.13f + 0.12f * phase),
                    radius = halo * (1f + 0.22f * phase),
                )
                drawCircle(MapInk.stroke, radius = 20.dp.toPx() + 6.dp.toPx())
                drawCircle(MapInk.here, radius = 20.dp.toPx())
            }
        }
        Box(
            Modifier
                .offset(y = (-6).dp)
                .clip(RoundedCornerShape(ZjObject.control))
                .background(MapInk.stroke)
                .padding(2.dp)
                .clip(RoundedCornerShape(ZjObject.tag))
                .background(MapInk.here)
                .padding(horizontal = 14.dp, vertical = 4.dp),
        ) { Txt(label, TerminalType.label, MapInk.stroke, maxLines = 1) }
    }
}

/**
 * 导航终点：朱砂实心圆点 + 细环（「终点圆点 + 细环」记号），与点位底板明显不同——
 * 形状自己说明「这是要去的地方」，不靠文字。中心对准目的地锚点。
 */
@Composable
fun DestinationMark(modifier: Modifier = Modifier) {
    // 72×96：圆环在上半部，底部 12dp 白尖角对准锚点（与选中底板的锚点一致），不压底图印字
    Box(modifier.size(width = 72.dp, height = 96.dp)) {
        Canvas(Modifier.matchParentSize()) {
            val u = 1.dp.toPx()
            val cx = size.width / 2
            val cy = 36 * u
            val tip = Path().apply {
                moveTo(cx - 12 * u, 80 * u)
                lineTo(cx, 96 * u)
                lineTo(cx + 12 * u, 80 * u)
                close()
            }
            drawPath(tip, MapInk.stroke)
            drawCircle(MapInk.stroke, radius = 30 * u, center = Offset(cx, cy))
            drawCircle(MapInk.here, radius = 26 * u, center = Offset(cx, cy), style = Stroke(3 * u))
            drawCircle(MapInk.here, radius = 14 * u, center = Offset(cx, cy))
        }
    }
}

/** 在 (x, y) 像素处放一个内容，内容的 (anchorX, anchorY)（0–1）对准该点 */
@Composable
private fun Anchored(x: Float, y: Float, anchorX: Float, anchorY: Float, content: @Composable () -> Unit) {
    Layout(content = content, modifier = Modifier.wrapContentSize(unbounded = true)) { measurables, _ ->
        val p = measurables.first().measure(Constraints())
        layout(0, 0) { p.place((x - p.width * anchorX).roundToInt(), (y - p.height * anchorY).roundToInt()) }
    }
}

/**
 * 点位与「您在这里」叠加层。两种分工（见 MapEngine.drawsMarkers）：
 * - GL 引擎（正式渲染器 MapLibreEngine）：标记画在 GL 符号层里与底图同场景（零漂移），本函数
 *   只把当前标记数据写进 LocalMarkerFeed 就返回，不画任何 Compose 内容；
 * - 后备渲染器（TileMapEngine，无 GL）：走下面原有的 Compose 画法——按相机投影到屏幕，经
 *   [MarkerPlanner] 分级显示、碰撞避让、同类聚合后再画；点按标记选中、点按聚合标记放大一级。
 */
@Composable
fun MarkerLayer(
    content: GuideContent,
    camera: MapCamera,
    lang: String,
    hereLabel: String,
    categoryKey: String?,
    selectedId: String?,
    onSelect: (String) -> Unit,
    showPois: Boolean = true,
    /** 导航终点：画「终点圆点 + 细环」，与普通选中点位的底板分开 */
    destinationId: String? = null,
) {
    val density = LocalDensity.current
    val d = density.density
    val fontScale = density.fontScale
    val viewW = (camera.viewWidth / d).toFloat()
    val viewH = (camera.viewHeight / d).toFloat()
    // 地图上浮着的控件（右下按钮列、多空间切换条、左上北向标、左下提示）占的矩形：
    // 标记与名称牌都让开，取景边距（MapPane）也读同一组位置，不会出现「按钮换了位置、避让还停在旧值」
    val chrome = chromeBoxes(
        viewW,
        viewH,
        LocalTerminalMetrics.current.layout.isPortraitFamily,
        if (content.multiSpace) content.spaces.size else 0,
        content.here == null,
    )
    if (LocalMapEngine.current.drawsMarkers) {
        val feed = LocalMarkerFeed.current
        val glItems = if (!showPois) emptyList() else content.pois
            .filter { content.inCategory(it, categoryKey) || it.id == selectedId }
            .filter { poi ->
                if (poi.id == selectedId) return@filter true
                val sx = (camera.screenX(poi.x) / d).toFloat()
                val sy = (camera.screenY(poi.y) / d).toFloat()
                val lw = labelWidth(content.title(poi, lang).text, fontScale)
                !hitsChrome(sx, sy, lw, viewW, chrome)
            }
            .map { poi ->
                MarkerItem(
                    id = poi.id,
                    x = poi.x,
                    y = poi.y,
                    iconKey = poi.iconKey,
                    customIcon = content.customIcon(poi.iconKey),
                    title = content.title(poi, lang).text,
                    closed = poi.closed == true,
                    selected = poi.id == selectedId,
                    destination = poi.id == destinationId,
                    level = poi.displayLevel.toDisplayLevel(),
                    labelPrinted = poi.labelPrinted,
                    priority = when {
                        poi.id == selectedId -> 100
                        categoryKey != null -> 10
                        else -> 0
                    },
                    group = content.categoryOf(poi)?.key,
                )
            }
        SideEffect {
            feed.data = MarkerData(glItems, content.here, hereLabel)
            feed.onSelect = onSelect
        }
        return
    }
    val tier = MarkerPlanner.tier(camera.scale, camera.minScale, camera.maxScale)
    val here = content.here
    val obstacles = remember(here, camera.cx, camera.cy, camera.scale, viewW, viewH, content.multiSpace) {
        val boxes = chrome.toMutableList()
        if (here != null) {
            val hx = (camera.screenX(here.first) / d).toFloat()
            val hy = (camera.screenY(here.second) / d).toFloat()
            boxes += floatArrayOf(hx - 44, hy - 44, hx + 44, hy + 80)
        }
        boxes
    }
    val placed = if (!showPois) emptyList() else MarkerPlanner.plan(
        content.pois.filter { content.inCategory(it, categoryKey) || it.id == selectedId }.map {
            val title = content.title(it, lang).text
            MarkerInput(
                id = it.id,
                x = (camera.screenX(it.x) / d).toFloat(),
                y = (camera.screenY(it.y) / d).toFloat(),
                priority = when {
                    it.id == selectedId -> 100
                    categoryKey != null -> 10
                    else -> 0
                },
                group = content.categoryOf(it)?.key,
                level = it.displayLevel.toDisplayLevel(),
                labelPrinted = it.labelPrinted,
                selected = it.id == selectedId,
                labelWidth = labelWidth(title, fontScale),
            )
        },
        tier,
        viewW,
        viewH,
        obstacles,
    )
    Box(Modifier.fillMaxSize()) {
        for (m in placed.sortedBy { it.selected }) {
            val poi = content.pois.first { it.id == m.id }
            val size = if (m.selected) MarkerPlanner.MARKER_SELECTED else MarkerPlanner.MARKER
            val px = m.x * d
            val py = m.y * d
            val title = content.title(poi, lang).text
            if (poi.id == destinationId) {
                // 导航终点：终点圆点 + 细环，居中压在目的地锚点上；不画点位底板
                // 记号整体上移一个身位，底部小尖角仍指向目的地锚点，避免圆环压住底图印字
                Anchored(px, py, 0.5f, 1f) {
                    DestinationMark(
                        Modifier.semantics { contentDescription = title },
                    )
                }
            } else {
                Anchored(px, py, 0f, 1f) {
                    Row(
                        Modifier.offset(x = -(size / 2).dp),
                        verticalAlignment = Alignment.Top,
                    ) {
                        MarkerPlate(
                            iconKey = poi.iconKey,
                            customIcon = content.customIcon(poi.iconKey),
                            size = size.dp,
                            color = when {
                                m.selected -> MapInk.selected
                                poi.closed == true -> MapInk.closed
                                else -> MapInk.plate
                            },
                            count = m.count,
                            modifier = Modifier
                                .clickable(remember { MutableInteractionSource() }, null, role = Role.Button) {
                                    if (m.count > 1) camera.moveTo(poi.x, poi.y, camera.scale * 2) else onSelect(m.id)
                                }
                                .semantics { contentDescription = title },
                        )
                    }
                }
            }
            if (m.showLabel) {
                // 名称牌按规划好的左上角画：右侧放不下时规划器已把它翻到左边 / 往里挪，整块都不会被裁
                Anchored(m.labelX * d, m.labelY * d, 0f, 0f) {
                    NamePlate(
                        title,
                        when {
                            m.selected -> MapInk.selected
                            poi.closed == true -> MapInk.closed
                            else -> MapInk.plate
                        },
                    )
                }
            }
        }
        if (here != null) {
            Anchored((camera.screenX(here.first)).toFloat(), (camera.screenY(here.second)).toFloat(), 0.5f, 44f / 132f) {
                YouAreHere(hereLabel, Modifier.requiredSize(width = 320.dp, height = 132.dp))
            }
        }
    }
}

/**
 * 地图上浮层控件占的矩形（设计单位）：右下按钮列、多空间切换条、左上北向标、左下的无位置提示。
 * 标记避让与取景边距都从这里取；同一份位置算两处，改布局不会漏改一处。
 */
fun chromeBoxes(viewW: Float, viewH: Float, portrait: Boolean, spaceCount: Int, noHereHint: Boolean): List<FloatArray> {
    val boxes = mutableListOf(
        // 右下按钮列
        floatArrayOf(
            viewW - MapChrome.MARGIN - MapChrome.BUTTON,
            viewH - MapChrome.MARGIN - MapChrome.DOCK_HEIGHT,
            viewW - MapChrome.MARGIN,
            viewH - MapChrome.MARGIN,
        ),
        // 左上北向标（图标 36 + 文字 + 内边距）
        floatArrayOf(MapChrome.MARGIN, MapChrome.MARGIN, MapChrome.MARGIN + 130, MapChrome.MARGIN + 116),
    )
    if (spaceCount > 1) boxes += MapChrome.spaceRailRect(viewW, viewH, portrait, spaceCount)
    if (noHereHint) {
        // 无位置提示贴底：多空间时切换条在左下，提示条叠在它上面
        val lift = if (portrait && spaceCount > 1) MapChrome.spaceRailHeight(minOf(spaceCount, MapChrome.SPACE_RAIL_MAX)) + MapChrome.SPACE_RAIL_GAP else 0f
        boxes += floatArrayOf(MapChrome.MARGIN, viewH - MapChrome.MARGIN - lift - 84, MapChrome.MARGIN + 330, viewH - MapChrome.MARGIN - lift)
    }
    return boxes
}

/** 标记底板（含下尖角）是否压到某个浮层控件：按未选中尺寸算，宁可多让一点 */
private fun insideChrome(x: Float, y: Float, box: FloatArray): Boolean {
    val half = MarkerPlanner.MARKER / 2
    return x + half > box[0] && x - half < box[2] && y > box[1] && y - MarkerPlanner.MARKER - MarkerPlanner.TIP < box[3]
}

/**
 * GL 标记是否会被浮层控件盖住：底板本身、或它的名称牌（右侧放不下时算左侧，与 [MarkerPlanner] 同一套规则）
 * 压到任何一个控件矩形时这一帧就不摆放，等镜头挪开再出现；选中的那一个不在这里挡（相机取景已把它留在安全区）。
 */
private fun hitsChrome(x: Float, y: Float, labelWidth: Float, viewW: Float, chrome: List<FloatArray>): Boolean {
    if (chrome.any { insideChrome(x, y, it) }) return true
    if (labelWidth <= 0f) return false
    val size = MarkerPlanner.MARKER
    val top = y - size + (size - MarkerPlanner.LABEL_HEIGHT) / 2
    val right = x + size / 2 + MarkerPlanner.LABEL_GAP
    val left = x - size / 2 - MarkerPlanner.LABEL_GAP - labelWidth
    val box = if (right + labelWidth > viewW - MarkerPlanner.LABEL_EDGE) left else right
    val l = floatArrayOf(
        box.coerceAtLeast(MarkerPlanner.LABEL_EDGE),
        top.coerceAtLeast(MarkerPlanner.LABEL_EDGE),
        box.coerceAtLeast(MarkerPlanner.LABEL_EDGE) + labelWidth,
        top.coerceAtLeast(MarkerPlanner.LABEL_EDGE) + MarkerPlanner.LABEL_HEIGHT,
    )
    return chrome.any { l[0] < it[2] && it[0] < l[2] && l[1] < it[3] && it[1] < l[3] }
}
