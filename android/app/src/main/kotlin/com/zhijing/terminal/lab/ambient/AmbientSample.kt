package com.zhijing.terminal.lab.ambient

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.objects.ZjCard
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType

/**
 * 样板：背景之上叠一张首页卡片样例与一颗主按钮，用来看「背景会不会抢内容」。
 *
 * 内容坐在背景给的「提亮纸面」上（[AmbientLayout] 的景带以下），卡片按首页真实版式撑满内容栏宽度，
 * 不再是手机尺寸的一小条。只给截图测试与样板预览用，**不接入任何正式页面**。
 *
 * [showText] = false 是无字测试：说明性文字与按钮字都遮掉，只留名称；
 * 仍然要看得出哪块能点开、哪颗最该按。
 */
@Composable
fun AmbientSample(
    timeOfDay: Float,
    season: Float,
    quality: AmbientQuality = AmbientQuality.HIGH,
    reduceMotion: Boolean = false,
    showText: Boolean = true,
    modifier: Modifier = Modifier,
) {
    val colors = LocalTerminalColors.current
    val metrics = LocalTerminalMetrics.current
    val landscape = metrics.widthPx > metrics.heightPx
    Box(modifier.fillMaxSize()) {
        AmbientBackground(
            timeOfDay = timeOfDay,
            season = season,
            quality = quality,
            reduceMotion = reduceMotion,
            modifier = Modifier.fillMaxSize(),
        )
        Column(
            Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth(if (landscape) 0.56f else 1f)
                .padding(metrics.edge),
            verticalArrangement = Arrangement.spacedBy(TerminalTokens.Space.row),
        ) {
            Txt(
                text = "游客中心",
                style = TerminalType.title,
                color = colors.textPrimary,
                maxLines = 1,
            )
            if (showText && !landscape) {
                Txt(
                    text = "问询 · 寄存 · 轮椅租借",
                    style = TerminalType.body,
                    color = colors.textSecondary,
                    maxLines = 1,
                )
            }
            ZjCard(
                modifier = Modifier.fillMaxWidth(),
                onClick = {},
                contentPadding = TerminalTokens.Space.section,
            ) {
                Txt(
                    text = "问询与寄存",
                    style = TerminalType.item,
                    color = colors.textPrimary,
                    maxLines = 1,
                )
                Spacer(Modifier.height(TerminalTokens.Space.tight))
                if (showText) {
                    Txt(
                        text = "开放时间 08:30–17:30",
                        style = TerminalType.monoCaption,
                        color = colors.textMuted,
                        maxLines = 1,
                    )
                }
            }
            ZjButton(variant = ZjButtonVariant.Primary, onClick = {}) {
                if (showText) ZjButtonLabel("到这去") else Spacer(Modifier.width(metrics.scaled(96.dp)))
            }
        }
    }
}
