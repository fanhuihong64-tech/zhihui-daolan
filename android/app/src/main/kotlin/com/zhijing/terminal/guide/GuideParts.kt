package com.zhijing.terminal.guide

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.content.GuideContent
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.generated.pkg.PackageModuleKey
import com.zhijing.core.generated.ZjTokens
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.terminal.guide.map.MapInk
import com.zhijing.terminal.guide.map.MarkerPlate
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.components.pressedFill
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.ZjEase
import com.zhijing.terminal.ui.theme.scaledForUi
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjMono
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.math.roundToInt

/** 导览界面用的线性图标（24 网格、线宽 2、圆端，与 ic_poi_* 同一风格；就地绘制，不另存资源） */
enum class GuideGlyph {
    SEARCH, PLUS, MINUS, LOCATE, BACK, CLOSE, DELETE, NORTH, CHEVRON, PLAY, PAUSE,
    /** 导航（M3）：路线（起终两点 + 折线，「最短」用它，不用台阶图标）、推荐、无台阶、台阶、直行 / 左转 / 右转、到达、二维码、勾选 */
    ROUTE, ROUTE_STAR, STEP_FREE, STAIRS, STRAIGHT, TURN_LEFT, TURN_RIGHT, ARRIVE, QR, CHECK,
}

@Composable
fun Glyph(glyph: GuideGlyph, size: Dp, color: Color, modifier: Modifier = Modifier) {
    Canvas(modifier.size(size)) {
        val u = this.size.minDimension / 24f
        val stroke = Stroke(width = 2f * u, cap = StrokeCap.Round, join = StrokeJoin.Round)
        fun p(x: Float, y: Float) = Offset(x * u, y * u)
        fun line(vararg pts: Float) {
            val path = Path().apply {
                moveTo(pts[0] * u, pts[1] * u)
                var i = 2
                while (i < pts.size) {
                    lineTo(pts[i] * u, pts[i + 1] * u)
                    i += 2
                }
            }
            drawPath(path, color, style = stroke)
        }
        when (glyph) {
            GuideGlyph.SEARCH -> {
                drawCircle(color, radius = 7f * u, center = p(10.5f, 10.5f), style = stroke)
                line(15.5f, 15.5f, 21f, 21f)
            }
            GuideGlyph.PLUS -> {
                line(12f, 5f, 12f, 19f)
                line(5f, 12f, 19f, 12f)
            }
            GuideGlyph.MINUS -> line(5f, 12f, 19f, 12f)
            GuideGlyph.LOCATE -> {
                drawCircle(color, radius = 6f * u, center = p(12f, 12f), style = stroke)
                drawCircle(color, radius = 2f * u, center = p(12f, 12f))
                line(12f, 2f, 12f, 5f)
                line(12f, 19f, 12f, 22f)
                line(2f, 12f, 5f, 12f)
                line(19f, 12f, 22f, 12f)
            }
            GuideGlyph.BACK -> line(15f, 5f, 8f, 12f, 15f, 19f)
            GuideGlyph.CHEVRON -> line(9f, 5f, 16f, 12f, 9f, 19f)
            // 播放 / 暂停用实心形（96 圆形键里，视觉重心右移 1 单位）
            GuideGlyph.PLAY -> drawPath(Path().apply {
                moveTo(8.5f * u, 5f * u)
                lineTo(19.5f * u, 12f * u)
                lineTo(8.5f * u, 19f * u)
                close()
            }, color)
            GuideGlyph.PAUSE -> {
                drawRoundRect(color, topLeft = p(6.5f, 5f), size = androidx.compose.ui.geometry.Size(4f * u, 14f * u), cornerRadius = androidx.compose.ui.geometry.CornerRadius(1f * u))
                drawRoundRect(color, topLeft = p(13.5f, 5f), size = androidx.compose.ui.geometry.Size(4f * u, 14f * u), cornerRadius = androidx.compose.ui.geometry.CornerRadius(1f * u))
            }
            GuideGlyph.CLOSE -> {
                line(6f, 6f, 18f, 18f)
                line(18f, 6f, 6f, 18f)
            }
            GuideGlyph.DELETE -> {
                line(8f, 5f, 21f, 5f, 21f, 19f, 8f, 19f, 2f, 12f, 8f, 5f)
                line(11f, 9f, 17f, 15f)
                line(17f, 9f, 11f, 15f)
            }
            GuideGlyph.ROUTE -> {
                drawCircle(color, radius = 2.5f * u, center = p(5f, 19f), style = stroke)
                drawCircle(color, radius = 2.5f * u, center = p(19f, 5f), style = stroke)
                line(7f, 17f, 10f, 12f, 14f, 13f, 17f, 7f)
            }
            GuideGlyph.ROUTE_STAR -> {
                drawCircle(color, radius = 2.5f * u, center = p(5f, 19f), style = stroke)
                line(7f, 17f, 11f, 13f)
                // 小星：推荐
                line(16f, 3f, 17.4f, 6.6f, 21f, 7f, 18.2f, 9.4f, 19f, 13f, 16f, 11f, 13f, 13f, 13.8f, 9.4f, 11f, 7f, 14.6f, 6.6f, 16f, 3f)
            }
            GuideGlyph.STEP_FREE -> {
                // 轮椅（无障碍通行的通用符号，线描）
                drawCircle(color, radius = 1.8f * u, center = p(10f, 4f))
                line(10f, 7.5f, 10f, 13f, 16f, 13f, 18f, 19f, 20f, 19f)
                line(10f, 10f, 15f, 10f)
                drawArc(color, 40f, 250f, false, topLeft = p(3f, 11f), size = androidx.compose.ui.geometry.Size(11f * u, 11f * u), style = stroke)
            }
            GuideGlyph.STAIRS -> line(3f, 20f, 8f, 20f, 8f, 15f, 13f, 15f, 13f, 10f, 18f, 10f, 18f, 5f, 21f, 5f)
            GuideGlyph.STRAIGHT -> {
                line(12f, 21f, 12f, 4f)
                line(7f, 9f, 12f, 4f, 17f, 9f)
            }
            GuideGlyph.TURN_LEFT -> {
                line(16f, 21f, 16f, 12f, 15f, 10f, 13f, 9f, 5f, 9f)
                line(9f, 5f, 5f, 9f, 9f, 13f)
            }
            GuideGlyph.TURN_RIGHT -> {
                line(8f, 21f, 8f, 12f, 9f, 10f, 11f, 9f, 19f, 9f)
                line(15f, 5f, 19f, 9f, 15f, 13f)
            }
            GuideGlyph.ARRIVE -> {
                line(6f, 21f, 6f, 3f)
                drawPath(Path().apply {
                    moveTo(6f * u, 4f * u)
                    lineTo(18f * u, 7.5f * u)
                    lineTo(6f * u, 11f * u)
                    close()
                }, color)
            }
            GuideGlyph.QR -> {
                drawRect(color, topLeft = p(3f, 3f), size = androidx.compose.ui.geometry.Size(7f * u, 7f * u), style = stroke)
                drawRect(color, topLeft = p(14f, 3f), size = androidx.compose.ui.geometry.Size(7f * u, 7f * u), style = stroke)
                drawRect(color, topLeft = p(3f, 14f), size = androidx.compose.ui.geometry.Size(7f * u, 7f * u), style = stroke)
                drawRect(color, topLeft = p(14f, 14f), size = androidx.compose.ui.geometry.Size(3f * u, 3f * u))
                drawRect(color, topLeft = p(18f, 18f), size = androidx.compose.ui.geometry.Size(3f * u, 3f * u))
            }
            GuideGlyph.CHECK -> line(5f, 12.5f, 10f, 17.5f, 19f, 7f)
            GuideGlyph.NORTH -> {
                val path = Path().apply {
                    moveTo(12f * u, 3f * u)
                    lineTo(18f * u, 20f * u)
                    lineTo(12f * u, 16f * u)
                    lineTo(6f * u, 20f * u)
                    close()
                }
                drawPath(path, color, style = stroke)
                drawPath(Path().apply {
                    moveTo(12f * u, 3f * u)
                    lineTo(12f * u, 16f * u)
                    lineTo(6f * u, 20f * u)
                    close()
                }, color)
            }
        }
    }
}

