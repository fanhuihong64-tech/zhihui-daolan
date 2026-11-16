package com.zhijing.terminal.lab.ambient

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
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
 * 只给截图测试与样板预览用，**不接入任何正式页面**：不挂菜单、不加导航路由，
 * 正式 App 的行为与 APK 内容一行都不变。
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
                .align(Alignment.CenterStart)
                .widthIn(max = metrics.scaled(560.dp))
                .padding(metrics.edge),
            verticalArrangement = Arrangement.spacedBy(TerminalTokens.Space.row),
        ) {
            Txt(
                text = "游客中心",
                style = TerminalType.title,
                color = colors.textPrimary,
                maxLines = 1,
            )
            if (showText) {
                Txt(
                    text = "问询 · 寄存 · 轮椅租借",
                    style = TerminalType.body,
                    color = colors.textSecondary,
                    maxLines = 1,
                )
            }
            ZjCard(
                modifier = Modifier.widthIn(max = metrics.scaled(520.dp)),
                onClick = {},
                contentPadding = TerminalTokens.Space.block,
            ) {
                Txt(
                    text = "问询与寄存",
                    style = TerminalType.item,
                    color = colors.textPrimary,
                    maxLines = 1,
                )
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
                if (showText) {
                    ZjButtonLabel("到这去")
                } else {
                    Spacer(Modifier.width(metrics.scaled(96.dp)))
                }
            }
        }
    }
}
