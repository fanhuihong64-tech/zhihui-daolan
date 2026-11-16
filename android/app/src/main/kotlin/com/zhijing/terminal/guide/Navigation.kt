package com.zhijing.terminal.guide

import android.provider.Settings
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.RouteEndpoint
import com.zhijing.core.content.RouteOptions
import com.zhijing.core.content.RoutePlan
import com.zhijing.core.content.RoutePlanner
import com.zhijing.core.content.RouteStep
import com.zhijing.core.content.RouteSteps
import com.zhijing.core.content.StepKind
import com.zhijing.core.content.TakeawayLink
import com.zhijing.core.map.ConnectorRoute
import com.zhijing.core.map.NavDirections
import com.zhijing.core.map.NavTurn
import com.zhijing.core.map.ViewPoint
import com.zhijing.core.content.TakeawayLinks
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.terminal.ui.components.QrCode
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.objects.ZjCard
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjMono
import com.zhijing.terminal.ui.theme.scaledForUi
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.roundToInt

/** 生成扫码带走短链；没有（未激活、截图测试未提供）时面板显示「联网后可用」 */
val LocalTakeaway = staticCompositionLocalOf<TakeawayLinks?> { null }

/** MapLibre 引擎画路线 line 层时读它（底图像素折线，每段一条，终点那段已截在印字区外）；后备渲染器由 [RouteLayer] 自己画 */
val LocalRouteLine = staticCompositionLocalOf<List<List<Pair<Double, Double>>>> { emptyList() }

/** MapLibre 引擎画终点引线（实线截断点 → 标记锚点的虚线 + 截断点小圆点）时读它；后备渲染器由 [RouteLayer] 自己画 */
val LocalRouteConnector = staticCompositionLocalOf<RouteConnector?> { null }

/**
 * 路线配色（终端体验设计 §6.1 / §10.2，T35 调整；v2 起改墨黑）：墨黑主线半透明（78%），白描边改成很细的半透明，
 * 让底图上印着的地名从线下面透出来；线宽 12（描边 16）。朱砂只留给终点与「您在这里」，不在整条路上铺。
 */
object RouteInk {
    val line = Color(0xFF1F1B16).copy(alpha = 0.78f) // 墨黑
    val casing = Color.White.copy(alpha = 0.35f)
    const val LINE_WIDTH = 12f
    const val CASING_WIDTH = 16f
    /** 终点引线（虚线）宽度 */
    const val CONNECTOR_WIDTH = 6f
    /** 流动点间距（设计单位）与周期（终端体验设计 §10.5 慢动效例外：表达「往那边走」的实时信息） */
    const val FLOW_SPACING = 24f
    const val FLOW_PERIOD_MS = 2_400

    /** 终点印字区外的安全边距（dp，按屏换算成底图像素）：实线、引线都不进这块 */
    const val END_MARGIN_DP = 8.0

    /** 终点端点小圆点的半径（设计单位）：截断点要退到圆点也整个落在印字区外 */
    const val END_DOT_RADIUS = 9.0
}

/**
 * 终点引线：实线在终点印刷字区外停住，小圆点 + 虚线短引线用最短路径指到标记锚点
 * （几何在 :core 的 [com.zhijing.core.map.ConnectorRoute]）。[points] 是折线的全部点，
 * [dot] 是画小圆点的位置（实线截断点）。
 */
data class RouteConnector(val points: List<Pair<Double, Double>>, val dot: Pair<Double, Double>?)

/** 终点收尾的最终几何（按当前缩放换算好，Compose 后备渲染器与 MapLibre 共用） */
data class RouteEnd(
    /** 实线路线：终点那段已截在印刷字区外 */
    val lines: List<List<Pair<Double, Double>>>,
    /** 虚线引线 + 截断点小圆点；终点就在锚点上时为 null */
    val connector: RouteConnector?,
    /** 最后一个路网节点（转向点要避开它）；没有导航结果时为 null */
    val node: Pair<Double, Double>?,
    /** 最后一个路网节点落在终点印字区附近：那里的转向点不画，免得压在印刷名上 */
    val nodeInside: Boolean,
)