/** 可点的面：按下轻微变深 + 缩到 0.98（160 ms 缓出），不用水波纹 */
@Composable
fun Pressable(
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    fill: Color = LocalTerminalColors.current.surfacePanel,
    radius: Dp = TerminalTokens.Radius.control,
    border: Boolean = true,
    description: String? = null,
    content: @Composable () -> Unit,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val enabled = onClick != null
    val shape = RoundedCornerShape(m.scaled(radius))
    val animatedFill by animateColorAsState(
        pressedFill(fill, pressed, enabled),
        tween(ZjTokens.Motion.durationHoverMs, easing = ZjEase),
        label = "fill",
    )
    Box(
        modifier
            .scale(if (pressed) ZjTokens.Motion.scalePress else 1f)
            .clip(shape)
            .background(animatedFill)
            .then(if (border) Modifier.border(m.scaled(TerminalTokens.Stroke.hairline), c.lineHairline, shape) else Modifier)
            .then(if (enabled) Modifier.clickable(interaction, null, role = Role.Button) { onClick?.invoke() } else Modifier)
            .then(if (description != null) Modifier.semantics { contentDescription = description } else Modifier),
        contentAlignment = Alignment.Center,
    ) { content() }
}

fun clock(nowMs: Long, zone: String): String =
    runCatching { DateTimeFormatter.ofPattern("HH:mm").format(Instant.ofEpochMilli(nowMs).atZone(ZoneId.of(zone))) }.getOrDefault("")

