package com.zhijing.terminal.guide

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.zhijing.core.content.GuideContent
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.guide.map.MapChrome
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjCard
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjEase

/** 切换条的测试标记（单空间时整条不存在） */
const val SPACE_RAIL_TAG = "space-rail"

/**
 * 空间 / 楼层切换条：形状即用法——地图上一列小格，像电梯按钮。
 * 当前空间朱砂实心，其余描边；不写任何说明文字。每格 52 高、56 宽（触控下限 48）；
 * 多于 [MapChrome.SPACE_RAIL_MAX] 个时条内滚动。切换时底色与字色短淡入淡出，无弹跳。
 * 单空间时整条不出现（界面与以前完全一样）。
 */
@Composable
fun SpaceRail(content: GuideContent, session: GuideSession, modifier: Modifier = Modifier) {
    if (!content.multiSpace) return
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val spaces = content.spaces
    val shape = RoundedCornerShape(m.scaled(TerminalTokens.Radius.control))
    val full = MapChrome.spaceRailHeight(minOf(spaces.size, MapChrome.SPACE_RAIL_MAX)).dp
    // 地图很矮时（竖屏详情页的地图只有屏高 1/3）条不能比地图还高：按可用高度收住，条内滚动
    BoxWithConstraints(modifier) {
        Column(
            Modifier
                .testTag(SPACE_RAIL_TAG)
                .width(MapChrome.SPACE_RAIL_WIDTH.dp)
                .heightIn(max = minOf(full, maxHeight))
                .clip(shape)
                .background(c.surfacePanel.copy(alpha = 0.94f))
                .border(m.scaled(TerminalTokens.Stroke.hairline), c.lineHairline, shape)
                .padding(MapChrome.SPACE_RAIL_PAD.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(MapChrome.SPACE_RAIL_GAP.dp),
        ) {
            for (space in spaces) {
                val current = space.id == content.space.id
                val name = content.spaceName(space, session.lang)
                // 选中格现在是「朱砂细边卡片」，不是朱砂实底，字用主文字色才看得见
                val ink by animateColorAsState(
                    if (current) c.textPrimary else c.textSecondary,
                    tween(180, easing = ZjEase),
                    label = "spaceInk",
                )
                ZjCard(
                    modifier = Modifier.fillMaxWidth().height(MapChrome.SPACE_RAIL_ITEM.dp),
                    onClick = { session.switchSpace(space.id) },
                    selected = current,
                    description = name,
                    contentPadding = 0.dp,
                ) {
                    Box(Modifier.fillMaxSize(), contentAlignment = androidx.compose.ui.Alignment.Center) {
                        Txt(railLabel(name), TerminalType.label, ink, maxLines = 1)
                    }
                }
            }
        }
    }
}

/** 条里只放两个字（一楼 / 1F / B1 都够）；全名在无障碍描述里 */
private fun railLabel(name: String): String {
    val t = name.trim()
    return if (t.length <= 2) t else t.take(2)
}
