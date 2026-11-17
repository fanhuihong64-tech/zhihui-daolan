package com.zhijing.terminal.standby

import android.os.SystemClock
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.RoutePlan
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.map.CameraView
import com.zhijing.terminal.guide.GuideStrings
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.guide.StandbyLogo
import com.zhijing.terminal.guide.StandbyNoticeBanner
import com.zhijing.terminal.guide.clock
import com.zhijing.terminal.guide.map.TileSource
import com.zhijing.terminal.guide.map.drawBasemap
import com.zhijing.terminal.lab.ambient.AmbientBackground
import com.zhijing.terminal.lab.ambient.AmbientQuality
import com.zhijing.terminal.lab.scroll.ScrollBoard
import com.zhijing.terminal.lab.scroll.ScrollMapFrame
import com.zhijing.terminal.lab.scroll.ScrollMapPoint
import com.zhijing.terminal.lab.scroll.drawBrushRoute
import com.zhijing.terminal.lab.scroll.drawHereMarker
import com.zhijing.terminal.lab.scroll.drawScrollPaper
import com.zhijing.terminal.lab.scroll.rememberContourPath
import com.zhijing.terminal.lab.scroll.rememberPaperGrainPath
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjMono
import kotlinx.coroutines.delay

/**
 * 待机长卷的画面数据：当前空间真实点位的立牌、真实路网算出的路线、底图上的「您在这里」。
 * 点位数 < 2 时返回 null——调用方退回「背景 + 项目名」，不编造点位。
 */
data class StandbyScene(
    val spaceName: String,
    val aspect: Float,
    val points: List<ScrollMapPoint>,
    val route: List<Offset>?,
    val here: Pair<Float, Float>?,
)

object StandbyScenePlanner {
    /** 待机画面最多立 7 块牌：远看分得清，又不把整张纸压满。 */
    const val MAX_BOARDS = 7

    fun of(content: GuideContent, lang: String): StandbyScene? {
        val stops = content.nearby().map { it.poi }.take(MAX_BOARDS)
        if (stops.size < 2) return null
        val basemap = content.basemap
        val w = basemap.width.toFloat().coerceAtLeast(1f)
        val h = basemap.height.toFloat().coerceAtLeast(1f)
        val points = stops.map { poi ->
            ScrollMapPoint(
                id = poi.id,
                name = content.title(poi, lang).text.takeIf { it.isNotBlank() } ?: poi.id,
                x = (poi.x / basemap.width).toFloat().coerceIn(0f, 1f),
                y = (poi.y / basemap.height).toFloat().coerceIn(0f, 1f),
            )
        }
        val plan = stops
            .filter { content.onNetwork(it) }
            .takeIf { it.size >= 2 }
            ?.let { content.plan(it, accessible = false) as? RoutePlan.Reachable }
        val route = plan?.legs
            ?.flatMap { it.path.points }
            ?.map { (x, y) ->
                Offset((x / basemap.width).toFloat().coerceIn(0f, 1f), (y / basemap.height).toFloat().coerceIn(0f, 1f))
            }
            ?.takeIf { it.size >= 2 }
        val here = content.here?.let { (x, y) ->
            ((x / basemap.width).toFloat().coerceIn(0f, 1f)) to ((y / basemap.height).toFloat().coerceIn(0f, 1f))
        }
        return StandbyScene(
            spaceName = content.space.names.firstOrNull()?.text.orEmpty(),
            aspect = (basemap.width.toFloat() / basemap.height.toFloat()).coerceAtLeast(0.2f),
            points = points,
            route = route,
            here = here,
        )
    }
}

/**
 * 待机画面本体：一张长卷摊在桌面上，纸上是项目真实底图与立牌，路线用毛笔写到终点。
 * 只是画面：牌不可点、不进焦点；触摸由宿主统一吃掉并回首页。
 *
 * [pan] 是 -1..1 的缓慢平移，[shift] 是 15 分钟一次的防烧屏位移；
 * 弱档 / 减少动效时调用方传 0，画面停在静态一帧。
 */