/**
 * 顶栏 112：径印 + 项目名 + 「导览」；右侧是工具区——语言按钮（第七件·5 方案一，显示当前语言名）、
 * 常用语、大字、求助（第七件·6 嵌入顶栏，由宿主经 [assistButton] 槽位传入）、时间（可开关模块）。
 *
 * 顶栏高度 [GuideTopBarHeight] 单列出来：提示条挂在它下面，别压住语言 / 大字 / 求助这些按钮。
 */
val GuideTopBarHeight = 112.dp

@Composable
fun GuideTopBar(content: GuideContent, session: GuideSession, nowMs: Long, modifier: Modifier = Modifier, assistButton: (@Composable () -> Unit)? = null) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(session.lang)
    Row(
        modifier
            .fillMaxWidth()
            .height(GuideTopBarHeight)
            .padding(horizontal = LocalTerminalMetrics.current.edge),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Pressable(
            onClick = { session.resetToHome() },
            modifier = Modifier.height(TerminalTokens.Touch.min),
            fill = Color.Transparent,
            border = false,
            description = s.home,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                // 项目设了品牌 Logo 就用顶栏版 Logo，没设用知径径印
                val dark = isDarkSurface()
                val logo = remember(content, dark) { content.brandLogoFile(dark, topbar = true) }
                TopBarMark(logo, markSize = LocalTerminalMetrics.current.icon(48.dp), description = null)
                Spacer(Modifier.width(TerminalTokens.Space.row))
                Txt(content.projectName(session.lang), TerminalType.item, c.textPrimary, maxLines = 1)
                Spacer(Modifier.width(TerminalTokens.Space.control))
                Txt(s.guide, TerminalType.label, c.textSecondary, maxLines = 1)
            }
        }
        Spacer(Modifier.weight(1f))
        // 方案二（主页大按钮）时顶栏不放语言入口，避免同屏两个入口
        if (content.languages.size > 1 && LanguageUiConfig.variant == LanguagePanelLogic.Variant.TOP_BUTTON) {
            LanguageButton(session)
            Spacer(Modifier.width(TerminalTokens.Space.control))
        }
        // 常用语（「对话」最小版）：内容包带了短语库才出现
        if (content.phrasebook?.phrases?.isNotEmpty() == true) {
            PhrasesToggle(session)
            Spacer(Modifier.width(TerminalTokens.Space.control))
        }
        LargeTextToggle(session)
        if (assistButton != null) {
            Spacer(Modifier.width(TerminalTokens.Space.control))
            assistButton()
        }
        Spacer(Modifier.width(TerminalTokens.Space.block))
        if (content.custom.has(PackageModuleKey.TIME)) {
            Txt(clock(nowMs, content.manifest.timeZone), TerminalType.item.copy(fontFamily = ZjMono), c.textSecondary)
        }
    }
}

