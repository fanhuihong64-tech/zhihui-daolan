package com.zhijing.terminal.guide

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.setValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.NoticeSelect
import com.zhijing.core.design.TerminalScale
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.generated.pkg.PackageLayoutTemplate
import com.zhijing.core.generated.pkg.PackageModuleKey
import com.zhijing.core.generated.pkg.PackageNotice
import com.zhijing.core.generated.pkg.PackageNoticeLevel
import com.zhijing.terminal.guide.map.poiIconPainter
import com.zhijing.terminal.standby.AmbientHomeBackdrop
import com.zhijing.terminal.standby.HomeAmbientPolicy
import com.zhijing.terminal.standby.LocalClockCalibrated
import com.zhijing.terminal.standby.LocalTerminalPerf
import com.zhijing.terminal.standby.rememberTerminalPerfTier
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.objects.ZjCard
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import kotlinx.coroutines.delay
import timber.log.Timber

/**
 * 首页面板的三种布局模板（终端体验设计 §10.1、§12.2，竖横屏各自选）：
 * - 地图为主（map）：地图占满，搜索 / 分类 / 附近压在低位；
 * - 列表为主（list）：地图缩小，附近列表放大，适合点位多的园区；
 * - 大按钮（large）：搜索与分类做成大按钮，字大、少而清楚，老人与无障碍优先。
 *
 * 模块按定制的顺序与开关排（时间在顶栏）；推荐路线、天气在内容包里还没有数据来源，开了也不显示（不编内容）。
 * 公告（v1.5）读内容包：按 [com.zhijing.core.content.NoticeSelect] 选生效中的，最多 3 条，断网照样按本机时间显示、到点撤下。
 */
@Composable
fun HomePanel(content: GuideContent, session: GuideSession, layout: PackageLayoutTemplate, portrait: Boolean, nowMs: Long, modifier: Modifier = Modifier) {
    val s = GuideStrings.of(session.lang)
    val modules = content.custom.modules
    val large = layout == PackageLayoutTemplate.LARGE
    val list = layout == PackageLayoutTemplate.LIST
    val nearbyMax = when {
        large -> 2
        list -> if (portrait) 8 else 7
        else -> if (portrait) 3 else 4
    }
    // 整栏可滚动：地图固定占比 / 右侧栏宽度定死后，分类、附近、公告在小档也不会被裁掉
    val tier = LocalTerminalPerf.current ?: rememberTerminalPerfTier()
    // 每分钟才换一次背景参数；时间明显不对（校时未完成，或本机时间早于内容包生成时间）时退回中性午间色
    val minuteMs = nowMs / 60_000 * 60_000
    val calibrated = LocalClockCalibrated.current
    val clockSkew = remember(content, minuteMs, calibrated) {
        HomeAmbientPolicy.clockSkew(calibrated, content.noticeSelection(minuteMs).clockSkew)
    }
    BoxWithConstraints(modifier) {
    AmbientHomeBackdrop(minuteMs, clockSkew, tier, Modifier.matchParentSize())
    val columns = categoryColumns(maxWidth, large)
    Column(
        Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(LocalTerminalMetrics.current.edge),
    ) {
        // 品牌欢迎语（后台「项目品牌」里填的，按游客语言回退）：首页最上方一行，没填就不占位
        content.welcome(session.lang)?.let { text ->
            Txt(
                text,
                if (portrait) TerminalType.item else TerminalType.title,
                LocalTerminalColors.current.textPrimary,
                maxLines = if (portrait) 1 else 2,
            )
            Spacer(Modifier.height(if (portrait) 16.dp else 24.dp))
        }
        // 语言入口方案二（第七件·5）：主页工具区顶部一颗大按钮，顶栏不放语言；方案一时这里不出现
        if (LanguageUiConfig.variant == LanguagePanelLogic.Variant.HOME_BUTTON && content.languages.size > 1) {
            LanguageHomeButton(session)
            Spacer(Modifier.height(20.dp))
        }
        var first = true
        for (m in modules) {
            // 竖屏地图占 60%，栏目间距保持 20/24 两档，附近三行才放得下（T17 实测）
            val gap: Dp = if (large) TerminalTokens.Space.section else 20.dp
            when (m) {
                PackageModuleKey.SEARCH -> {
                    if (!first) Spacer(Modifier.height(gap))
                    if (large) BigSearch(s.searchHint) { session.openSearch() } else SearchEntry(s.searchHint, { session.openSearch() })
                }
                PackageModuleKey.CATEGORIES -> {
                    if (content.categories.isEmpty()) continue
                    if (!first) Spacer(Modifier.height(gap))
                    when {
                        large -> BigCategoryGrid(content, session, columns = 2)
                        // 列数按可用宽度（不是固定 6 列）：长英文名（Gates & Transport）不截断，
                        // 最后一行落单时用等宽占位，不把最后一个拉满整行
                        portrait -> CategoryGrid(content, session, columns = columns, tileHeight = if (list) 128.dp else 144.dp)
                        else -> CategoryGrid(content, session, columns = columns, tileHeight = 136.dp)
                    }
                }
                PackageModuleKey.NEARBY -> {
                    if (!first) Spacer(Modifier.height(gap))
                    NearbyList(content, session, max = nearbyMax)
                }
                PackageModuleKey.NOTICES -> {
                    // 公告条数很少，直接按当前时间算（宿主每秒刷新）：到点自动撤下，不用重启；
                    // 时钟明显不对时规则里已按内容包生成时间判断
                    val selection = content.noticeSelection(nowMs)
                    val items = NoticeSelect.home(selection)
                    if (items.isEmpty()) continue
                    if (!first) Spacer(Modifier.height(gap))
                    NoticesModule(content, session, items, selection.clockSkew)
                }
                else -> continue
            }
            first = false
        }
        if (content.hasRoutes) {
            Spacer(Modifier.height(if (portrait) 24.dp else 16.dp))
            RouteBar(content, session)
        }
    }
    }
}

