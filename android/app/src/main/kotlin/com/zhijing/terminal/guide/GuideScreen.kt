package com.zhijing.terminal.guide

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
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.content.GuideContent
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.terminal.guide.map.LocalMapEngine
import com.zhijing.terminal.guide.map.MapInk
import com.zhijing.terminal.guide.map.MarkerLayer
import com.zhijing.terminal.guide.map.TileSource
import com.zhijing.terminal.guide.map.drawBasemap
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjMono
import kotlin.math.roundToInt

/** 地图区：底图引擎 + 叠加层 + 左上「北」+ 右下 +/−/回到您在这里（各 96） */
@Composable
fun MapPane(content: GuideContent, session: GuideSession, camera: MapCamera, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(session.lang)
    val portrait = LocalTerminalMetrics.current.layout.isPortraitFamily
    val engine = LocalMapEngine.current
    LaunchedEffect(camera.viewWidth, camera.viewHeight, session.homeRevision) {
        if (camera.viewWidth > 0 && (!camera.initialized || session.selectedId == null)) camera.home(content, portrait)
    }
    LaunchedEffect(session.selectedId, camera.viewHeight) {
        session.selected?.let { camera.focus(it.x, it.y) }
    }
    Box(modifier.background(c.surfacePage)) {
        engine.Basemap(content, camera, interactive = true, modifier = Modifier.fillMaxSize())
        MarkerLayer(
            content = content,
            camera = camera,
            lang = session.lang,
            hereLabel = s.youAreHere,
            categoryKey = session.category,
            selectedId = session.selectedId,
            onSelect = { session.select(it) },
        )
        // 北：手绘图不旋转，左上固定一个指示，方便对照（终端体验设计 §4.2）
        Column(
            Modifier
                .align(Alignment.TopStart)
                .padding(24.dp)
                .clip(RoundedCornerShape(TerminalTokens.Radius.control))
                .background(c.surfacePanel.copy(alpha = 0.92f))
                .padding(horizontal = 18.dp, vertical = 12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Glyph(GuideGlyph.NORTH, 36.dp, c.textPrimary)
            Txt(s.north, TerminalType.label, c.textSecondary)
        }
        Column(
            Modifier
                .align(Alignment.BottomEnd)
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            val far = camera.distanceFromHereOnScreen(content)?.let { it > camera.viewWidth / 3 } == true
            if (content.here != null) {
                MapButton(GuideGlyph.LOCATE, s.locate, if (far) MapInk.here else c.textPrimary) { camera.home(content, portrait) }
            }
            MapButton(GuideGlyph.PLUS, s.zoomIn, c.textPrimary, enabled = camera.canZoomIn) { camera.zoomBy(2.0) }
            MapButton(GuideGlyph.MINUS, s.zoomOut, c.textPrimary, enabled = camera.canZoomOut) { camera.zoomBy(0.5) }
        }
    }
}

@Composable
private fun MapButton(glyph: GuideGlyph, label: String, tint: Color, enabled: Boolean = true, onClick: () -> Unit) {
    val c = LocalTerminalColors.current
    Pressable(
        onClick = if (enabled) onClick else null,
        modifier = Modifier.size(TerminalTokens.Touch.regular),
        fill = c.surfacePanel.copy(alpha = 0.94f),
        description = label,
    ) { Glyph(glyph, 40.dp, if (enabled) tint else c.textMuted.copy(alpha = 0.5f)) }
}

/** 底图插画裁切：没有照片时，用底图上该点位附近的一块（终端体验设计 §7「内容缺失时的降级」） */
@Composable
fun BasemapCrop(source: TileSource, x: Double, y: Double, modifier: Modifier = Modifier) {
    val camera = remember(source) { MapCamera(source.basemap.width.toDouble(), source.basemap.height.toDouble()) }
    Canvas(
        modifier.onSizeChanged {
            camera.setView(it.width.toDouble(), it.height.toDouble())
            camera.moveTo(x, y, 1.0)
        },
    ) {
        camera.cx + camera.cy + camera.scale
        if (camera.viewWidth > 0) drawBasemap(source, camera)
    }
}

/** 景点详情（竖屏在地图下方，横屏为右侧 840 栏） */
@Composable
fun DetailPanel(content: GuideContent, session: GuideSession, poi: PackagePoi, tiles: TileSource, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val lang = session.lang
    val s = GuideStrings.of(lang)
    val title = content.title(poi, lang)
    val cat = content.categoryOf(poi)?.let { content.pick(it.names, lang)?.text }
    val summary = content.summary(poi, lang)
    val body = content.body(poi, lang)
    val hours = content.pick(poi.openHours, lang)
    val dir = content.mapDirection(poi)
    val here = content.here
    val meters = here?.let { content.metersBetween(it.first, it.second, poi.x, poi.y) }
    Column(modifier.padding(TerminalTokens.Safe.edge)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Pressable({ session.select(null) }, Modifier.height(TerminalTokens.Touch.regular), description = s.back) {
                Row(Modifier.padding(horizontal = 24.dp), verticalAlignment = Alignment.CenterVertically) {
                    Glyph(GuideGlyph.BACK, 36.dp, c.textPrimary)
                    Spacer(Modifier.width(8.dp))
                    Txt(s.back, TerminalType.item, c.textPrimary)
                }
            }
            Spacer(Modifier.weight(1f))
            if (cat != null) {
                Box(
                    Modifier
                        .clip(RoundedCornerShape(TerminalTokens.Radius.tag))
                        .background(c.surfaceRaised)
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                ) { Txt(cat, TerminalType.label, c.textSecondary) }
            }
        }
        Spacer(Modifier.height(32.dp))
        BasemapCrop(
            tiles,
            poi.x,
            poi.y,
            Modifier
                .fillMaxWidth()
                .height(320.dp)
                .clip(RoundedCornerShape(24.dp)),
        )
        Spacer(Modifier.height(32.dp))
        Txt(title.text, TerminalType.title, c.textPrimary, maxLines = 2)
        if (title.isFallbackFor(lang)) {
            Spacer(Modifier.height(8.dp))
            Txt(s.missingLang(GuideStrings.languageName(lang, lang)), TerminalType.label, c.textMuted)
        }
        Spacer(Modifier.height(16.dp))
        val position = listOfNotNull(
            dir?.let { s.position(s.directions[it]) },
            meters?.let { s.meters(((it / 10).roundToInt() * 10)) },
        ).joinToString(" · ")
        if (position.isNotEmpty()) Txt(position, TerminalType.body, c.textSecondary)
        (body ?: summary)?.let {
            Spacer(Modifier.height(24.dp))
            Txt(it.text, TerminalType.body, c.textPrimary, maxLines = 6)
        }
        Spacer(Modifier.height(32.dp))
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.lineHairline))
        Row(Modifier.fillMaxWidth().padding(vertical = 24.dp), verticalAlignment = Alignment.Top) {
            Txt(s.openHours, TerminalType.label, c.textMuted, modifier = Modifier.width(200.dp))
            Txt(hours?.text ?: s.openHoursMissing, TerminalType.body, if (hours != null) c.textPrimary else c.textSecondary)
        }
        Spacer(Modifier.weight(1f))
        // 主操作「到这去」：路网（M2 I3）发布前不可用，如实说明，不给假导航
        Pressable(null, Modifier.fillMaxWidth().height(TerminalTokens.Touch.primary), fill = c.surfaceRaised, description = s.goHere) {
            Txt(s.goHere, TerminalType.item, c.textMuted)
        }
        Spacer(Modifier.height(12.dp))
        Txt(s.goHereLater, TerminalType.label, c.textMuted, modifier = Modifier.align(Alignment.CenterHorizontally))
    }
}