/** 一次导航：目的地、选项、规划结果与步骤 */
class NavView(
    val stops: List<PackagePoi>,
    val plan: RoutePlan,
    val steps: List<RouteStep>,
    val metric: Boolean,
    val start: RouteEndpoint?,
    val tour: Boolean,
) {
    val reachable get() = plan as? RoutePlan.Reachable

    /** 按访问顺序的目的地 */
    val ordered: List<PackagePoi> get() = reachable?.order?.map { stops[it] } ?: stops

    private data class End(
        /** 实线路线（预计算路线上折线的最后一点是标记本身，已截掉） */
        val lines: List<List<Pair<Double, Double>>>,
        /** 目的地标记锚点（折线下尖角）；没有导航结果时为 null */
        val target: Pair<Double, Double>?,
        /** 最后一个路网节点（即使它在终点印字区里）；没有导航结果时为 null */
        val node: Pair<Double, Double>?,
    )

    /** 实线路线（未按终点截断）；渲染用 [end]——截断位置随缩放变 */
    val lines: List<List<Pair<Double, Double>>> get() = endInfo.lines

    private val endInfo: End by lazy { buildEnd() }

    private fun buildEnd(): End {
        val legs = reachable?.legs
        if (legs.isNullOrEmpty()) return End(emptyList(), null, null)
        val dest = ordered.lastOrNull() ?: return End(legs.map { it.path.points }, null, null)
        val destPt = dest.x to dest.y
        val solid = ArrayList<List<Pair<Double, Double>>>()
        var node: Pair<Double, Double>? = null
        legs.forEachIndexed { i, leg ->
            val pts = leg.path.points
            if (i != legs.lastIndex || pts.size < 2) {
                solid += pts
                return@forEachIndexed
            }
            val last = pts.last()
            val toMarker = hypot(last.first - destPt.first, last.second - destPt.second)
            if (toMarker <= 1.0) {
                // 折线最后一点就是点位标记（预计算路线）：截掉最后一段，由引线接到标记
                node = pts[pts.size - 2]
                solid += pts.dropLast(1)
            } else {
                // 折线停在路网节点（本地寻路）：实线照画到节点，截断交给 [end]
                node = last
                solid += pts
            }
        }
        return End(solid.filter { it.size >= 2 }, destPt, node)
    }

    /**
     * 终点收尾几何：按当前缩放（每底图像素多少屏幕像素）把安全边距与端点圆点半径从屏幕单位换算成
     * 底图像素，实线截在目的地印刷字区外，虚线引线最短地指到标记锚点。
     * 缩放取整档（调用方按 0.05 一档）调用，拖动 / 缩放时不逐帧重算。
     */
    fun end(scale: Double, density: Double): RouteEnd {
        val e = endInfo
        val target = e.target
        if (target == null || scale <= 0.0) return RouteEnd(e.lines, null, e.node, false)
        val plan = ConnectorRoute.plan(
            legs = e.lines.map { line -> line.map { ViewPoint(it.first, it.second) } },
            target = ViewPoint(target.first, target.second),
            margin = RouteInk.END_MARGIN_DP * density / scale,
            clearance = RouteInk.END_DOT_RADIUS * density / scale,
        )
        return RouteEnd(
            lines = plan.lines.map { line -> line.map { it.x to it.y } },
            connector = if (plan.connector.size >= 2) {
                RouteConnector(plan.connector.map { it.x to it.y }, plan.dot?.let { it.x to it.y })
            } else {
                null
            },
            node = e.node,
            nodeInside = plan.nodeInside,
        )
    }

    /** 导航取景要放进安全区的点：实线折线 + 目的地标记 + 各站 + 「您在这里」 */
    fun fitPoints(content: GuideContent): List<Pair<Double, Double>> = buildList {
        lines.forEach { addAll(it) }
        endInfo.target?.let { add(it) }
        ordered.forEach { add(it.x to it.y) }
        content.here?.let { add(it) }
    }

    val startNodeId: String?
        get() = when (val s = start) {
            is RouteEndpoint.Node -> s.nodeId
            is RouteEndpoint.Slot -> reachable?.legs?.firstOrNull()?.path?.nodeIds?.firstOrNull()
            else -> null
        }
}