/**
 * 分类网格列数：按面板可用宽度取，长英文名放得下为准。
 * 竖屏 1080 设计单位 → 3 列；横屏右栏 600–840 → 2 列；大按钮模板固定 2 列（块更大、字更大）。
 */
internal fun categoryColumns(width: Dp, large: Boolean): Int = when {
    large -> 2
    width >= 980.dp -> 3
    else -> 2
}

/**
 * 地图与面板的占比（T13 第 5 条）：所有比例集中在这里，首页与导航页共用，别再散落成魔法数。
 * 竖屏比例按顶栏以下的内容区高度算，横屏面板按整幅内容宽度算。
 */
object MapShare {
    /** 竖屏地图高度占顶栏以下内容区的比例：首页（地图 / 列表模板）与导航页共用 */
    const val PORTRAIT = 0.60f

    /** 竖屏「大按钮」模板：设备位没填物理尺寸时地图 36% */
    const val PORTRAIT_LARGE = 0.36f

    /** 横屏右侧面板宽度占比：首页、导航、详情、常用语共用 */
    const val LANDSCAPE_PANEL = 0.30f

    /** 横屏右栏最小宽度：搜索框、三列分类、导航路线选项与步骤不挤 */
    val LANDSCAPE_PANEL_MIN = 600.dp

    /** 搜索面板的键盘是固定键宽（10 列 × 68 + 间隔），右栏保留原宽度 */
    val SEARCH_PANEL_MIN = 840.dp
}

/**
 * 竖屏地图高度（[screenUnits] 是顶栏以下的内容区高度）：地图 / 列表模板与导航页取 [MapShare.PORTRAIT]，
 * 大按钮模板按低位操作带上沿算，没填物理尺寸时取 36%。下方面板吃掉剩余高度并可滚动。
 */
fun portraitMapHeight(
    content: GuideContent,
    layout: PackageLayoutTemplate,
    widthPx: Int,
    heightPx: Int,
    screenUnits: Float,
): Dp = when (layout) {
    PackageLayoutTemplate.MAP, PackageLayoutTemplate.LIST -> (screenUnits * MapShare.PORTRAIT).dp
    PackageLayoutTemplate.LARGE -> {
        // 大按钮：按钮从低位操作带上沿开始（设备位填了尺寸与离地高度时），否则地图占 36%
        val band = if (content.custom.a11y.reachBand) {
            TerminalScale.reachBand(widthPx, heightPx, content.diagonalInches, content.bottomHeightMm)
        } else {
            null
        }
        val full = heightPx / (widthPx / 1080f)
        val height = band?.let { (it.first * full - 112f).coerceIn(screenUnits * 0.24f, screenUnits * 0.54f) }
            ?: (screenUnits * MapShare.PORTRAIT_LARGE)
        height.dp
    }
}