/** 搜索入口（112 高）：点开进入搜索 */
@Composable
fun SearchEntry(hint: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    Pressable(onClick, modifier.fillMaxWidth().height(TerminalTokens.Touch.primary), fill = c.surfaceRaised, description = hint) {
        Row(Modifier.fillMaxSize().padding(horizontal = TerminalTokens.Space.block), verticalAlignment = Alignment.CenterVertically) {
            Glyph(GuideGlyph.SEARCH, 40.dp, c.textSecondary)
            Spacer(Modifier.width(TerminalTokens.Space.row))
            Txt(hint, TerminalType.body, c.textMuted, maxLines = 1)
        }
    }
}

/** 分类按钮（图标 + 名称）；再点一次取消；没有点位的分类不亮、不可点，但名称仍可读 */
@Composable
fun CategoryGrid(content: GuideContent, session: GuideSession, columns: Int, tileHeight: Dp, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val cats = content.categories
    Column(modifier, verticalArrangement = Arrangement.spacedBy(TerminalTokens.Space.control)) {
        for (row in cats.chunked(columns)) {
            Row(horizontalArrangement = Arrangement.spacedBy(TerminalTokens.Space.control)) {
                for (cat in row) {
                    val count = content.countIn(cat.key)
                    val on = session.category == cat.key
                    val name = content.pick(cat.names, session.lang)?.text ?: cat.key
                    Pressable(
                        onClick = if (count > 0) ({ session.toggleCategory(cat.key) }) else null,
                        modifier = Modifier.weight(1f).height(tileHeight),
                        fill = when {
                            on -> c.inverseFill
                            count == 0 -> c.surfacePanel.copy(alpha = 0.55f)
                            else -> c.surfacePanel
                        },
                        description = name,
                    ) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(TerminalTokens.Space.tight),
                        ) {
                            androidx.compose.foundation.Image(
                                painter = com.zhijing.terminal.guide.map.poiIconPainter(cat.iconKey, content.customIcon(cat.iconKey)),
                                contentDescription = null,
                                colorFilter = androidx.compose.ui.graphics.ColorFilter.tint(
                                    when {
                                        on -> c.inverseOnFill
                                        count == 0 -> c.textMuted.copy(alpha = 0.5f)
                                        else -> c.textPrimary
                                    },
                                ),
                                modifier = Modifier.size(LocalTerminalMetrics.current.icon(40.dp)),
                            )
                            // 没有点位的分类整块变弱、不可点（不显示「0」这类数字）
                            Txt(name, TerminalType.label, if (on) c.inverseOnFill else if (count == 0) c.textMuted else c.textSecondary, maxLines = 1)
                        }
                    }
                }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** 一行点位（附近、搜索结果共用）：小标记 + 名称（可高亮）+ 类别 + 右侧距离（只在配准过的底图上显示）+ › */
@Composable
fun PoiRow(
    content: GuideContent,
    poi: PackagePoi,
    lang: String,
    onClick: () -> Unit,
    highlight: IntRange? = null,
) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(lang)
    val title = content.title(poi, lang)
    val cat = content.categoryOf(poi)?.let { content.pick(it.names, lang)?.text }
    // 距离只在同一空间里有意义：别的空间的点位右侧改挂它所在空间的名字（点了会切过去）
    val sameSpace = poi.spaceId == content.space.id
    val here = content.here
    val meters = if (sameSpace) here?.let { content.metersBetween(it.first, it.second, poi.x, poi.y) } else null
    val spaceName = if (sameSpace) null else content.spaces.firstOrNull { it.id == poi.spaceId }?.let { content.spaceName(it, lang) }
    // 临时关闭：整行变灰，副行写明「临时关闭 · 原因」
    val closed = poi.closed == true
    val closedNote = if (closed) {
        val reason = poi.closedReason?.let { content.pick(it, lang)?.text }
        listOfNotNull(s.temporarilyClosed, reason).joinToString(" · ")
    } else {
        null
    }
    Pressable(onClick, Modifier.fillMaxWidth().heightIn(min = 96.dp), border = false, fill = Color.Transparent, description = title.text) {
        Row(
            Modifier.fillMaxWidth().padding(vertical = TerminalTokens.Space.control),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            MarkerPlate(poi.iconKey, 48.dp, if (closed) MapInk.closed else MapInk.plate, customIcon = content.customIcon(poi.iconKey))
            Spacer(Modifier.width(TerminalTokens.Space.section))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(TerminalTokens.Space.hairline)) {
                BasicText(
                    text = highlighted(title.text, highlight, if (closed) c.textMuted else c.textPrimary, c.textSecondary),
                    style = TerminalType.item.scaledForUi(LocalTerminalMetrics.current.uiScale)
                        .copy(color = if (closed) c.textMuted else c.textPrimary),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                val sub = listOfNotNull(closedNote, cat, if (title.isFallbackFor(lang)) s.missingLang(GuideStrings.languageName(lang, lang)) else null).joinToString(" · ")
                if (sub.isNotEmpty()) Txt(sub, TerminalType.label, c.textMuted, maxLines = 1)
            }
            if (meters != null) {
                Spacer(Modifier.width(TerminalTokens.Space.row))
                Txt("${(meters / 10).roundToInt() * 10} m", TerminalType.monoLabel, c.textSecondary)
            } else if (spaceName != null) {
                Spacer(Modifier.width(TerminalTokens.Space.row))
                Txt(spaceName, TerminalType.label, c.textSecondary, maxLines = 1)
            }
            Spacer(Modifier.width(TerminalTokens.Space.row))
            Glyph(GuideGlyph.CHEVRON, 32.dp, c.textMuted)
        }
    }
}

fun highlighted(text: String, range: IntRange?, on: Color, off: Color): AnnotatedString = buildAnnotatedString {
    if (range == null || range.first < 0 || range.last >= text.length) {
        append(text)
        return@buildAnnotatedString
    }
    withStyle(SpanStyle(color = off)) { append(text.substring(0, range.first)) }
    withStyle(SpanStyle(color = on)) { append(text.substring(range.first, range.last + 1)) }
    withStyle(SpanStyle(color = off)) { append(text.substring(range.last + 1)) }
}

/** 行间细分隔线：默认从标题列起画（48 图标 + 24 间距），不与左侧图标混在一起 */
@Composable
fun RowDivider(insetStart: Dp = 72.dp) {
    Box(
        Modifier
            .fillMaxWidth()
            .padding(start = insetStart)
            .height(TerminalTokens.Stroke.hairline)
            .background(LocalTerminalColors.current.lineHairline),
    )
}

/** 附近：有预计算路线时按步行路线远近，否则按离「您在这里」的地图直线远近；别的空间的点位接在后面（右侧挂楼层名） */
@Composable
fun NearbyList(content: GuideContent, session: GuideSession, max: Int, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(session.lang)
    val items = content.nearby(session.category).take(max)
    // 别的空间的点位补在后面，总数不超过 [max]（列表高度与以前一致，不会把面板撑长）；右侧挂楼层名
    val others = content.elsewhere(session.category)
        .sortedBy { content.title(it, session.lang).text }
        .take(maxOf(1, max - items.size))
    Column(modifier) {
        Row(verticalAlignment = Alignment.Bottom) {
            Txt(s.nearby, TerminalType.item, c.textPrimary)
            Spacer(Modifier.width(TerminalTokens.Space.row))
            Txt(if (content.nearbyByRoute) s.nearbyNoteRoute else s.nearbyNote, TerminalType.label, c.textMuted, maxLines = 1)
        }
        Spacer(Modifier.height(TerminalTokens.Space.tight))
        for ((i, n) in items.withIndex()) {
            if (i > 0) RowDivider()
            PoiRow(content, n.poi, session.lang, onClick = { session.select(n.poi.id) })
        }
        for ((i, poi) in others.withIndex()) {
            if (items.isNotEmpty() || i > 0) RowDivider()
            PoiRow(content, poi, session.lang, onClick = { session.select(poi.id) })
        }
    }
}