/** 规划当前会话的导航（目的地、顺游、路线选项）；[at] 为项目时区当地时间 HH:mm */
fun planNav(content: GuideContent, session: GuideSession, at: String?): NavView? {
    if (session.navStops.isEmpty()) return null
    val stops = session.navStops.mapNotNull { id -> content.poi(id) }
    val start = content.routeStart()
    val base = RouteOptions.of(content.routeNetwork, accessible = session.routeChoice == RouteChoice.STEP_FREE, at = at)
    val options = if (session.routeChoice == RouteChoice.SHORTEST) base.copy(stairsPenalty = 1.0) else base
    // 单个目的地、推荐路线：直接画发布时预计算的那条（与后台「路线检查」一致，没挂接的点位也能到）
    val precomputed = if (stops.size == 1 && !session.navTour && session.routeChoice == RouteChoice.RECOMMENDED) {
        content.precomputedPlan(stops[0], at)
    } else {
        null
    }
    val plan = if (precomputed != null) {
        precomputed
    } else if (start == null) {
        RoutePlan.Unreachable(RoutePlan.Reason.START_NOT_ON_NETWORK, null, options.accessible)
    } else {
        RoutePlanner.plan(content.routes, start, stops.map { RouteEndpoint.Poi(it.id) }, options, optimizeOrder = session.navTour)
    }
    val steps = (plan as? RoutePlan.Reachable)?.let { RouteSteps.of(it, content.routeMetric) } ?: emptyList()
    return NavView(stops, plan, steps, content.routeMetric, start, session.navTour)
}

/** 系统「移除动画」（无障碍设置）开着时，路线改为静态箭头（终端体验设计 §10.5 减弱动效） */
@Composable
fun reducedMotion(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        runCatching { Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }.getOrDefault(false)
    }
}

/**
 * 地图上的路线叠加：石青白描边（引擎不画 line 层时）、沿行进方向流动的小白点（2.4 s 一周期，线性；
 * 减弱动效时改为静态箭头）、终点引线（实线截在印字区外，最短虚线指到标记锚点）、
 * 转向点（白底石青描边小圆点）、顺游时的站序号。
 */
