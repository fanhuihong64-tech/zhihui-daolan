package com.zhijing.terminal.guide

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.foundation.border
import androidx.compose.runtime.mutableFloatStateOf
import com.zhijing.terminal.ui.theme.ZjEase
import com.zhijing.core.content.GuideAudio
import java.io.File
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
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
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.MarkerPlanner
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.generated.pkg.PackageAttractMode
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.core.map.ConnectorRoute
import com.zhijing.core.map.ViewInsets
import com.zhijing.core.map.ViewPoint
import com.zhijing.terminal.guide.map.LocalMapEngine
import com.zhijing.terminal.guide.map.LocalMarkerFeed
import com.zhijing.terminal.guide.map.MapChrome
import com.zhijing.terminal.guide.map.MapInk
import com.zhijing.terminal.guide.map.MapRecenter
import com.zhijing.terminal.guide.map.MarkerFeed
import com.zhijing.terminal.guide.map.MarkerLayer
import com.zhijing.terminal.guide.map.TileSource
import com.zhijing.terminal.guide.map.drawBasemap
import com.zhijing.terminal.guide.map.edgeFill
import com.zhijing.terminal.guide.map.labelWidth
import com.zhijing.terminal.guide.map.trackMapTouches
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.objects.ZjCard
import com.zhijing.terminal.ui.objects.ZjSlot
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjMono
import kotlin.math.roundToInt

