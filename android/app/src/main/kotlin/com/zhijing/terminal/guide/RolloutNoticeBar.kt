package com.zhijing.terminal.guide

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.notice.RolloutNoticeView
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType

/**
 * 提示条在屏幕上的位置：屏保页贴底，其余页面挂在顶栏下面（[GuideTopBarHeight]），左右留安全边。
 * 宿主与截图测试共用这一处，免得两处摆放不一致。
 */
@Composable
fun BoxScope.RolloutNoticeLayer(
    view: RolloutNoticeView?,
    strings: GuideStrings,
    attract: Boolean,
    compact: Boolean,
) {
    val m = LocalTerminalMetrics.current
    when {
        compact -> RolloutNoticeBar(
            view,
            strings,
            compact = true,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(top = GuideTopBarHeight + m.scaled(TerminalTokens.Space.tight), end = m.edge),
        )
        attract -> RolloutNoticeBar(
            view,
            strings,
            bottom = true,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(horizontal = m.edge)
                .padding(bottom = m.edge),
        )
        else -> BoxWithConstraints(Modifier.fillMaxSize()) {
            val start = m.edge + m.scaled(BAR_SIDE_INSET)
            // 横屏右侧面板占 30%：提示条只盖在地图上，不贴到搜索框上沿
            val end = if (m.layout.isPortraitFamily) {
                start
            } else {
                maxOf(maxWidth * MapShare.LANDSCAPE_PANEL, MapShare.LANDSCAPE_PANEL_MIN) + m.edge
            }
            RolloutNoticeBar(
                view,
                strings,
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(start = start, end = end)
                    .padding(top = GuideTopBarHeight),
            )
        }
    }
}

/** 顶部提示条左右各多留一点（两倍页面边距）：让开地图左上角的「北」与右下角按钮列，细条不压在任何控件上 */
private val BAR_SIDE_INSET = TerminalTokens.Space.page * 2

/**
 * 下发提示条（B3-5）：下载中「有新内容正在更新 · ZJ1.3 42%」、等空闲「新内容已就绪，空闲时自动切换」、
 * 切完「已更新到 ZJ1.3」（3 秒后撤下，倒计时由宿主的 RolloutNoticeCenter 管）。
 *
 * - 不接收触摸：所有操作照常落到下面的导览界面（与 [UpdateNotice] 同一规矩）；
 * - 墨白：纸/墨底色细条，朱砂只给百分比这类关键数字，字重 400/500，无渐变发光；
 * - [compact]：求助通话、讲解播放中缩成角上一枚小圆点，不遮挡画面；
 * - [bottom]：屏保页贴着屏幕底部，不压屏保素材的中心。
 */
@Composable
fun RolloutNoticeBar(
    view: RolloutNoticeView?,
    strings: GuideStrings,
    compact: Boolean = false,
    bottom: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    // 淡出期间保留上一句文字，不在消失动画里变空
    var last by remember { mutableStateOf(view) }
    if (view != null) last = view
    val shown = view?.takeIf { it !is RolloutNoticeView.Failed }
    AnimatedVisibility(
        visible = shown != null,
        enter = fadeIn(tween(UpdateNoticeTiming.FADE_MS)),
        exit = fadeOut(tween(UpdateNoticeTiming.FADE_MS)),
        modifier = modifier,
    ) {
        val v = last ?: return@AnimatedVisibility
        val text = noticeText(v, strings)
        if (compact) {
            Box(
                Modifier
                    .semantics {
                        contentDescription = text
                        liveRegion = LiveRegionMode.Polite
                    }
                    .padding(m.scaled(TerminalTokens.Space.row))
                    .size(m.icon(TerminalTokens.Space.row))
                    .clip(CircleShape)
                    .background(c.keyFigure),
            )
            return@AnimatedVisibility
        }
        Row(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(TerminalTokens.Radius.control))
                .background(c.surfaceRaised)
                .border(TerminalTokens.Stroke.hairline, c.lineHairline, RoundedCornerShape(TerminalTokens.Radius.control))
                .padding(
                    horizontal = m.scaled(TerminalTokens.Space.block),
                    vertical = m.scaled(TerminalTokens.Space.control),
                )
                .semantics { liveRegion = LiveRegionMode.Polite },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Start,
        ) {
            Txt(text, TerminalType.label, c.textPrimary, maxLines = 2, modifier = Modifier.weight(1f))
            val percent = (v as? RolloutNoticeView.Downloading)?.percent
            if (percent != null) {
                Spacer(Modifier.width(m.scaled(TerminalTokens.Space.row)))
                Txt(
                    "$percent%",
                    TerminalType.monoLabel.copy(fontWeight = FontWeight.Medium),
                    c.keyFigure,
                    maxLines = 1,
                )
            }
        }
    }
}

/** 提示条上的一句话：版本号由后台给（ZJ1.N），没有时只说「有新内容正在更新」 */
internal fun noticeText(view: RolloutNoticeView, strings: GuideStrings): String = when (view) {
    is RolloutNoticeView.Downloading -> strings.rolloutUpdating(view.versionLabel)
    is RolloutNoticeView.Ready -> strings.rolloutReady
    is RolloutNoticeView.Done -> view.versionLabel?.let(strings.rolloutDone) ?: strings.rolloutDonePlain
    is RolloutNoticeView.Failed -> strings.rolloutUpdating(view.versionLabel)
}