@Composable
fun RouteLayer(
    nav: NavView,
    end: RouteEnd,
    camera: MapCamera,
    drawLine: Boolean,
    flowPhase: Float? = null,
    modifier: Modifier = Modifier,
) {
    val plan = nav.reachable ?: return
    val reduced = reducedMotion()
    val phase = when {
        flowPhase != null -> flowPhase
        reduced -> null
        else -> {
            val t = rememberInfiniteTransition(label = "route-flow")
            val p by t.animateFloat(0f, 1f, infiniteRepeatable(tween(RouteInk.FLOW_PERIOD_MS, easing = LinearEasing), RepeatMode.Restart), label = "flow")
            p
        }
    }
    val measurer = rememberTextMeasurer()
    Canvas(modifier.fillMaxSize()) {
        camera.cx + camera.cy + camera.scale
        val unit = 1.dp.toPx()
        for (line in end.lines) {
            val path = Path()
            line.forEachIndexed { i, (x, y) ->
                val sx = camera.screenX(x).toFloat()
                val sy = camera.screenY(y).toFloat()
                if (i == 0) path.moveTo(sx, sy) else path.lineTo(sx, sy)
            }
            if (drawLine) {
                drawPath(path, RouteInk.casing, style = Stroke(RouteInk.CASING_WIDTH * unit, cap = StrokeCap.Round, join = StrokeJoin.Round))
                drawPath(path, RouteInk.line, style = Stroke(RouteInk.LINE_WIDTH * unit, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
            flow(path, unit, phase)
        }
        // 终点引线：实线停在终点印刷字区外，小圆点 + 最短虚线折线指向标记锚点
        // （GL 引擎自己画；这里画后备渲染器，折线几何来自 :core ConnectorRoute）
        end.connector?.let { c ->
            if (drawLine && c.points.size >= 2) {
                val path = Path()
                c.points.forEachIndexed { i, (x, y) ->
                    val sx = camera.screenX(x).toFloat()
                    val sy = camera.screenY(y).toFloat()
                    if (i == 0) path.moveTo(sx, sy) else path.lineTo(sx, sy)
                }
                drawPath(
                    path,
                    RouteInk.line,
                    style = Stroke(
                        width = RouteInk.CONNECTOR_WIDTH * unit,
                        cap = StrokeCap.Round,
                        join = StrokeJoin.Round,
                        pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f * unit, 10f * unit)),
                    ),
                )
                c.dot?.let { (dx, dy) ->
                    val center = Offset(camera.screenX(dx).toFloat(), camera.screenY(dy).toFloat())
                    drawCircle(Color.White, radius = 9f * unit, center = center)
                    drawCircle(RouteInk.line, radius = 6f * unit, center = center)
                }
            }
        }
        // 转向点：路线折角处（用完整路径，终点截掉的最后一段没有折角）。
        // 判定与步骤文案、转向箭头同一套（:core NavDirections，先抵消地图旋转再判左右）
        for (leg in plan.legs) {
            val pts = leg.path.points
            for (i in 1 until pts.size - 1) {
                val (px, py) = pts[i - 1]
                val (ax, ay) = pts[i]
                val (bx, by) = pts[i + 1]
                if (NavDirections.at(px, py, ax, ay, bx, by) != NavTurn.STRAIGHT) {
                    // 终点那个路网节点若在印字区里（名字就印在旁边），不画转向点，免得压字
                    val node = end.node
                    if (end.nodeInside && node != null && ax == node.first && ay == node.second) continue
                    val c = Offset(camera.screenX(ax).toFloat(), camera.screenY(ay).toFloat())
                    drawCircle(Color.White, radius = 9f * unit, center = c)
                    drawCircle(RouteInk.line, radius = 9f * unit, center = c, style = Stroke(3f * unit))
                }
            }
        }
        // 顺游：每站一个石青序号（白描边），放在标记左上，不压住名称牌
        if (nav.tour) {
            nav.ordered.forEachIndexed { i, poi ->
                val c = Offset(camera.screenX(poi.x).toFloat() - 44f * unit, camera.screenY(poi.y).toFloat() - 88f * unit)
                drawCircle(Color.White, radius = 22f * unit, center = c)
                drawCircle(RouteInk.line, radius = 19f * unit, center = c)
                val text = measurer.measure((i + 1).toString(), TextStyle(color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Medium, fontFamily = ZjMono))
                drawText(text, topLeft = Offset(c.x - text.size.width / 2f, c.y - text.size.height / 2f))
            }
        }
    }
}

/** 流动点：沿路径每 24 单位一个白点，按 [phase] 平移；phase 为 null 时画静态箭头（每 96 单位一个） */
private fun DrawScope.flow(path: Path, unit: Float, phase: Float?) {
    val measure = PathMeasure()
    measure.setPath(path, false)
    val length = measure.length
    if (length <= 0f) return
    if (phase != null) {
        val spacing = RouteInk.FLOW_SPACING * unit
        var d = phase * spacing
        while (d < length) {
            drawCircle(Color.White, radius = 3.5f * unit, center = measure.getPosition(d))
            d += spacing
        }
    } else {
        val spacing = 96f * unit
        var d = spacing / 2
        while (d < length) {
            val p = measure.getPosition(d)
            val t = measure.getTangent(d)
            val deg = Math.toDegrees(atan2(t.y.toDouble(), t.x.toDouble())).toFloat()
            rotate(deg, pivot = p) {
                val arrow = Path().apply {
                    moveTo(p.x - 4f * unit, p.y - 4.5f * unit)
                    lineTo(p.x + 3f * unit, p.y)
                    lineTo(p.x - 4f * unit, p.y + 4.5f * unit)
                }
                drawPath(arrow, Color.White, style = Stroke(2.5f * unit, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
            d += spacing
        }
    }
}

private fun minutesOf(seconds: Double) = RoutePlanner.walkMinutes(seconds)

private fun roundMeters(m: Double): Int = if (m < 100) ((m / 5).roundToInt() * 5).coerceAtLeast(5) else (m / 10).roundToInt() * 10

/**
 * 导航面板（竖屏在地图下方、横屏为右侧 840 栏）：前往 + 目的地 48；用时是这一屏唯一的朱砂数字（72，等宽）——只在路网有尺度时出现，
 * 否则如实写「底图未标定比例」，步骤只给相对长短；路线选项（推荐 / 无台阶 / 最短）；步骤列表（直行、转向、到达 + 到达说明）；
 * 顶部「结束导航」与「扫码带走」。
 */
@Composable
fun NavPanel(content: GuideContent, session: GuideSession, nav: NavView, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val compact = !LocalTerminalMetrics.current.layout.isPortraitFamily
    val lang = session.lang
    val s = GuideStrings.of(lang)
    val n = s.nav
    val plan = nav.reachable
    Column(modifier.padding(LocalTerminalMetrics.current.edge)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            ZjButton(
                ZjButtonVariant.Secondary,
                { session.exitNav() },
                Modifier.height(TerminalTokens.Touch.regular),
                height = TerminalTokens.Touch.regular,
                contentSpacing = 8.dp,
            ) {
                Glyph(GuideGlyph.BACK, 36.dp, c.textPrimary)
                ZjButtonLabel(n.exit)
            }
            Spacer(Modifier.weight(1f))
            ZjButton(
                ZjButtonVariant.Secondary,
                if (plan != null) ({ session.takeawayOpen = true }) else null,
                Modifier.height(TerminalTokens.Touch.regular),
                enabled = plan != null,
                height = TerminalTokens.Touch.regular,
            ) {
                Glyph(GuideGlyph.QR, 36.dp, if (plan != null) c.textPrimary else c.textMuted)
                ZjButtonLabel(n.takeaway)
            }
        }
        Spacer(Modifier.height(if (compact) 24.dp else 32.dp))
        val title = if (nav.tour) n.tour(nav.stops.size) else n.navTo(content.title(nav.stops.first(), lang).text)
        Row(verticalAlignment = Alignment.Bottom) {
            Column(Modifier.weight(1f)) {
                Txt(title, TerminalType.title, c.textPrimary, maxLines = 2)
                Spacer(Modifier.height(8.dp))
                val sub = when {
                    plan == null -> null
                    nav.metric && plan.meters != null -> n.walk(roundMeters(plan.meters!!))
                    else -> n.unscaled
                }
                if (sub != null) Txt(sub, TerminalType.body, c.textSecondary, maxLines = 2)
            }
            val seconds = plan?.seconds
            if (nav.metric && seconds != null) {
                Spacer(Modifier.width(24.dp))
                Row(verticalAlignment = Alignment.Bottom) {
                    Txt(minutesOf(seconds).toString(), TerminalType.display.copy(fontFamily = ZjMono), c.keyFigure)
                    Spacer(Modifier.width(8.dp))
                    Txt(n.minutes, TerminalType.item, c.textSecondary, modifier = Modifier.padding(bottom = 10.dp))
                }
            }
        }
        Spacer(Modifier.height(if (compact) 24.dp else 32.dp))
        RouteChoices(session, n)
        Spacer(Modifier.height(TerminalTokens.Space.row))
        if (plan != null) {
            val note = if (plan.hasStairs) n.hasStairs else n.allStepFree
            Row(verticalAlignment = Alignment.CenterVertically) {
                Glyph(if (plan.hasStairs) GuideGlyph.STAIRS else GuideGlyph.STEP_FREE, 32.dp, c.textSecondary)
                Spacer(Modifier.width(12.dp))
                Txt(note, TerminalType.label, c.textSecondary, maxLines = 1)
            }
        }
        Spacer(Modifier.height(TerminalTokens.Space.section))
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.lineHairline))
        Column(
            Modifier
                .fillMaxWidth()
                .weight(1f)
                .verticalScroll(rememberScrollState()),
        ) {
            when (val p = nav.plan) {
                is RoutePlan.Unreachable -> {
                    val reason = when (p.reason) {
                        RoutePlan.Reason.START_NOT_ON_NETWORK -> n.startOff
                        RoutePlan.Reason.STOP_NOT_ON_NETWORK -> n.poiOff
                        RoutePlan.Reason.NO_PATH -> if (p.accessible) n.noStepFree else n.noPath
                    }
                    Txt(reason, TerminalType.body, c.textSecondary, modifier = Modifier.padding(vertical = 24.dp))
                }
                is RoutePlan.Reachable -> Steps(content, nav, p, lang)
            }
        }
    }
}

@Composable
private fun RouteChoices(session: GuideSession, n: NavStrings) {
    val c = LocalTerminalColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(TerminalTokens.Radius.control))
            .background(c.surfaceRaised)
            .padding(6.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        // 只放文字：三档等分后每格约 160 单位宽，再加图标会把「无台阶路线」挤成省略号（T17 实测）
        for ((choice, label) in listOf(
            RouteChoice.RECOMMENDED to n.recommended,
            RouteChoice.STEP_FREE to n.stepFree,
            RouteChoice.SHORTEST to n.shortest,
        )) {
            val on = session.routeChoice == choice
            // 未选中用次文字而不是弱文字：弱文字看起来像不可点（T17）
            val tone = if (on) c.textPrimary else c.textSecondary
            ZjCard(
                modifier = Modifier.weight(1f).height(TerminalTokens.Touch.regular - 12.dp),
                onClick = { session.routeChoice = choice },
                selected = on,
                contentPadding = 8.dp,
            ) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Txt(label, TerminalType.label, tone, maxLines = 1)
                }
            }
        }
    }
}