/** 地图区：底图引擎 + 叠加层 + 左上「北」+ 右下 +/−/回到您在这里（各 96） */
@Composable
fun MapPane(content: GuideContent, session: GuideSession, camera: MapCamera, modifier: Modifier = Modifier, nav: NavView? = null, flowPhase: Float? = null) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(session.lang)
    val portrait = LocalTerminalMetrics.current.layout.isPortraitFamily
    val engine = LocalMapEngine.current
    val reduced = reducedMotion()
    val navigating = session.mode == GuideMode.NAV && nav != null
    // 开始导航：缩放到能完整看到全程（含「您在这里」与各站），右侧让出按钮列与目的地名牌
    val destTitle = if (navigating) nav!!.ordered.lastOrNull()?.let { content.title(it, session.lang).text } else null
    val destPrinted = if (navigating) nav!!.ordered.lastOrNull()?.labelPrinted == true else true
    val density = LocalDensity.current.density
    val labelRoom = if (destTitle != null && !destPrinted) {
        MarkerPlanner.MARKER_SELECTED / 2 + MarkerPlanner.LABEL_GAP + labelWidth(destTitle, LocalDensity.current.fontScale)
    } else {
        0f
    }
    // 取景让位（设计单位 → 屏幕像素）：右下按钮列整列让出，多空间时竖屏左侧再让出切换条；
    // 四周留 [MapChrome.FIT_PAD]，底图上印刷的点位名称不贴边被裁（T13 c/d 档 GATE A、VIEW C 被裁、被按钮盖）。
    val pad = (MapChrome.FIT_PAD * density).toDouble()
    val railInset = if (portrait && content.multiSpace) ((MapChrome.SPACE_RAIL_WIDTH + MapChrome.MARGIN) * density).toDouble() else 0.0
    val insets = remember(navigating, labelRoom, density, portrait, content.multiSpace) {
        ViewInsets(
            top = pad,
            left = pad + railInset,
            bottom = pad,
            right = (maxOf(labelRoom, MapChrome.DOCK_INSET) * density).toDouble() + pad,
        )
    }
    LaunchedEffect(camera.viewWidth, camera.viewHeight, session.homeRevision, insets) {
        if (camera.viewWidth > 0 && session.mode != GuideMode.NAV && (!camera.initialized || session.selectedId == null)) camera.home(content, portrait, insets)
    }
    // 选中点位：相机平滑飞过去把它移到画面中上部（第七件·4）；系统减动效时直接到位
    LaunchedEffect(session.selectedId, camera.viewHeight) {
        if (session.mode != GuideMode.NAV) session.selected?.let {
            if (reduced) camera.focus(it.x, it.y) else camera.focusAnimated(it.x, it.y)
        }
    }
    LaunchedEffect(session.navRevision, nav?.reachable, camera.viewWidth, camera.viewHeight, insets) {
        if (!navigating || camera.viewWidth <= 0) return@LaunchedEffect
        camera.fit(content, nav!!.fitPoints(content), insets)
        camera.initialized = true
    }
    // 无操作 N 秒自动回中（默认视角 / 路线整段进视野），规则在 :core MapViewport
    MapRecenter(content, session, camera, nav, insets)
    // 终点收尾几何：按缩放 0.05 一档算（拖动 / 缩放中不必逐帧重算），实线截在印字区外，虚线最短指到标记锚点
    val endScale by remember(camera) { derivedStateOf { (camera.scale * 20).roundToInt() / 20.0 } }
    val routeEnd = remember(nav, endScale, density) { nav?.end(endScale, density.toDouble()) }
    // 途经点的底图印字也要让路线断开：所有名字已印在底图上的点位，在字框（+4dp 安全边）处断开。
    // t38 只保护终点；去 VIEW C 会路过 HALL B，不处理就会从「HALL B」中间穿过去。
    val printedLabelBoxes = remember(content, endScale, density) {
        val margin = if (endScale > 0.0) 4.0 * density / endScale else 0.0
        content.pois.filter { it.labelPrinted }.map {
            ConnectorRoute.labelBox(ViewPoint(it.x, it.y)).grown(margin)
        }
    }
    val lines = if (navigating) {
        routeEnd?.let { end ->
            ConnectorRoute.splitAt(
                lines = end.lines.map { line -> line.map { ViewPoint(it.first, it.second) } },
                boxes = printedLabelBoxes,
            ).map { line -> line.map { it.x to it.y } }
        } ?: emptyList()
    } else {
        emptyList()
    }
    // GL 标记的数据通道：MarkerLayer 写、引擎读（后备渲染器不读，照旧自己画）
    val markerFeed = remember { MarkerFeed() }
    Box(modifier.background(camera.edgeColor?.let { edgeFill(it) } ?: c.surfacePage).trackMapTouches(camera)) {
        CompositionLocalProvider(
            LocalRouteLine provides lines,
            LocalRouteConnector provides routeEnd?.connector,
            LocalMarkerFeed provides markerFeed,
        ) {
            engine.Basemap(content, camera, interactive = true, modifier = Modifier.fillMaxSize())
        }
        if (navigating) RouteLayer(nav!!, routeEnd!!.copy(lines = lines), camera, drawLine = !engine.drawsRoute, flowPhase = flowPhase)
        CompositionLocalProvider(LocalMarkerFeed provides markerFeed) {
            MarkerLayer(
                content = content,
                camera = camera,
                lang = session.lang,
                hereLabel = s.youAreHere,
                categoryKey = if (navigating) null else session.category,
                selectedId = if (navigating) nav!!.ordered.lastOrNull()?.id else session.selectedId,
                onSelect = { if (!navigating) session.select(it) },
            )
        }
        // 北：手绘图不旋转，左上固定一个指示，方便对照（终端体验设计 §4.2）
        Column(
            Modifier
                .align(Alignment.TopStart)
                .padding(MapChrome.MARGIN.dp)
                .clip(RoundedCornerShape(TerminalTokens.Radius.control))
                .background(c.surfacePanel.copy(alpha = 0.92f))
                .padding(horizontal = 18.dp, vertical = 12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Glyph(GuideGlyph.NORTH, 36.dp, c.textPrimary)
            Txt(s.north, TerminalType.label, c.textSecondary)
        }
        // 设备位还没标位置（内容包里本机位置为空）：地图左下角常驻小字说明，标好后自动消失；
        // 不进 GL 是因为这行字属于界面提示而非地图内容，且后备渲染器也要一致显示。
        // 语言面板 / 扫码面板是盖住下半屏的浮层：浮层打开时收起贴底的按钮与说明，免得被面板切一半。
        val overlay = session.langPanelOpen || session.takeawayOpen
        if (portrait) {
            // 竖屏：切换条贴地图左下，无位置提示叠在它上面
            Column(
                Modifier.align(Alignment.BottomStart).padding(MapChrome.MARGIN.dp),
                verticalArrangement = Arrangement.spacedBy(MapChrome.SPACE_RAIL_GAP.dp),
            ) {
                if (content.here == null && !overlay) {
                    Box(
                        Modifier
                            .clip(RoundedCornerShape(TerminalTokens.Radius.control))
                            .background(c.surfacePanel.copy(alpha = 0.92f))
                            .padding(horizontal = 18.dp, vertical = 12.dp),
                    ) { Txt(s.noPositionHint, TerminalType.caption, c.textSecondary) }
                }
                if (!overlay) SpaceRail(content, session)
            }
        } else {
            if (content.here == null && !overlay) {
                Box(
                    Modifier
                        .align(Alignment.BottomStart)
                        .padding(MapChrome.MARGIN.dp)
                        .clip(RoundedCornerShape(TerminalTokens.Radius.control))
                        .background(c.surfacePanel.copy(alpha = 0.92f))
                        .padding(horizontal = 18.dp, vertical = 12.dp),
                ) { Txt(s.noPositionHint, TerminalType.caption, c.textSecondary) }
            }
        }
        // 右下控件列：多空间时切换条并入这一列（定位按钮上方，同宽同间距），下面是定位/放大/缩小三颗按钮。
        // 一列控件只占一条竖带，横屏不再单独悬在地图右缘中间压地图内容。
        Column(
            Modifier
                .align(Alignment.BottomEnd)
                .padding(MapChrome.MARGIN.dp),
            verticalArrangement = Arrangement.spacedBy(MapChrome.GAP.dp),
        ) {
            if (!overlay) {
                if (portrait) Unit else SpaceRail(content, session)
                val far = camera.distanceFromHereOnScreen(content)?.let { it > camera.viewWidth / 3 } == true
                if (content.here != null) {
                    MapButton(GuideGlyph.LOCATE, s.locate, if (far) MapInk.here else c.textPrimary) { camera.home(content, portrait, insets) }
                }
                MapButton(GuideGlyph.PLUS, s.zoomIn, c.textPrimary, enabled = camera.canZoomIn) { camera.zoomBy(2.0) }
                MapButton(GuideGlyph.MINUS, s.zoomOut, c.textPrimary, enabled = camera.canZoomOut) { camera.zoomBy(0.5) }
            }
        }
    }
}