@Composable
fun StandbyScrollFrame(
    content: GuideContent,
    lang: String,
    lowTier: Boolean,
    showNames: Boolean,
    pan: Float,
    shift: StandbyShift,
    nowMs: Long,
    tier: TerminalPerfTier,
    modifier: Modifier = Modifier,
) {
    val scene = remember(content, lang) { StandbyScenePlanner.of(content, lang) }
    if (scene == null) {
        StandbyAmbientFallback(content, nowMs, tier, modifier)
        return
    }
    val colors = LocalTerminalColors.current
    val metrics = LocalTerminalMetrics.current
    val density = LocalDensity.current

    BoxWithConstraints(modifier.fillMaxSize().background(colors.surfaceRaised).clipToBounds()) {
        val width = with(density) { maxWidth.toPx() }
        val height = with(density) { maxHeight.toPx() }
        val portrait = height > width
        val edge = with(density) { metrics.scaled(TerminalTokens.Safe.edge).toPx() }
        val frame = remember(width, height, scene.aspect, edge, portrait) {
            ScrollMapFrame.fit(width, height, scene.aspect, edge, portrait)
        }
        val grain = rememberPaperGrainPath(frame.paper, lowTier)
        val contours = rememberContourPath(frame.map, lowTier)
        val source = remember(content.basemapFile) {
            runCatching { TileSource(content.basemap, content.basemapFile) }.getOrNull()
        }
        DisposableEffect(source) { onDispose { source?.close() } }
        val camera = remember(frame, content) { basemapCamera(frame, content) }
        val wash = colors.surfacePage.copy(alpha = 0.78f)
        val boardScale = (frame.map.width / 1_100f).coerceIn(1f, 1.45f)

        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer {
                    if (lowTier) {
                        scaleX = 1f
                        scaleY = 1f
                        translationX = 0f
                        translationY = 0f
                    } else {
                        scaleX = StandbyMotion.SCALE
                        scaleY = StandbyMotion.SCALE
                        translationX = (pan * StandbyMotion.SLOW_PAN_FRACTION + shift.x) * size.width
                        translationY = shift.y * size.height
                    }
                },
        ) {
            Canvas(Modifier.fillMaxSize()) {
                drawScrollPaper(frame, 1f, colors, grain, contours) {
                    if (source != null && camera != null) drawBasemapInto(frame, camera, source, wash)
                }
                scene.route?.let { drawBrushRoute(frame, it, 1f, colors, lowTier) }
                scene.here?.let { drawHereMarker(frame.at(it), colors) }
            }
            for (point in scene.points) {
                ScrollBoard(
                    point = point,
                    anchor = frame.at(point),
                    rise = 1f,
                    selected = false,
                    showNames = showNames,
                    onSelect = {},
                    scale = boardScale,
                    interactive = false,
                )
            }
        }
    }
}

/** 没有点位时的退路：一块会呼吸的纸面（仍然不可点），项目名由外层待机画面补。 */
@Composable
private fun StandbyAmbientFallback(content: GuideContent, nowMs: Long, tier: TerminalPerfTier, modifier: Modifier) {
    val minute = nowMs / 60_000
    val skew = remember(content, minute) { content.noticeSelection(nowMs).clockSkew }
    val params = remember(minute, skew) { HomeAmbientPolicy.paramsAt(minute, skew) }
    val quality = if (tier == TerminalPerfTier.LOW) AmbientQuality.LOW else AmbientQuality.HIGH
    AmbientBackground(
        timeOfDay = params.timeOfDay,
        season = params.season,
        quality = quality,
        reduceMotion = true,
        drift = false,
        modifier = modifier.fillMaxSize(),
    )
}

/**
 * 待机画面：长卷 / 退路背景 + 项目 Logo、右上时钟、底部项目名与「触摸屏幕开始导览」。
 * 触摸与淡出由宿主 [com.zhijing.terminal.guide.GuideHost] 的唤醒闸门统一处理。
 *
 * [frameTimeMs] 只给截图测试固定帧；为 null 时自己走慢速平移与 15 分钟一次的防烧屏换位。
 */