@Composable
private fun Steps(content: GuideContent, nav: NavView, plan: RoutePlan.Reachable, lang: String) {
    val c = LocalTerminalColors.current
    val n = GuideStrings.of(lang).nav
    val ordered = nav.ordered
    var lastLeg = -1
    for (step in nav.steps) {
        val poi = ordered.getOrNull(step.leg)
        if (nav.tour && step.leg != lastLeg && poi != null) {
            lastLeg = step.leg
            Spacer(Modifier.height(16.dp))
            Txt(
                "${n.stopOf(step.leg + 1, ordered.size)} · ${content.title(poi, lang).text}",
                TerminalType.label,
                c.textMuted,
                maxLines = 1,
            )
        }
        val text = when (step.kind) {
            StepKind.START -> n.start
            StepKind.LEFT -> n.left
            StepKind.RIGHT -> n.right
            StepKind.ARRIVE -> n.arrive(poi?.let { content.title(it, lang).text } ?: "")
        }
        val glyph = when (step.kind) {
            StepKind.START -> GuideGlyph.STRAIGHT
            StepKind.LEFT -> GuideGlyph.TURN_LEFT
            StepKind.RIGHT -> GuideGlyph.TURN_RIGHT
            StepKind.ARRIVE -> GuideGlyph.ARRIVE
        }
        val amount = when {
            step.kind == StepKind.ARRIVE -> null
            step.meters != null -> n.stepMeters(roundMeters(step.meters!!))
            plan.lengthPx > 0 -> n.share(((step.lengthPx / plan.lengthPx) * 100).roundToInt().coerceAtLeast(1))
            else -> null
        }
        Row(Modifier.fillMaxWidth().heightIn(min = 88.dp).padding(vertical = 12.dp), verticalAlignment = Alignment.Top) {
            Box(
                Modifier
                    .size(56.dp)
                    .clip(CircleShape)
                    .background(if (step.kind == StepKind.ARRIVE) RouteInk.line else c.surfaceRaised),
                contentAlignment = Alignment.Center,
            ) { Glyph(glyph, 32.dp, if (step.kind == StepKind.ARRIVE) Color.White else c.textPrimary) }
            Spacer(Modifier.width(TerminalTokens.Space.section))
            Column(Modifier.weight(1f).padding(top = 8.dp)) {
                Txt(text, TerminalType.body, c.textPrimary, maxLines = 2)
                // 到达说明：终端不跟踪游客位置，到达点的简介（入口、标志物）写在最后一步（终端体验设计 §6.4）
                if (step.kind == StepKind.ARRIVE && poi != null) {
                    content.summary(poi, lang)?.let {
                        Spacer(Modifier.height(TerminalTokens.Space.hairline))
                        Txt("${n.arriveNote}：${it.text}", TerminalType.label, c.textSecondary, maxLines = 3)
                    }
                }
            }
            if (amount != null) {
                Spacer(Modifier.width(TerminalTokens.Space.row))
                Txt(amount, TerminalType.monoLabel, c.textSecondary, modifier = Modifier.padding(top = 12.dp))
            }
        }
    }
}