/** 搜索：输入框 + 结果 + 低位全键盘（键 92×104，横屏右栏里收到 76×96） */
@Composable
fun SearchPanel(content: GuideContent, session: GuideSession, keyWidth: Dp, keyHeight: Dp, maxResults: Int, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(session.lang)
    val hits = content.search(session.query, session.lang, session.category)
    Column(modifier.padding(TerminalTokens.Safe.edge)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier
                    .weight(1f)
                    .height(TerminalTokens.Touch.primary)
                    .clip(RoundedCornerShape(TerminalTokens.Radius.control))
                    .background(c.surfaceRaised)
                    .padding(horizontal = 32.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Glyph(GuideGlyph.SEARCH, 40.dp, c.textSecondary)
                    Spacer(Modifier.width(20.dp))
                    if (session.query.isEmpty()) {
                        Txt(s.searchHint, TerminalType.body, c.textMuted, maxLines = 1)
                    } else {
                        Txt(session.query.uppercase(), TerminalType.item.copy(fontFamily = ZjMono), c.textPrimary, maxLines = 1)
                        Box(Modifier.padding(start = 4.dp).size(width = 3.dp, height = 40.dp).background(c.textPrimary))
                    }
                }
            }
            Spacer(Modifier.width(16.dp))
            Pressable({ session.closeSearch() }, Modifier.size(TerminalTokens.Touch.primary), description = s.done) {
                Glyph(GuideGlyph.CLOSE, 40.dp, c.textPrimary)
            }
        }
        Spacer(Modifier.height(16.dp))
        Column(Modifier.weight(1f)) {
            if (session.query.isNotEmpty() && hits.isEmpty()) {
                Txt(s.noResults, TerminalType.body, c.textSecondary, modifier = Modifier.padding(vertical = 24.dp))
            }
            for ((i, h) in hits.take(maxResults).withIndex()) {
                if (i > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(c.lineHairline))
                PoiRow(content, h.poi, session.lang, onClick = { session.select(h.poi.id) }, highlight = h.highlight)
            }
            if (session.query.isEmpty()) {
                NearbyList(content, session, maxResults)
            }
        }
        Spacer(Modifier.height(24.dp))
        Keyboard(keyWidth, keyHeight, s, onKey = { if (session.query.length < 24) session.query += it }, onDelete = { session.query = session.query.dropLast(1) }, onClear = { session.query = "" })
    }
}

