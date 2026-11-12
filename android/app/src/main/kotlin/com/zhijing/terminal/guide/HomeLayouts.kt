package com.zhijing.terminal.guide

import android.util.Log
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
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
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import kotlinx.coroutines.delay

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
    // 列表为主与横屏：附近吃掉剩余高度；其余模块按定制顺序排在它前后
    val nearbyFills = list || !portrait
    Column(modifier.padding(LocalTerminalMetrics.current.edge)) {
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
            val gap: Dp = if (large) 24.dp else 20.dp
            when (m) {
                PackageModuleKey.SEARCH -> {
                    if (!first) Spacer(Modifier.height(gap))
                    if (large) BigSearch(s.searchHint) { session.openSearch() } else SearchEntry(s.searchHint, { session.openSearch() })
                }
                PackageModuleKey.CATEGORIES -> {
                    if (content.categories.isEmpty()) continue
                    if (!first) Spacer(Modifier.height(gap))
                    when {
                        large -> BigCategoryGrid(content, session, columns = if (portrait) 2 else 2)
                        portrait -> CategoryGrid(content, session, columns = if (list) 6 else 6, tileHeight = if (list) 120.dp else 136.dp)
                        else -> CategoryGrid(content, session, columns = 3, tileHeight = 112.dp)
                    }
                }
                PackageModuleKey.NEARBY -> {
                    if (!first) Spacer(Modifier.height(gap))
                    NearbyList(content, session, max = nearbyMax, modifier = if (nearbyFills) Modifier.weight(1f) else Modifier)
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
        if (nearbyFills && PackageModuleKey.NEARBY !in modules) Spacer(Modifier.weight(1f))
        if (content.hasRoutes) {
            Spacer(Modifier.height(if (portrait) 24.dp else 16.dp))
            RouteBar(content, session)
        }
    }
}

/** 竖屏地图高度占屏高比例（地图为主时返回 null = 让地图吃掉剩余空间） */
fun portraitMapFraction(content: GuideContent, layout: PackageLayoutTemplate, widthPx: Int, heightPx: Int): Float? = when (layout) {
    PackageLayoutTemplate.MAP -> null
    PackageLayoutTemplate.LIST -> 0.40f
    PackageLayoutTemplate.LARGE -> {
        // 大按钮：按钮从低位操作带上沿开始（设备位填了尺寸与离地高度时），否则地图占 36%
        val band = if (content.custom.a11y.reachBand) {
            TerminalScale.reachBand(widthPx, heightPx, content.diagonalInches, content.bottomHeightMm)
        } else {
            null
        }
        band?.first?.coerceIn(0.28f, 0.55f) ?: 0.36f
    }
}

/** 横屏右栏宽度（设计单位） */
fun landscapePanelWidth(layout: PackageLayoutTemplate, square: Boolean): Dp = when (layout) {
    PackageLayoutTemplate.MAP -> if (square) 600.dp else 720.dp
    PackageLayoutTemplate.LIST -> if (square) 680.dp else 960.dp
    PackageLayoutTemplate.LARGE -> if (square) 680.dp else 880.dp
}

@Composable
private fun BigSearch(hint: String, onClick: () -> Unit) {
    val c = LocalTerminalColors.current
    Pressable(onClick, Modifier.fillMaxWidth().height(160.dp), fill = c.surfaceRaised, description = hint) {
        Row(Modifier.fillMaxSize().padding(horizontal = 40.dp), verticalAlignment = Alignment.CenterVertically) {
            Glyph(GuideGlyph.SEARCH, 56.dp, c.textPrimary)
            Spacer(Modifier.width(28.dp))
            Txt(hint, TerminalType.item, c.textSecondary, maxLines = 1)
        }
    }
}

/** 大按钮分类：两列、每块 176 高，图标 64；没有点位的分类不可点 */
@Composable
private fun BigCategoryGrid(content: GuideContent, session: GuideSession, columns: Int) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        for (row in content.categories.chunked(columns)) {
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                for (cat in row) {
                    val count = content.countIn(cat.key)
                    val on = session.category == cat.key
                    val name = content.pick(cat.names, session.lang)?.text ?: cat.key
                    Pressable(
                        onClick = if (count > 0) ({ session.toggleCategory(cat.key) }) else null,
                        modifier = Modifier.weight(1f).height(176.dp),
                        fill = if (on) c.inverseFill else c.surfacePanel,
                        description = name,
                    ) {
                        Row(Modifier.fillMaxSize().padding(horizontal = 32.dp), verticalAlignment = Alignment.CenterVertically) {
                            androidx.compose.foundation.Image(
                                painter = poiIconPainter(cat.iconKey, content.customIcon(cat.iconKey)),
                                contentDescription = null,
                                colorFilter = ColorFilter.tint(
                                    when {
                                        on -> c.inverseOnFill
                                        count == 0 -> c.textMuted.copy(alpha = 0.5f)
                                        else -> c.textPrimary
                                    },
                                ),
                                modifier = Modifier.size(m.icon(64.dp)),
                            )
                            Spacer(Modifier.width(24.dp))
                            Txt(name, TerminalType.item, if (on) c.inverseOnFill else if (count == 0) c.textMuted else c.textPrimary, maxLines = 1)
                        }
                    }
                }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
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
    Pressable(
        onClick = { session.largeText = !session.largeText },
        modifier = Modifier.height(TerminalTokens.Touch.min),
        fill = if (session.largeText) c.inverseFill else c.surfacePanel,
        description = s.largeText,
    ) {
        Box(Modifier.padding(horizontal = 24.dp), contentAlignment = Alignment.Center) {
            Txt(s.largeText, TerminalType.label, if (session.largeText) c.inverseOnFill else c.textSecondary, maxLines = 1)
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
        if (clockSkew) Log.w("NoticeSelect", "终端时间早于内容包生成时间，公告按生成时间判断显示")
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        for (notice in items) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
                    .background(c.surfacePanel)
                    .clickable {
                        opened = notice
                        usage?.record(com.zhijing.core.generated.protocol.DeviceUsageEventType.NOTICE_OPENED, objectId = notice.id)
                    }
                    .padding(horizontal = 28.dp, vertical = 20.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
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
            Column(
                Modifier
                    .widthIn(max = 760.dp)
                    .padding(LocalTerminalMetrics.current.edge)
                    .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
                    .background(c.surfacePanel)
                    .clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null) {}
                    .padding(48.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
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
                Pressable({ opened = null }, Modifier.fillMaxWidth().height(TerminalTokens.Touch.regular), fill = c.surfaceRaised, description = s.nav.close) {
                    Txt(s.nav.close, TerminalType.item, c.textPrimary)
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
        if (selection.clockSkew) Log.w("NoticeSelect", "终端时间早于内容包生成时间，公告按生成时间判断显示")
    }
    val notice = NoticeSelect.standby(selection) ?: return
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(TerminalTokens.Radius.panel))
            .background(c.surfacePanel)
            .padding(horizontal = 32.dp, vertical = 24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Txt(s.important, TerminalType.label, c.statusWarning, maxLines = 1)
            Spacer(Modifier.width(16.dp))
            Txt(content.noticeTitle(notice, lang)?.text ?: "", TerminalType.title, c.textPrimary, maxLines = 1)
        }
        content.noticeBody(notice, lang)?.let { Txt(it.text, TerminalType.body, c.textSecondary, maxLines = 2) }
    }
}