/** 二维码面板的状态 */
sealed interface TakeawayState {
    data object Loading : TakeawayState
    data class Ready(val link: TakeawayLink) : TakeawayState
    data object Offline : TakeawayState
}

/**
 * 扫码带走（终端体验设计 §6.5）：向 api 换一次性短链（7 天有效），屏上显示二维码；断网或没激活时如实写「联网后可用」，导航照常。
 * 二维码里只有短链 ID，不含个人信息。
 */
@Composable
fun TakeawayOverlay(content: GuideContent, session: GuideSession, nav: NavView?, poi: PackagePoi?, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val n = GuideStrings.of(session.lang).nav
    val links = LocalTakeaway.current
    var state by remember { mutableStateOf<TakeawayState>(TakeawayState.Loading) }
    val ids = nav?.stops?.map { it.id } ?: listOfNotNull(poi?.id)
    LaunchedEffect(ids, session.routeChoice, session.lang) {
        state = TakeawayState.Loading
        state = if (links == null || ids.isEmpty()) {
            TakeawayState.Offline
        } else {
            runCatching {
                links.create(
                    poiIds = ids,
                    route = nav?.reachable != null,
                    startNodeId = nav?.startNodeId,
                    accessible = session.routeChoice == RouteChoice.STEP_FREE,
                    optimizeOrder = nav?.tour == true,
                    lang = session.lang,
                    releaseSeq = content.manifest.releaseSeq,
                )
            }.fold({ TakeawayState.Ready(it) }, { TakeawayState.Offline })
        }
    }
    Box(
        modifier
            .fillMaxSize()
            .background(Color(0xB30B1118))
            .clickable(remember { MutableInteractionSource() }, null) { session.takeawayOpen = false },
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier
                .widthIn(max = 760.dp)
                .padding(LocalTerminalMetrics.current.edge)
                .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
                .background(c.surfacePanel)
                .clickable(remember { MutableInteractionSource() }, null) {}
                .padding(48.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Txt(n.takeaway, TerminalType.title, c.textPrimary, maxLines = 1)
            Spacer(Modifier.height(12.dp))
            Txt(n.takeawayHint, TerminalType.body, c.textSecondary, maxLines = 2)
            Spacer(Modifier.height(32.dp))
            Box(Modifier.size(420.dp), contentAlignment = Alignment.Center) {
                when (val st = state) {
                    is TakeawayState.Ready -> QrCode(st.link.url, 420.dp, n.takeaway)
                    TakeawayState.Loading -> Txt(n.takeawayLoading, TerminalType.body, c.textMuted)
                    TakeawayState.Offline -> Box(
                        Modifier
                            .fillMaxSize()
                            .clip(RoundedCornerShape(TerminalTokens.Radius.control))
                            .background(c.surfaceRaised)
                            .padding(40.dp),
                        contentAlignment = Alignment.Center,
                    ) { Txt(n.takeawayOffline, TerminalType.body, c.textSecondary) }
                }
            }
            Spacer(Modifier.height(24.dp))
            Txt(n.takeawayExpiry, TerminalType.label, c.textMuted, maxLines = 1)
            Spacer(Modifier.height(32.dp))
            ZjButton(
                ZjButtonVariant.Secondary,
                { session.takeawayOpen = false },
                Modifier.fillMaxWidth(),
                height = TerminalTokens.Touch.regular,
            ) { ZjButtonLabel(n.close) }
        }
    }
}