@Composable
fun StandbyScrollScreen(
    content: GuideContent,
    nowMs: Long,
    tier: TerminalPerfTier,
    reduceMotion: Boolean,
    dark: Boolean,
    showNames: Boolean = true,
    frameTimeMs: Long? = null,
    modifier: Modifier = Modifier,
) {
    val colors = LocalTerminalColors.current
    val metrics = LocalTerminalMetrics.current
    val lang = content.uiDefaultLanguage
    val lowTier = tier == TerminalPerfTier.LOW
    val still = lowTier || reduceMotion

    var elapsed by remember { mutableLongStateOf(frameTimeMs ?: 0L) }
    if (frameTimeMs == null && !still) {
        LaunchedEffect(Unit) {
            val start = SystemClock.elapsedRealtime()
            while (true) {
                delay(1_000)
                elapsed = SystemClock.elapsedRealtime() - start
            }
        }
    }

    val pan = when {
        still -> 0f
        frameTimeMs != null -> StandbyMotion.panAt(frameTimeMs)
        else -> {
            val t = rememberInfiniteTransition(label = "standby-pan")
            val phase by t.animateFloat(
                initialValue = -1f,
                targetValue = 1f,
                animationSpec = infiniteRepeatable(
                    animation = tween((StandbyMotion.SLOW_PAN_PERIOD_MS / 2).toInt(), easing = LinearEasing),
                    repeatMode = RepeatMode.Reverse,
                ),
                label = "pan",
            )
            phase
        }
    }
    val target = if (still) StandbyShift.Zero else StandbyMotion.shiftAt(frameTimeMs ?: elapsed)
    val shiftX by animateFloatAsState(
        targetValue = target.x,
        animationSpec = tween(StandbyMotion.BURN_IN_TWEEN_MS, easing = LinearEasing),
        label = "standby-shift-x",
    )
    val shiftY by animateFloatAsState(
        targetValue = target.y,
        animationSpec = tween(StandbyMotion.BURN_IN_TWEEN_MS, easing = LinearEasing),
        label = "standby-shift-y",
    )
    val shift = if (still) StandbyShift.Zero else StandbyShift(shiftX, shiftY)

    Box(Modifier.fillMaxSize().background(colors.surfacePage).then(modifier)) {
        StandbyScrollFrame(
            content = content,
            lang = lang,
            lowTier = lowTier,
            showNames = showNames,
            pan = pan,
            shift = shift,
            nowMs = nowMs,
            tier = tier,
            modifier = Modifier.fillMaxSize(),
        )
        content.brandLogoFile(dark, topbar = false)?.let { logo ->
            StandbyLogo(
                logo,
                Modifier
                    .align(Alignment.TopStart)
                    .padding(metrics.edge)
                    .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
                    .background(colors.surfacePage)
                    .padding(horizontal = 24.dp, vertical = 12.dp),
            )
        }
        Txt(
            clock(nowMs, content.manifest.timeZone),
            TerminalType.display.copy(fontFamily = ZjMono),
            colors.textPrimary,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(metrics.edge)
                .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
                .background(colors.surfacePage)
                .padding(horizontal = 32.dp, vertical = 12.dp),
        )
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .background(colors.surfacePage)
                .padding(horizontal = 64.dp, vertical = 40.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            StandbyNoticeBanner(content, nowMs, lang)
            Txt(content.projectName(lang), TerminalType.title, colors.textPrimary, maxLines = 2)
            content.welcome(lang)?.let { Txt(it, TerminalType.body, colors.textSecondary, maxLines = 1) }
            Txt(GuideStrings.of(lang).touchToStart, TerminalType.label, colors.textMuted)
        }
    }
}

/**
 * 把底图铺满卷轴里的地图区：横屏直接铺，竖屏转 -90° 让长边顺着屏幕高度（与 [ScrollMapFrame.at] 的
 * 旋转方向一致，牌脚才落在地图上的正确位置）。相机按「底图正好铺满地图区」摆，不做二次取景。
 */
private fun DrawScope.drawBasemapInto(
    frame: ScrollMapFrame,
    camera: MapCamera,
    source: TileSource,
    wash: Color,
) {
    val map = frame.map
    clipRect(map.left, map.top, map.right, map.bottom) {
        if (frame.portrait) {
            rotate(-90f, pivot = map.center) {
                translate(map.center.x - map.height / 2f, map.center.y - map.width / 2f) {
                    drawBasemap(source, camera)
                    drawRect(wash, topLeft = Offset.Zero, size = Size(map.height, map.width))
                }
            }
        } else {
            translate(map.left, map.top) {
                drawBasemap(source, camera)
                drawRect(wash, topLeft = Offset.Zero, size = Size(map.width, map.height))
            }
        }
    }
}

private fun basemapCamera(frame: ScrollMapFrame, content: GuideContent): MapCamera? {
    val basemap = content.basemap
    if (basemap.width <= 0 || basemap.height <= 0) return null
    val bw = basemap.width.toDouble()
    val bh = basemap.height.toDouble()
    val scale: Double
    val viewWidth: Float
    val viewHeight: Float
    if (frame.portrait) {
        scale = frame.map.width / bh
        viewWidth = frame.map.height
        viewHeight = frame.map.width
    } else {
        scale = frame.map.width / bw
        viewWidth = frame.map.width
        viewHeight = frame.map.height
    }
    return MapCamera(bw, bh).apply {
        setView(viewWidth.toDouble(), viewHeight.toDouble())
        place(CameraView(bw / 2.0, bh / 2.0, scale))
    }
}