@Composable
private fun BigSearch(hint: String, onClick: () -> Unit) {
    val c = LocalTerminalColors.current
    BoxWithConstraints {
        // 横屏 600 栏 / 小档：大按钮搜索框的提示会顶到省略号，窄栏用小一档字号并允许两行
        val narrow = maxWidth < 760.dp
        ZjCard(
            modifier = Modifier.fillMaxWidth().height(160.dp),
            onClick = onClick,
            contentPadding = 0.dp,
        ) {
            Row(
                Modifier.fillMaxSize().padding(horizontal = if (narrow) TerminalTokens.Space.row else TerminalTokens.Space.page),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Glyph(GuideGlyph.SEARCH, if (narrow) 48.dp else 56.dp, c.textPrimary)
                Spacer(Modifier.width(TerminalTokens.Space.row))
                Txt(
                    hint,
                    if (narrow) TerminalType.label else TerminalType.item,
                    c.textSecondary,
                    maxLines = 2,
                )
            }
        }
    }
}

/**
 * 大按钮分类：两列、每块 176 高；没有点位的分类不亮、不可点。
 * 窄栏（横屏 600–840）用 label 字号、图标 48，长英文名最多两行也放得下；宽栏保持 item 字号。
 */
@Composable
private fun BigCategoryGrid(content: GuideContent, session: GuideSession, columns: Int) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    BoxWithConstraints {
        val narrow = maxWidth < 760.dp
        val labelStyle = if (narrow) TerminalType.label else TerminalType.item
        val iconSize = if (narrow) 48.dp else 56.dp
        Column(verticalArrangement = Arrangement.spacedBy(TerminalTokens.Space.row)) {
            for (row in content.categories.chunked(columns)) {
                Row(horizontalArrangement = Arrangement.spacedBy(TerminalTokens.Space.row)) {
                    for (cat in row) {
                        val count = content.countIn(cat.key)
                        val on = session.category == cat.key
                        val name = content.pick(cat.names, session.lang)?.text ?: cat.key
                        ZjCard(
                            modifier = Modifier.weight(1f).height(176.dp),
                            onClick = if (count > 0) ({ session.toggleCategory(cat.key) }) else null,
                            selected = on,
                            contentPadding = 0.dp,
                        ) {
                            Row(
                                Modifier.fillMaxSize().padding(horizontal = TerminalTokens.Space.row),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                androidx.compose.foundation.Image(
                                    painter = poiIconPainter(cat.iconKey, content.customIcon(cat.iconKey)),
                                    contentDescription = null,
                                    colorFilter = ColorFilter.tint(
                                        when {
                                            on -> c.actionFill
                                            count == 0 -> c.textMuted.copy(alpha = 0.5f)
                                            else -> c.textPrimary
                                        },
                                    ),
                                    modifier = Modifier.size(m.icon(iconSize)),
                                )
                                Spacer(Modifier.width(TerminalTokens.Space.row))
                                Txt(
                                    name,
                                    labelStyle,
                                    if (on) c.textPrimary else if (count == 0) c.textMuted else c.textPrimary,
                                    modifier = Modifier.weight(1f),
                                    maxLines = 2,
                                )
                            }
                        }
                    }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/**
 * 屏保亮点轮播（定制「亮点轮播」开时）：有图的点位轮流放，每张停留 [intervalMs]，交叉淡入 600 ms（终端体验设计 §10.5）。
 * 名称用界面默认语言；没有带图的点位时什么都不画。
 */
@Composable
fun ColumnScope.AttractHighlights(content: GuideContent, intervalMs: Int, lang: String) {
    val items = remember(content) { content.highlights() }
    if (items.isEmpty()) return
    var index by remember(content) { mutableIntStateOf(0) }
    LaunchedEffect(content, intervalMs) {
        while (true) {
            delay(intervalMs.toLong())
            index = (index + 1) % items.size
        }
    }
    val c = LocalTerminalColors.current
    Crossfade(targetState = items[index % items.size], animationSpec = tween(600), label = "highlight") { poi ->
        val image = remember(poi.id) { content.images(poi).firstOrNull() }
        Row(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
                .background(c.surfacePanel),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (image != null) {
                PoiImage(image.thumb, Modifier.size(width = 320.dp, height = 200.dp))
            }
            Column(Modifier.weight(1f).padding(horizontal = 32.dp, vertical = 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Txt(content.title(poi, lang).text, TerminalType.title, c.textPrimary, maxLines = 1)
                content.summary(poi, lang)?.let { Txt(it.text, TerminalType.body, c.textSecondary, maxLines = 2) }
            }
        }
    }
    Spacer(Modifier.height(24.dp))
}

/** 大字开关（顶栏）：游客临时放大一档，闲置回首页后复原成定制的默认 */
@Composable
fun LargeTextToggle(session: GuideSession) {    val c = LocalTerminalColors.current
    val s = GuideStrings.of(session.lang)
    ZjCard(
        modifier = Modifier.height(TerminalTokens.Touch.min),
        onClick = { session.largeText = !session.largeText },
        selected = session.largeText,
        contentPadding = 0.dp,
    ) {
        Box(
            Modifier.fillMaxHeight().padding(horizontal = TerminalTokens.Space.row),
            contentAlignment = Alignment.Center,
        ) {
            Txt(s.largeText, TerminalType.label, if (session.largeText) c.textPrimary else c.textSecondary, maxLines = 1)
        }
    }
}

/**
 * 首页公告模块（v1.5）：生效中的公告最多 3 条（重要在前、同级新的在前，规则在 :core 的 [NoticeSelect]）。
 * 重要公告带警示色「重要」标记，不用朱砂。
 */
@Composable
private fun NoticesModule(content: GuideContent, session: GuideSession, items: List<PackageNotice>, clockSkew: Boolean) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(session.lang)
    val usage = LocalUsage.current
    var opened by remember { mutableStateOf<PackageNotice?>(null) }
    LaunchedEffect(content) {
        if (clockSkew) Timber.tag("NoticeSelect").w("终端时间早于内容包生成时间，公告按生成时间判断显示")
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        for (notice in items) {
            ZjCard(
                modifier = Modifier.fillMaxWidth(),
                onClick = {
                    opened = notice
                    usage?.record(com.zhijing.core.generated.protocol.DeviceUsageEventType.NOTICE_OPENED, objectId = notice.id)
                },
                contentPadding = 20.dp,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (notice.level == PackageNoticeLevel.IMPORTANT) {
                        Txt(s.important, TerminalType.label, c.statusWarning, maxLines = 1)
                        Spacer(Modifier.width(16.dp))
                    }
                    Txt(
                        content.noticeTitle(notice, session.lang)?.text ?: "",
                        TerminalType.item,
                        c.textPrimary,
                        maxLines = 1,
                    )
                }
                content.noticeBody(notice, session.lang)?.let {
                    Txt(it.text, TerminalType.body, c.textSecondary, maxLines = 2)
                }
            }
        }
    }
    // 点开看正文（最小版）：整条公告的标题与正文，不改选取规则
    val current = opened
    if (current != null) {
        Box(
            Modifier
                .fillMaxSize()
                .background(androidx.compose.ui.graphics.Color(0xB30B1118))
                .clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null) { opened = null },
            contentAlignment = androidx.compose.ui.Alignment.Center,
        ) {
            // 面板自己吃掉点击，不穿透到遮罩（不会误关）
            Box(
                Modifier
                    .widthIn(max = 760.dp)
                    .padding(LocalTerminalMetrics.current.edge)
                    .clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null) {},
            ) {
            ZjCard(
                modifier = Modifier.fillMaxWidth(),
                contentPadding = 48.dp,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (current.level == PackageNoticeLevel.IMPORTANT) {
                        Txt(s.important, TerminalType.label, c.statusWarning, maxLines = 1)
                        Spacer(Modifier.width(16.dp))
                    }
                    Txt(
                        content.noticeTitle(current, session.lang)?.text ?: "",
                        TerminalType.title,
                        c.textPrimary,
                    )
                }
                content.noticeBody(current, session.lang)?.let {
                    Txt(it.text, TerminalType.body, c.textSecondary)
                }
                    ZjButton(
                        ZjButtonVariant.Secondary,
                        { opened = null },
                        Modifier.fillMaxWidth(),
                        height = TerminalTokens.Touch.regular,
                    ) { ZjButtonLabel(s.nav.close) }
                }
            }
        }
    }
}

/**
 * 屏保上的重要公告（v1.5）：只显示最新 1 条重要公告，没有就不画。
 * 漂移屏保与待机播放共用；按分钟重算，到点自动撤下。
 */
@Composable
fun StandbyNoticeBanner(content: GuideContent, nowMs: Long, lang: String) {
    val c = LocalTerminalColors.current
    val s = GuideStrings.of(lang)
    val selection = remember(content, nowMs / 60_000) { content.noticeSelection(nowMs) }
    LaunchedEffect(content) {
        if (selection.clockSkew) Timber.tag("NoticeSelect").w("终端时间早于内容包生成时间，公告按生成时间判断显示")
    }
    val notice = NoticeSelect.standby(selection) ?: return
    ZjCard(
        modifier = Modifier.fillMaxWidth(),
        contentPadding = 24.dp,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Txt(s.important, TerminalType.label, c.statusWarning, maxLines = 1)
            Spacer(Modifier.width(16.dp))
            Txt(content.noticeTitle(notice, lang)?.text ?: "", TerminalType.title, c.textPrimary, maxLines = 1)
        }
        content.noticeBody(notice, lang)?.let { Txt(it.text, TerminalType.body, c.textSecondary, maxLines = 2) }
    }
}