/** 首页底栏（有路网时）：无障碍开关 + 顺路游（勾选了就用勾选的，否则附近 4 个接在路网上的地点） */
@Composable
fun RouteBar(content: GuideContent, session: GuideSession, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val n = GuideStrings.of(session.lang).nav
    val nearbyTour = remember(content) { content.nearby().map { it.poi }.filter { content.onNetwork(it) }.take(4).map { it.id } }
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        ZjCard(
            modifier = Modifier.weight(1f).height(TerminalTokens.Touch.regular),
            onClick = { session.stepFree = !session.stepFree },
            selected = session.stepFree,
            contentPadding = 20.dp,
        ) {
            Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
                Glyph(GuideGlyph.STEP_FREE, 36.dp, if (session.stepFree) c.textPrimary else c.textSecondary)
                Spacer(Modifier.width(12.dp))
                Txt(n.accessible, TerminalType.item, if (session.stepFree) c.textPrimary else c.textSecondary, maxLines = 1)
                if (session.stepFree) {
                    Spacer(Modifier.width(12.dp))
                    Box(Modifier.size(12.dp).clip(CircleShape).background(RouteInk.line))
                }
            }
        }
        val tour = session.trip.ifEmpty { nearbyTour }
        val canTour = tour.isNotEmpty() && content.routeStart() != null
        ZjButton(
            ZjButtonVariant.Secondary,
            if (canTour) ({ session.startNav(tour, tour = true) }) else null,
            Modifier.weight(1f),
            enabled = canTour,
            height = TerminalTokens.Touch.regular,
        ) {
            Glyph(GuideGlyph.ROUTE, 36.dp, if (canTour) c.textSecondary else c.textMuted)
            ZjButtonLabel(if (session.trip.isEmpty()) n.nearbyTour else n.tripGo(session.trip.size))
        }
    }
}

