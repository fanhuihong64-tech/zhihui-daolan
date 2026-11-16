package com.zhijing.terminal.lab.scroll

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.guide.reducedMotion
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.ZjSans

/**
 * 三期样板①：地图像一件实物。
 *
 * 一张长卷摊在暖白桌面上：从中线展开（[ScrollPaper]）、点位一块块立起来（[ScrollBoard]）、
 * 毛笔沿路线写出来（[BrushInk]）、终点盖一枚朱砂印（[CinnabarSeal]）。
 *
 * 不接正式入口：没有任何菜单、路由或业务数据；画面是 [progress] 的纯函数，方便截序列帧。
 *
 * @param progress 播放头 0..1；[only] 为 null 时驱动全部四段
 * @param only 只预览某一段：这一段读 [progress]（0..1，段内进度），在它之前的段取终态、之后的段取 0
 * @param selectedId 受控选中点位；为 null 时自己记选中
 * @param showNames 无字测试用：连牌面首字与全名一起遮掉，只剩形状
 * @param reducedMotion 减少动效：直接跳到终态
 * @param lowTier 低档：关纸纹与飞白（[ScrollMapTimeline.durationMs] 同时把播放缩到 300ms）
 */
@Composable
fun ScrollMapSample(
    scene: ScrollMapScene,
    modifier: Modifier = Modifier,
    progress: Float = 1f,
    only: ScrollMapStage? = null,
    selectedId: String? = null,
    onSelect: (String) -> Unit = {},
    showNames: Boolean = true,
    reducedMotion: Boolean = false,
    lowTier: Boolean = false,
) {
    val colors = LocalTerminalColors.current
    val metrics = LocalTerminalMetrics.current
    val density = LocalDensity.current
    var picked by remember(scene) { mutableStateOf<String?>(null) }
    val selected = selectedId ?: picked
    val at = if (reducedMotion) 1f else progress.coerceIn(0f, 1f)

    BoxWithConstraints(modifier.fillMaxSize().background(colors.surfaceRaised)) {
        val width = with(density) { maxWidth.toPx() }
        val height = with(density) { maxHeight.toPx() }
        val portrait = height > width
        val edge = with(density) { metrics.scaled(TerminalTokens.Safe.edge).toPx() }
        val frame = remember(width, height, scene.aspect, edge, portrait) {
            ScrollMapFrame.fit(width, height, scene.aspect, edge, portrait)
        }
        val grain = rememberPaperGrainPath(frame.paper, lowTier)
        val contours = rememberContourPath(frame.map, lowTier)

        val unrollValue = stageValue(ScrollMapStage.UNROLL, at, progress, only, reducedMotion)
        val boardValue = stageValue(ScrollMapStage.BOARDS, at, progress, only, reducedMotion)
        val brushValue = stageValue(ScrollMapStage.BRUSH, at, progress, only, reducedMotion)
        val sealValue = stageValue(ScrollMapStage.SEAL, at, progress, only, reducedMotion)

        val reveal = ScrollMapTimeline.unroll(unrollValue)
        val sealSize = with(density) { (frame.paper.width * 0.11f).coerceIn(96.dp.toPx(), 168.dp.toPx()) }
        val glyph = rememberSealGlyph(sealSize, colors.surfacePage)
        val boardScale = (frame.map.width / 1_100f).coerceIn(1f, 1.45f)
        val plateHalf = with(density) { 96.dp.toPx() } * boardScale
        val plateHeight = with(density) { 96.dp.toPx() } * boardScale

        Canvas(Modifier.fillMaxSize()) {
            drawScrollPaper(frame, reveal, colors, grain, contours) {
                drawMapInk(frame, scene, colors)
            }
            drawBrushRoute(frame, scene.route, brushValue, colors, lowTier)
            if (sealValue > 0f) {
                drawCinnabarSeal(
                    center = sealCenter(frame, scene.destination, sealSize, plateHalf, plateHeight),
                    sizePx = sealSize,
                    stageProgress = sealValue,
                    glyph = glyph,
                    colors = colors,
                )
            }
        }
        scene.points.forEachIndexed { index, point ->
            val rise = if (reducedMotion) 1f else ScrollMapTimeline.board(boardValue, index, scene.points.size)
            if (rise > 0f) {
                ScrollBoard(
                    point = point,
                    anchor = frame.at(point),
                    rise = rise,
                    selected = point.id == selected,
                    showNames = showNames,
                    scale = boardScale,
                    onSelect = {
                        if (selectedId == null) picked = if (picked == point.id) null else point.id
                        onSelect(point.id)
                    },
                )
            }
        }

        // 「您在这里」画在牌与笔之上，细环不会被牌影吃掉
        if (reveal > 0.98f) {
            Canvas(Modifier.fillMaxSize()) {
                drawHereMarker(frame.at(scene.route.first()), colors)
            }
        }
    }
}

/**
 * 自动播一遍的壳：进页面从头放到终态；系统「移除动画」开着就停在终态，低档整段 300ms。
 * 样板页没有入口，Hark 验收时用测试或调试入口调用它即可。
 */
@Composable
fun ScrollMapPlayback(
    scene: ScrollMapScene,
    modifier: Modifier = Modifier,
    showNames: Boolean = true,
    lowTier: Boolean = false,
) {
    val reduced = reducedMotion()
    val duration = ScrollMapTimeline.durationMs(reduced, lowTier)
    val head = remember(scene, duration) { Animatable(if (duration == 0) 1f else 0f) }
    LaunchedEffect(scene, duration) {
        head.snapTo(if (duration == 0) 1f else 0f)
        if (duration > 0) head.animateTo(1f, tween(duration, easing = LinearEasing))
    }
    var selected by remember(scene) { mutableStateOf<String?>(null) }
    ScrollMapSample(
        scene = scene,
        modifier = modifier,
        progress = head.value,
        selectedId = selected,
        onSelect = { selected = it },
        showNames = showNames,
        reducedMotion = reduced,
        lowTier = lowTier,
    )
}

/** 全局播放头 → 某段进度；[only] 模式下进度就是段内进度，前面的段取终态、后面的段取 0 */
private fun stageValue(
    stage: ScrollMapStage,
    playhead: Float,
    progress: Float,
    only: ScrollMapStage?,
    reducedMotion: Boolean,
): Float {
    if (only == null) return ScrollMapTimeline.local(playhead, stage)
    if (reducedMotion) return 1f
    return when {
        stage == only -> progress.coerceIn(0f, 1f)
        stage.ordinal < only.ordinal -> 1f
        else -> 0f
    }
}

@Composable
private fun rememberSealGlyph(sizePx: Float, color: Color): TextLayoutResult {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val sp = with(density) { (sizePx * 0.56f).toSp() }
    return remember(measurer, sizePx, color) {
        measurer.measure(
            text = AnnotatedString("到"),
            style = TextStyle(
                fontFamily = ZjSans,
                fontWeight = FontWeight.Medium,
                fontSize = sp,
                color = color,
            ),
        )
    }
}