@Composable
private fun MapButton(glyph: GuideGlyph, label: String, tint: Color, enabled: Boolean = true, onClick: () -> Unit) {
    val c = LocalTerminalColors.current
    ZjButton(
        ZjButtonVariant.Secondary,
        if (enabled) onClick else null,
        Modifier.size(MapChrome.BUTTON.dp).semantics { contentDescription = label },
        enabled = enabled,
        height = MapChrome.BUTTON.dp,
        horizontalPadding = 0.dp,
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

/** 景点详情（竖屏在地图下方，横屏为右侧 840 栏）：方形小地图与标题并排、图片视频轮播、讲解播放条、多语言正文（栏内滚动）、开放时间 */
@Composable
fun DetailPanel(content: GuideContent, session: GuideSession, poi: PackagePoi, tiles: TileSource, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val compact = !LocalTerminalMetrics.current.layout.isPortraitFamily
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
    val audio = content.audio(poi, lang)
    Column(modifier.padding(LocalTerminalMetrics.current.edge)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            ZjButton(
                ZjButtonVariant.Secondary,
                { session.select(null) },
                Modifier.height(TerminalTokens.Touch.regular),
                height = TerminalTokens.Touch.regular,
                contentSpacing = 8.dp,
            ) {
                Glyph(GuideGlyph.BACK, 36.dp, c.textPrimary)
                ZjButtonLabel(s.back)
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
        Spacer(Modifier.height(if (compact) 24.dp else 32.dp))
        val mediaModifier = Modifier
            .fillMaxWidth()
            .height(if (compact) 200.dp else 320.dp)
            .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
        // R25：存过 blocks 编排时不在这里放整组轮播，媒体/图集/讲解/正文都到下面按 blocks 顺序逐段渲染；
        // 没存过编排（旧包/未排过）时维持原来的整组轮播。
        val ordered = !poi.blocks.isNullOrEmpty()
        val position = listOfNotNull(
            dir?.let { s.position(s.directions[it]) },
            meters?.let { s.meters(((it / 10).roundToInt() * 10)) },
        ).joinToString(" · ")
        // 方形小地图 + 标题（第七件·4）：详情里的地图退成标题旁的方形小块——竖屏在标题左侧、横屏左图右文；
        // 点位在小地图正中，用朱砂点标出（朱砂只给「当前选中」）。有照片 / 视频时轮播在标题行下方整幅放。
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
            Box(
                Modifier
                    .size(DetailTransition.thumbSizeDp(compact).dp)
                    .clip(RoundedCornerShape(TerminalTokens.Radius.panel)),
            ) {
                BasemapCrop(tiles, poi.x, poi.y, Modifier.fillMaxSize())
                Box(
                    Modifier
                        .align(Alignment.Center)
                        .size(20.dp)
                        .clip(CircleShape)
                        .background(c.keyFigure)
                        .border(3.dp, Color.White, CircleShape),
                )
            }
            Spacer(Modifier.width(24.dp))
            Column(Modifier.weight(1f)) {
                Txt(title.text, TerminalType.title, if (poi.closed == true) c.textMuted else c.textPrimary, maxLines = 2)
                if (poi.closed == true) {
                    Spacer(Modifier.height(12.dp))
                    val reason = poi.closedReason?.let { content.pick(it, lang)?.text }
                    Txt(
                        listOfNotNull(s.temporarilyClosed, reason).joinToString(" · "),
                        TerminalType.body,
                        c.textMuted,
                    )
                }
                if (title.isFallbackFor(lang)) {
                    Spacer(Modifier.height(8.dp))
                    Txt(s.missingLang(GuideStrings.languageName(lang, lang)), TerminalType.label, c.textMuted)
                }
                if (position.isNotEmpty()) {
                    Spacer(Modifier.height(12.dp))
                    Txt(position, TerminalType.body, c.textSecondary)
                }
            }
        }
        if (!ordered) {
            // 图片视频按后台编排轮播（PoiMedia.kt）；一项都没有时不占位（小地图已在标题旁）
            if (PoiMediaCarousel(content, poi, lang, mediaModifier)) {
                Spacer(Modifier.height(if (compact) 24.dp else 32.dp))
            }
        }
        // 正文（没有时用简介）；语种回退时在段首标注
        val text = body ?: summary
        if (!ordered) {
            if (audio != null) {
                Spacer(Modifier.height(if (compact) 20.dp else 28.dp))
                NarrationBar(poi.id, audio, lang)
            }
            Column(
                Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .verticalScroll(rememberScrollState()),
            ) {
                if (text != null) {
                    Spacer(Modifier.height(if (compact) 20.dp else 28.dp))
                    if (text.isFallbackFor(lang) && !title.isFallbackFor(lang)) {
                        Txt(s.missingLang(GuideStrings.languageName(lang, lang)), TerminalType.label, c.textMuted)
                        Spacer(Modifier.height(8.dp))
                    }
                    Txt(text.text, TerminalType.body, c.textPrimary)
                }
            }
        } else {
            // 按 blocks 顺序逐段编排（编排规则在 :core PoiBlockPlan，含图集块与失效引用剔除）：
            // 整段区域滚动，段与段之间统一间距；某一段没有内容（没讲解、没正文）就不占位。
            Column(
                Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(if (compact) 20.dp else 28.dp),
            ) {
                Spacer(Modifier.height(4.dp))
                for (section in com.zhijing.core.content.PoiBlockPlan.plan(poi)) {
                    when (section) {
                        is com.zhijing.core.content.PoiBlockPlan.Section.Text -> {
                            if (text != null) {
                                Column {
                                    if (text.isFallbackFor(lang) && !title.isFallbackFor(lang)) {
                                        Txt(s.missingLang(GuideStrings.languageName(lang, lang)), TerminalType.label, c.textMuted)
                                        Spacer(Modifier.height(8.dp))
                                    }
                                    Txt(text.text, TerminalType.body, c.textPrimary)
                                }
                            }
                        }
                        is com.zhijing.core.content.PoiBlockPlan.Section.Audio -> {
                            if (audio != null) NarrationBar(poi.id, audio, lang)
                        }
                        is com.zhijing.core.content.PoiBlockPlan.Section.Media -> {
                            val ref = section.ref
                            val single = if (poi.videos.orEmpty().any { it.file == ref.file }) {
                                poi.copy(images = emptyList(), videos = listOf(ref), playback = null)
                            } else {
                                poi.copy(images = listOf(ref), videos = emptyList(), playback = null)
                            }
                            if (!PoiMediaCarousel(content, single, lang, mediaModifier)) {
                                BasemapCrop(tiles, poi.x, poi.y, mediaModifier)
                            }
                        }
                        is com.zhijing.core.content.PoiBlockPlan.Section.Gallery -> {
                            GalleryBlock(content, section.refs, compact)
                        }
                    }
                }
                Spacer(Modifier.height(4.dp))
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.lineHairline))
        Row(Modifier.fillMaxWidth().padding(vertical = if (compact) 16.dp else 24.dp), verticalAlignment = Alignment.Top) {
            Txt(s.openHours, TerminalType.label, c.textMuted, modifier = Modifier.width(200.dp))
            Txt(hours?.text ?: s.openHoursMissing, TerminalType.body, if (hours != null) c.textPrimary else c.textSecondary)
        }
        // 主操作「到这去」：有路网且起点、目的地都接上时可用；否则如实说明，不给假导航
        DetailActions(content, session, poi)
    }
}

/**
 * 图集块（R25）：blocks 里 gallery 的图片按顺序两列平铺（最后一张落单时占满整行），
 * 文件不在本地的跳过（PoiBlockPlan 已按 id 对位，这里再按文件存在兜底）。
 */
@Composable
fun GalleryBlock(content: GuideContent, refs: List<com.zhijing.core.generated.pkg.PackageMediaRef>, compact: Boolean) {
    val files = refs.mapNotNull { ref -> content.pkg.file(ref.file).takeIf { it.isFile } }
    if (files.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        for (row in files.chunked(2)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                for (file in row) {
                    PoiImage(
                        file,
                        Modifier
                            .weight(1f)
                            .height(if (compact) 160.dp else 240.dp)
                            .clip(RoundedCornerShape(TerminalTokens.Radius.panel)),
                    )
                }
                if (row.size == 1 && files.size > 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

/** 点位图片（包里的本地 WebP / JPEG）：解码一次，按容器裁切填满；解不开时什么都不画（底色兜底） */
@Composable
fun PoiImage(file: File, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val bitmap = remember(file) { runCatching { BitmapFactory.decodeFile(file.path)?.asImageBitmap() }.getOrNull() }
    Box(modifier.background(c.surfaceRaised)) {
        if (bitmap != null) Image(bitmap, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
    }
}

private fun mmss(ms: Long): String {
    val total = (ms / 1000).coerceAtLeast(0)
    return "%d:%02d".format(total / 60, total % 60)
}

private fun speedLabel(speed: Float): String =
    if (speed == speed.toInt().toFloat()) "${speed.toInt()}.0×" else "${speed.toString().trimEnd('0')}×"

/**
 * 讲解播放条：96 圆形播放 / 暂停键（主操作色）、可拖动进度、已播 / 总长、倍速（1.0 → 1.25 → 1.5 → 0.75）。
 * 缺所选语种时按回退链放别的语种，并写明「暂无韩文讲解，播放英文」。
 */
@Composable
fun NarrationBar(poiId: String, audio: GuideAudio, lang: String, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(lang)
    val player = LocalNarration.current
    val idle = remember { kotlinx.coroutines.flow.MutableStateFlow(NarrationState()) }
    val state by (player?.state ?: idle).collectAsState()
    val key = "$poiId|${audio.lang}"
    val mine = state.key == key
    val playing = mine && state.playing
    val duration = (if (mine && state.durationMs > 0) state.durationMs else audio.durationMs ?: 0L).coerceAtLeast(0L)
    val position = if (mine) state.positionMs.coerceIn(0L, duration.coerceAtLeast(0L)) else 0L
    val speed = state.speed
    ZjCard(
        modifier = modifier.fillMaxWidth(),
        contentPadding = 12.dp,
    ) {
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ZjButton(
            ZjButtonVariant.Secondary,
            {
                val p = player ?: return@ZjButton
                if (mine) p.toggle() else p.play(audio.file, key, audio.durationMs)
            },
            Modifier
                .size(TerminalTokens.Touch.regular)
                .semantics { contentDescription = if (playing) s.pause else s.play },
            height = TerminalTokens.Touch.regular,
            horizontalPadding = 0.dp,
            contentSpacing = 0.dp,
        ) {
            Glyph(if (playing) GuideGlyph.PAUSE else GuideGlyph.PLAY, 44.dp, c.textPrimary)
        }
        Spacer(Modifier.width(20.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Txt(s.narration, TerminalType.item, c.textPrimary)
                Spacer(Modifier.width(12.dp))
                Txt(GuideStrings.languageName(audio.lang, lang), TerminalType.label, c.textSecondary)
                Spacer(Modifier.weight(1f))
                Txt("${mmss(position)} / ${mmss(duration)}", TerminalType.monoLabel, c.textSecondary)
            }
            Spacer(Modifier.height(4.dp))
            SeekBar(
                fraction = if (duration > 0) position.toFloat() / duration else 0f,
                enabled = mine && duration > 0,
                onSeek = { f -> player?.seekTo((f * duration).toLong()) },
            )
            if (audio.fallback) {
                Txt(
                    s.narrationFallback(GuideStrings.languageName(lang, lang), GuideStrings.languageName(audio.lang, lang)),
                    TerminalType.label,
                    c.textMuted,
                )
            }
        }
        Spacer(Modifier.width(16.dp))
        ZjButton(
            ZjButtonVariant.Secondary,
            { player?.setSpeed(NarrationPlayback.nextSpeed(speed)) },
            Modifier.width(120.dp).semantics { contentDescription = s.speed },
            height = TerminalTokens.Touch.min + 8.dp,
            horizontalPadding = 0.dp,
        ) { ZjButtonLabel(speedLabel(speed), TerminalType.monoLabel) }
    }
    }
}

/** 进度条：轨道 8、圆点 28，触控区 56 高；点按或拖动跳转 */
@Composable
private fun SeekBar(fraction: Float, enabled: Boolean, onSeek: (Float) -> Unit) {
    val c = LocalTerminalColors.current
    var width by remember { mutableIntStateOf(1) }
    val f = fraction.coerceIn(0f, 1f)
    Box(
        Modifier
            .fillMaxWidth()
            .height(56.dp)
            .onSizeChanged { width = it.width.coerceAtLeast(1) }
            .then(
                if (enabled) {
                    Modifier
                        .pointerInput(Unit) { detectTapGestures { onSeek((it.x / width).coerceIn(0f, 1f)) } }
                        .pointerInput(Unit) {
                            detectHorizontalDragGestures { change, _ -> onSeek((change.position.x / width).coerceIn(0f, 1f)) }
                        }
                } else {
                    Modifier
                },
            ),
        contentAlignment = Alignment.CenterStart,
    ) {
        Canvas(Modifier.fillMaxWidth().height(28.dp)) {
            val y = size.height / 2
            val track = 8.dp.toPx()
            drawLine(c.lineHairline, Offset(track / 2, y), Offset(size.width - track / 2, y), strokeWidth = track, cap = StrokeCap.Round)
            val x = (size.width - track) * f + track / 2
            if (f > 0f) drawLine(c.actionFill, Offset(track / 2, y), Offset(x, y), strokeWidth = track, cap = StrokeCap.Round)
            if (enabled) drawCircle(c.actionFill, radius = 14.dp.toPx(), center = Offset(x, y))
        }
    }
}

/** 搜索：输入框 + 结果 + 低位全键盘（键 92×104，横屏右栏里收到 76×96） */
@Composable
fun SearchPanel(content: GuideContent, session: GuideSession, keyWidth: Dp, keyHeight: Dp, maxResults: Int, modifier: Modifier = Modifier) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(session.lang)
    val hits = content.search(session.query, session.lang, session.category)
    Column(modifier.padding(LocalTerminalMetrics.current.edge)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            ZjSlot(
                id = "guide-search",
                modifier = Modifier.weight(1f),
                filled = session.query.isNotEmpty(),
                minHeight = TerminalTokens.Touch.primary,
                horizontalPadding = TerminalTokens.Space.block,
                verticalPadding = 12.dp,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Glyph(GuideGlyph.SEARCH, 40.dp, c.textSecondary)
                    Spacer(Modifier.width(TerminalTokens.Space.row))
                    if (session.query.isEmpty()) {
                        Txt(s.searchHint, TerminalType.body, c.textMuted, maxLines = 1)
                    } else {
                        Txt(session.query.uppercase(), TerminalType.item.copy(fontFamily = ZjMono), c.textPrimary, maxLines = 1)
                        Box(Modifier.padding(start = 4.dp).size(width = 3.dp, height = 40.dp).background(c.textPrimary))
                    }
                }
            }
            Spacer(Modifier.width(16.dp))
            ZjButton(
                ZjButtonVariant.Secondary,
                { session.closeSearch() },
                Modifier
                    .size(TerminalTokens.Touch.primary)
                    .semantics { contentDescription = s.done },
                height = TerminalTokens.Touch.primary,
                horizontalPadding = 0.dp,
            ) { Glyph(GuideGlyph.CLOSE, 40.dp, c.textPrimary) }
        }
        Spacer(Modifier.height(16.dp))
        Column(Modifier.weight(1f)) {
            if (session.query.isNotEmpty() && hits.isEmpty()) {
                Txt(s.noResults, TerminalType.body, c.textSecondary, modifier = Modifier.padding(vertical = 24.dp))
            }
            for ((i, h) in hits.take(maxResults).withIndex()) {
                if (i > 0) RowDivider()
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
    val rows = listOf("QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM", "1234567890")
    val gap = 8.dp
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(gap), horizontalAlignment = Alignment.CenterHorizontally) {
        for ((i, row) in rows.withIndex()) {
            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                for (ch in row) {
                    ZjButton(
                        ZjButtonVariant.Secondary,
                        { onKey(ch.lowercaseChar()) },
                        Modifier
                            .size(keyWidth, keyHeight)
                            .semantics { contentDescription = ch.toString() },
                        height = keyHeight,
                        horizontalPadding = 0.dp,
                    ) { ZjButtonLabel(ch.toString(), TerminalType.keyLabel) }
                }
                if (i == 1) {
                    ZjButton(
                        ZjButtonVariant.Secondary,
                        onClear,
                        Modifier
                            .size(keyWidth, keyHeight)
                            .semantics { contentDescription = s.clear },
                        height = keyHeight,
                        horizontalPadding = 0.dp,
                    ) { ZjButtonLabel(s.clear, TerminalType.label) }
                }
                if (i == 2) {
                    ZjButton(
                        ZjButtonVariant.Secondary,
                        onDelete,
                        Modifier
                            .size(keyWidth * 2 + gap, keyHeight)
                            .semantics { contentDescription = "⌫" },
                        height = keyHeight,
                        horizontalPadding = 0.dp,
                    ) { Glyph(GuideGlyph.DELETE, 40.dp, c.textPrimary) }
                }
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
            .padding(horizontal = LocalTerminalMetrics.current.edge, vertical = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Txt(text, TerminalType.body, c.textPrimary)
        Spacer(Modifier.weight(1f))
        Txt(seconds.toString(), TerminalType.title.copy(fontFamily = ZjMono), c.keyFigure)
    }
}

/**
 * 屏保：底图慢漂移（40–60 s 一个来回，平移 ≤ 屏宽 8%，缩放 1.00–1.06，终端体验设计 §10.5 慢动效例外）
 * + 远看大字；定制开了亮点轮播时在大字上方轮播有图的点位。漂移时长、静止 / 漂移取终端定制。[driftPhase] 给测试固定帧用；null 时自己循环。
 */
@Composable
fun AttractScreen(content: GuideContent, nowMs: Long, driftPhase: Float? = null) {
    val c = LocalTerminalColors.current
    val ui = content.uiDefaultLanguage
    val camera = remember(content) { MapCamera(content.basemap.width.toDouble(), content.basemap.height.toDouble()) }
    val phase = if (driftPhase != null) {
        driftPhase
    } else {
        val t = rememberInfiniteTransition(label = "attract")
        val p by t.animateFloat(0f, 1f, infiniteRepeatable(tween(content.custom.attract.driftMs, easing = LinearEasing), RepeatMode.Reverse), label = "drift")
        if (content.custom.attract.mode == PackageAttractMode.STILL) 0f else p
    }
    LaunchedEffect(camera.viewWidth) {
        if (camera.viewWidth > 0) {
            val here = content.here ?: (content.basemap.width / 2.0 to content.basemap.height / 2.0)
            camera.moveTo(here.first, here.second, camera.minScale * 1.06)
        }
    }
    val dx = (phase - 0.5f) * 0.08f
    val attractFeed = remember { MarkerFeed() }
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
            CompositionLocalProvider(LocalMarkerFeed provides attractFeed) {
                LocalMapEngine.current.Basemap(content, camera, interactive = false, modifier = Modifier.fillMaxSize())
                MarkerLayer(content, camera, ui, GuideStrings.of(ui).youAreHere, null, null, {}, showPois = false)
            }
        }
        // 品牌 Logo（屏保大版）：项目设了才出现，与待机播放同一位置
        val dark = isDarkSurface()
        remember(content, dark) { content.brandLogoFile(dark, topbar = false) }?.let { logo ->
            BrandLogo(
                logo,
                maxWidth = 420.dp,
                maxHeight = 96.dp,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(LocalTerminalMetrics.current.edge)
                    .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
                    .background(c.surfacePage.copy(alpha = 0.88f))
                    .padding(horizontal = 24.dp, vertical = 12.dp),
            )
        }
        Txt(
            clock(nowMs, content.manifest.timeZone),
            TerminalType.display.copy(fontFamily = ZjMono),
            c.textPrimary,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(LocalTerminalMetrics.current.edge)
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
            if (content.custom.attract.highlights) AttractHighlights(content, content.custom.attract.carouselMs, ui)
            StandbyNoticeBanner(content, nowMs, ui)
            Txt(content.projectName(ui), TerminalType.display, c.textPrimary, maxLines = 1)
            // 品牌欢迎语：没填就不占位
            content.welcome(ui)?.let { Txt(it, TerminalType.title, c.textSecondary, maxLines = 2) }
            Txt(GuideStrings.of(ui).touchToStart, TerminalType.body, c.textSecondary)
            Txt(
                content.languages.filter { it != ui }.joinToString("  ·  ") { GuideStrings.of(it).touchToStart },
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
 * [topBarAssist] 是顶栏工具区里的求助按钮（第七件·6，由宿主传入；没有求助能力时为 null）。
 */
@Composable
fun GuideScreen(content: GuideContent, session: GuideSession, camera: MapCamera, nowMs: Long, idle: IdlePhase = IdlePhase.Active, flowPhase: Float? = null, topBarAssist: (@Composable () -> Unit)? = null) {
    val c = LocalTerminalColors.current
    val metrics = LocalTerminalMetrics.current
    val portrait = metrics.layout.isPortraitFamily
    val layout = content.custom.layoutFor(portrait)
    val tiles = remember(content.basemapFile) { TileSource(content.basemap, content.basemapFile) }
    val s = GuideStrings.of(session.lang)
    val reduced = reducedMotion()
    if (session.mode == GuideMode.ATTRACT) {
        AttractScreen(content, nowMs)
        return
    }
    val selected = session.selected
    val nav = remember(content, session.navStops, session.navTour, session.routeChoice) {
        planNav(content, session, clock(nowMs, content.manifest.timeZone).ifEmpty { null })
    }
    val navigating = session.mode == GuideMode.NAV && nav != null
    // 详情布局过渡（第七件·4）：竖屏地图高度、横屏右栏宽度都按 280 ms 平滑变化，地图随之平滑缩小 / 恢复；
    // 系统减动效时 snap 瞬切。返回首页 / 其它模式时同一条动画反向走完。
    val layoutSpec = if (reduced) snap<Dp>() else tween<Dp>(DetailTransition.DURATION_MS, easing = ZjEase)
    Box(Modifier.fillMaxSize().background(c.surfacePage)) {
        Column(Modifier.fillMaxSize()) {
            GuideTopBar(content, session, nowMs, assistButton = topBarAssist)
            if (portrait) {
                val screenUnits = (metrics.heightPx / (metrics.widthPx / 1080f)) - 112f
                // 竖屏地图高度：首页按模板取 MapShare 的比例，导航页统一 60%（第 5 条）
                val homeMapHeight = portraitMapHeight(content, layout, metrics.widthPx, metrics.heightPx, screenUnits)
                // 有定高（详情 / 常用语 / 导航 / 首页）时套一层 animateContentSize：高度变化平滑过渡。
                val mapFixedHeight: Dp? = when {
                    session.mode == GuideMode.DETAIL && selected != null -> screenUnits.dp / 3
                    session.mode == GuideMode.PHRASES -> screenUnits.dp / 4
                    navigating -> (screenUnits * MapShare.PORTRAIT).dp
                    session.mode == GuideMode.HOME -> homeMapHeight
                    else -> null
                }
                if (mapFixedHeight != null) {
                    Box(Modifier.fillMaxWidth().animateContentSize(if (reduced) snap() else tween(DetailTransition.DURATION_MS, easing = ZjEase))) {
                        // 地图裁在自己的格子里，导航面板自带底色：切换布局的那几帧地图不会透到面板文字下面
                        MapPane(content, session, camera, Modifier.fillMaxWidth().height(mapFixedHeight).clipToBounds(), nav, flowPhase)
                    }
                } else {
                    MapPane(content, session, camera, Modifier.fillMaxWidth().weight(1f).clipToBounds(), nav, flowPhase)
                }
                when {
                    navigating -> NavPanel(content, session, nav!!, Modifier.fillMaxWidth().weight(1f).background(c.surfacePage))
                    session.mode == GuideMode.DETAIL && selected != null ->
                        DetailEnter(selected.id, reduced, portrait = true, modifier = Modifier.fillMaxWidth().weight(1f)) {
                            DetailPanel(content, session, selected, tiles, Modifier.fillMaxSize())
                        }
                    session.mode == GuideMode.SEARCH ->
                        SearchPanel(content, session, 92.dp, 104.dp, 3, Modifier.fillMaxWidth().height(1000.dp))
                    session.mode == GuideMode.PHRASES -> PhrasePanel(content, session, Modifier.fillMaxWidth().weight(1f))
                    else -> HomePanel(content, session, layout, portrait = true, nowMs = nowMs, modifier = Modifier.fillMaxWidth().weight(1f))
                }
            } else {
                // 横屏右栏占整宽的 30%（第 5 条），地图拿剩下的；搜索页键盘固定键宽，保留最小宽度
                BoxWithConstraints(Modifier.fillMaxWidth().weight(1f)) {
                    val panelMin = if (session.mode == GuideMode.SEARCH) MapShare.SEARCH_PANEL_MIN else MapShare.LANDSCAPE_PANEL_MIN
                    val targetPanelWidth = maxOf(maxWidth * MapShare.LANDSCAPE_PANEL, panelMin)
                    val panelWidth by animateDpAsState(targetPanelWidth, layoutSpec, label = "panelWidth")
                    Row(Modifier.fillMaxSize()) {
                        // 地图裁在自己的格子里：导航时相机缩得小，底图瓦片的越界部分会画到格子上方盖住顶栏
                        MapPane(content, session, camera, Modifier.weight(1f).fillMaxHeight().clipToBounds(), nav, flowPhase)
                        Box(Modifier.width(panelWidth).fillMaxHeight().background(c.surfacePanel).clipToBounds()) {
                            when {
                                navigating -> NavPanel(content, session, nav!!, Modifier.fillMaxSize())
                                session.mode == GuideMode.DETAIL && selected != null ->
                                    DetailEnter(selected.id, reduced, portrait = false, modifier = Modifier.fillMaxSize()) {
                                        DetailPanel(content, session, selected, tiles, Modifier.fillMaxSize())
                                    }
                                session.mode == GuideMode.SEARCH ->
                                    SearchPanel(content, session, 68.dp, 88.dp, 3, Modifier.fillMaxSize())
                                session.mode == GuideMode.PHRASES -> PhrasePanel(content, session, Modifier.fillMaxSize())
                                else -> HomePanel(content, session, layout, portrait = false, nowMs = nowMs, modifier = Modifier.fillMaxSize())
                            }
                        }
                    }
                }
            }
        }
        if (session.langPanelOpen) LanguagePanel(content, session) { session.langPanelOpen = false }
        if (session.takeawayOpen) TakeawayOverlay(content, session, if (navigating) nav else null, if (navigating) null else selected)
        if (idle is IdlePhase.Countdown) CountdownStrip(s.returning, idle.secondsLeft, Modifier.align(Alignment.TopCenter))
    }
}

/**
 * 详情面板入场（第七件·4）：竖屏从下方升起、横屏从右侧轻移入，280 ms；换点位重新走一遍。
 * 退出时面板随模式切换卸下，地图尺寸由外层动画平滑恢复（反向收回）。
 */
@Composable
private fun DetailEnter(id: String, reduced: Boolean, portrait: Boolean, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    var target by remember(id) { mutableFloatStateOf(0f) }
    LaunchedEffect(id) { target = 1f }
    val p by animateFloatAsState(
        target,
        if (reduced) snap() else tween(DetailTransition.DURATION_MS, easing = ZjEase),
        label = "detailEnter",
    )
    Box(
        modifier.graphicsLayer {
            alpha = 0.3f + 0.7f * p
            if (portrait) {
                translationY = (1f - p) * DetailTransition.RISE_DP.dp.toPx()
            } else {
                translationX = (1f - p) * DetailTransition.SLIDE_DP.dp.toPx()
            }
        },
    ) { content() }
}