@Composable
private fun Keyboard(keyWidth: Dp, keyHeight: Dp, s: GuideStrings, onKey: (Char) -> Unit, onDelete: () -> Unit, onClear: () -> Unit) {
    val c = LocalTerminalColors.current
    val rows = listOf("QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM")
    val gap = 8.dp
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(gap), horizontalAlignment = Alignment.CenterHorizontally) {
        for ((i, row) in rows.withIndex()) {
            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                for (ch in row) {
                    Pressable({ onKey(ch.lowercaseChar()) }, Modifier.size(keyWidth, keyHeight), fill = c.surfaceRaised, border = false, description = ch.toString()) {
                        Txt(ch.toString(), TerminalType.keyLabel, c.textPrimary)
                    }
                }
                if (i == 2) {
                    Pressable(onDelete, Modifier.size(keyWidth * 2 + gap, keyHeight), fill = c.surfacePanel, description = "⌫") {
                        Glyph(GuideGlyph.DELETE, 40.dp, c.textPrimary)
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
            for (d in "0123456789".take(5)) {
                Pressable({ onKey(d) }, Modifier.size(keyWidth, keyHeight), fill = c.surfaceRaised, border = false) {
                    Txt(d.toString(), TerminalType.keyLabel, c.textSecondary)
                }
            }
            Pressable(onClear, Modifier.size(keyWidth * 3 + gap * 2, keyHeight), fill = c.surfacePanel, description = s.clear) {
                Txt(s.clear, TerminalType.item, c.textPrimary)
            }
        }
    }
}

/** 闲置倒计时条：「即将回到首页」+ 秒数；任意触摸取消 */
@Composable
fun CountdownStrip(text: String, seconds: Int, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    Row(
        modifier
            .fillMaxWidth()
            .background(c.surfaceRaised)
            .padding(horizontal = TerminalTokens.Safe.edge, vertical = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Txt(text, TerminalType.body, c.textPrimary)
        Spacer(Modifier.weight(1f))
        Txt(seconds.toString(), TerminalType.title.copy(fontFamily = ZjMono), c.keyFigure)
    }
}

/**
 * 屏保：底图慢漂移（40–60 s 一个来回，平移 ≤ 屏宽 8%，缩放 1.00–1.06，终端体验设计 §10.5 慢动效例外）
 * + 远看大字。[driftPhase] 给测试固定帧用；null 时自己循环。
 */
@Composable
fun AttractScreen(content: GuideContent, nowMs: Long, driftPhase: Float? = null) {
    val c = LocalTerminalColors.current
    val camera = remember(content) { MapCamera(content.basemap.width.toDouble(), content.basemap.height.toDouble()) }
    val phase = if (driftPhase != null) {
        driftPhase
    } else {
        val t = rememberInfiniteTransition(label = "attract")
        val p by t.animateFloat(0f, 1f, infiniteRepeatable(tween(content.manifest.terminal.attractDriftMs.toInt(), easing = LinearEasing), RepeatMode.Reverse), label = "drift")
        if (content.manifest.terminal.attractMode.name == "STILL") 0f else p
    }
    LaunchedEffect(camera.viewWidth) {
        if (camera.viewWidth > 0) {
            val here = content.here ?: (content.basemap.width / 2.0 to content.basemap.height / 2.0)
            camera.moveTo(here.first, here.second, camera.minScale * 1.06)
        }
    }
    val dx = (phase - 0.5f) * 0.08f
    Box(Modifier.fillMaxSize().background(c.surfacePage)) {
        Box(
            Modifier
                .fillMaxSize()
                .graphicsLayer {
                    translationX = dx * size.width
                    val zoom = 1f + 0.06f * phase
                    scaleX = zoom
                    scaleY = zoom
                },
        ) {
            LocalMapEngine.current.Basemap(content, camera, interactive = false, modifier = Modifier.fillMaxSize())
            MarkerLayer(content, camera, content.defaultLanguage, GuideStrings.of(content.defaultLanguage).youAreHere, null, null, {}, showPois = false)
        }
        Txt(
            clock(nowMs, content.manifest.timeZone),
            TerminalType.display.copy(fontFamily = ZjMono),
            c.textPrimary,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(TerminalTokens.Safe.edge)
                .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
                .background(c.surfacePage.copy(alpha = 0.88f))
                .padding(horizontal = 32.dp, vertical = 12.dp),
        )
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .background(c.surfacePage.copy(alpha = 0.92f))
                .padding(horizontal = 64.dp, vertical = 56.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Txt(content.projectName(content.defaultLanguage), TerminalType.display, c.textPrimary, maxLines = 1)
            Txt(GuideStrings.of(content.defaultLanguage).touchToStart, TerminalType.body, c.textSecondary)
            Txt(
                content.languages.filter { it != content.defaultLanguage }.joinToString("  ·  ") { GuideStrings.of(it).touchToStart },
                TerminalType.label,
                c.textMuted,
                maxLines = 1,
            )
        }
    }
}

/**
 * 导览主界面（竖横屏完整；方屏用横屏布局）。树结构在模式之间保持不变：地图永远是同一位置的同一个节点，
 * 切换首页 / 搜索 / 详情只改尺寸与右侧（下方）面板，MapLibre 视图不重建。
 */
@Composable
fun GuideScreen(content: GuideContent, session: GuideSession, camera: MapCamera, nowMs: Long, idle: IdlePhase = IdlePhase.Active) {
    val c = LocalTerminalColors.current
    val metrics = LocalTerminalMetrics.current
    val portrait = metrics.layout.isPortraitFamily
    val tiles = remember(content.basemapFile) { TileSource(content.basemap, content.basemapFile) }
    val s = GuideStrings.of(session.lang)
    if (session.mode == GuideMode.ATTRACT) {
        AttractScreen(content, nowMs)
        return
    }
    val selected = session.selected
    Box(Modifier.fillMaxSize().background(c.surfacePage)) {
        Column(Modifier.fillMaxSize()) {
            GuideTopBar(content, session, nowMs)
            if (portrait) {
                val mapModifier = when {
                    session.mode == GuideMode.DETAIL && selected != null -> Modifier.fillMaxWidth().height(((metrics.heightPx / (metrics.widthPx / 1080f)) - 112f).dp / 3)
                    else -> Modifier.fillMaxWidth().weight(1f)
                }
                MapPane(content, session, camera, mapModifier)
                when {
                    session.mode == GuideMode.DETAIL && selected != null ->
                        DetailPanel(content, session, selected, tiles, Modifier.fillMaxWidth().weight(1f))
                    session.mode == GuideMode.SEARCH ->
                        SearchPanel(content, session, 92.dp, 104.dp, 3, Modifier.fillMaxWidth().height(1000.dp))
                    else -> HomePanelPortrait(content, session)
                }
            } else {
                Row(Modifier.fillMaxWidth().weight(1f)) {
                    MapPane(content, session, camera, Modifier.weight(1f).fillMaxHeight())
                    val panelWidth = if (session.mode == GuideMode.HOME) (if (metrics.layout.name == "SQUARE") 600.dp else 720.dp) else 840.dp
                    Box(Modifier.width(panelWidth).fillMaxHeight().background(c.surfacePanel)) {
                        when {
                            session.mode == GuideMode.DETAIL && selected != null ->
                                DetailPanel(content, session, selected, tiles, Modifier.fillMaxSize())
                            session.mode == GuideMode.SEARCH ->
                                SearchPanel(content, session, 68.dp, 88.dp, 3, Modifier.fillMaxSize())
                            else -> HomePanelLandscape(content, session)
                        }
                    }
                }
            }
        }
        if (idle is IdlePhase.Countdown) CountdownStrip(s.returning, idle.secondsLeft, Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun HomePanelPortrait(content: GuideContent, session: GuideSession) {
    val s = GuideStrings.of(session.lang)
    val modules = content.manifest.terminal.modules
    Column(Modifier.fillMaxWidth().padding(TerminalTokens.Safe.edge)) {
        if (modules.search) {
            SearchEntry(s.searchHint, { session.openSearch() })
            Spacer(Modifier.height(24.dp))
        }
        if (modules.categories) {
            CategoryGrid(content, session, columns = 6, tileHeight = 136.dp)
            Spacer(Modifier.height(32.dp))
        }
        if (modules.nearby) NearbyList(content, session, max = 3)
    }
}

@Composable
private fun HomePanelLandscape(content: GuideContent, session: GuideSession) {
    val s = GuideStrings.of(session.lang)
    val modules = content.manifest.terminal.modules
    // 上部「附近」是看的，下部分类与搜索是按的：常用操作压在右栏下半，落在低位操作带里
    Column(Modifier.fillMaxSize().padding(TerminalTokens.Safe.edge)) {
        if (modules.nearby) NearbyList(content, session, max = 4, modifier = Modifier.weight(1f)) else Spacer(Modifier.weight(1f))
        if (modules.categories) {
            CategoryGrid(content, session, columns = 3, tileHeight = 112.dp)
            Spacer(Modifier.height(24.dp))
        }
        if (modules.search) SearchEntry(s.searchHint, { session.openSearch() })
    }
}