/** 详情页底部的导航入口：「到这去」（主操作）+「加入顺路游」「扫码带走」；路网没有、起点或目的地没接上时如实说明 */
@Composable
fun DetailActions(content: GuideContent, session: GuideSession, poi: PackagePoi, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(session.lang)
    val n = s.nav
    val unavailable = when {
        !content.hasRoutes -> n.noNetwork
        content.routeStart() == null -> n.startOff
        !content.onNetwork(poi) -> n.poiOff
        else -> null
    }
    BoxWithConstraints(modifier.fillMaxWidth()) {
        // 常态横屏 600 右栏两个次按钮并排：普通字号收紧图标/内边距，大字模式再降一档字号，
        // 让日 / 英长标签完整；只有极窄（<480）才上下排，避免把详情首屏高度吃光
        val tight = maxWidth < 720.dp
        val dense = tight && LocalDensity.current.fontScale > 1.15f
        val labelStyle = if (dense) TerminalType.caption else TerminalType.label
        val iconSize = when {
            dense -> 20.dp
            tight -> 24.dp
            else -> 32.dp
        }
        val buttonPadding = when {
            dense -> 8.dp
            tight -> 12.dp
            else -> TerminalTokens.Space.block
        }
        val buttonSpacing = when {
            dense -> 4.dp
            tight -> 8.dp
            else -> 12.dp
        }
        val inTripNow = session.inTrip(poi.id)
        val fullNow = !inTripNow && session.trip.size >= GuideSession.TRIP_MAX
        val tripLabel = if (fullNow) n.tripFull else if (inTripNow) n.inTrip else n.addTrip
        // 按实测文字宽决定是否上下排：日 / 韩 / 长英文名不省略，宁可多占一行
        val measurer = rememberTextMeasurer()
        val density = LocalDensity.current
        val uiScale = LocalTerminalMetrics.current.uiScale
        val labelPx = remember(labelStyle, uiScale, density.fontScale) {
            val style = labelStyle.scaledForUi(uiScale)
            maxOf(
                measurer.measure(tripLabel, style).size.width,
                measurer.measure(n.takeaway, style).size.width,
            )
        }
        val need = with(density) {
            labelPx.toDp() + iconSize + buttonSpacing + buttonPadding * 2 + 4.dp
        }
        val rowAvailable = (maxWidth - 16.dp) / 2
        val stacked = maxWidth < 480.dp || need > rowAvailable
        Column(Modifier.fillMaxWidth()) {
        if (unavailable == null) {
            ZjButton(
                ZjButtonVariant.Primary,
                { session.startNav(listOf(poi.id), tour = false) },
                Modifier.fillMaxWidth(),
                height = TerminalTokens.Touch.primary,
            ) { ZjButtonLabel(s.goHere) }
            Spacer(Modifier.height(16.dp))
            val inTrip = inTripNow
            val full = fullNow
            val tripButton: @Composable (Modifier) -> Unit = { m ->
                ZjButton(
                    ZjButtonVariant.Secondary,
                    if (full) null else ({ session.toggleTrip(poi.id) }),
                    m,
                    enabled = !full,
                    height = TerminalTokens.Touch.regular,
                    horizontalPadding = buttonPadding,
                    contentSpacing = buttonSpacing,
                ) {
                    Glyph(
                        if (inTrip) GuideGlyph.CHECK else GuideGlyph.PLUS,
                        iconSize,
                        if (full) c.textMuted else c.textPrimary,
                    )
                    ZjButtonLabel(tripLabel, labelStyle)
                }
            }
            val takeawayButton: @Composable (Modifier) -> Unit = { m ->
                ZjButton(
                    ZjButtonVariant.Secondary,
                    { session.takeawayOpen = true },
                    m,
                    height = TerminalTokens.Touch.regular,
                    horizontalPadding = buttonPadding,
                    contentSpacing = buttonSpacing,
                ) {
                    Glyph(GuideGlyph.QR, iconSize, c.textPrimary)
                    ZjButtonLabel(n.takeaway, labelStyle)
                }
            }
            if (stacked) {
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    tripButton(Modifier.fillMaxWidth())
                    takeawayButton(Modifier.fillMaxWidth())
                }
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    tripButton(Modifier.weight(1f))
                    takeawayButton(Modifier.weight(1f))
                }
            }
        } else {
            ZjButton(
                ZjButtonVariant.Primary,
                null,
                Modifier.fillMaxWidth(),
                enabled = false,
                height = TerminalTokens.Touch.primary,
            ) { ZjButtonLabel(s.goHere) }
            Spacer(Modifier.height(12.dp))
            Txt(unavailable, TerminalType.label, c.textMuted, modifier = Modifier.align(Alignment.CenterHorizontally))
        }
        }
    }
}
