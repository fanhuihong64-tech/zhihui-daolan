package com.zhijing.terminal.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.gateway.GatewayState
import com.zhijing.core.generated.ZjTokens
import com.zhijing.hal.NetworkStatus
import com.zhijing.terminal.R
import com.zhijing.terminal.TerminalInfo
import com.zhijing.terminal.guide.BrandLogo
import com.zhijing.terminal.versionLine
import com.zhijing.terminal.ui.components.InfoLine
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.ui.components.TerminalHeader
import com.zhijing.terminal.ui.components.ToneLine
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType
import com.zhijing.terminal.ui.theme.ZjEase
import java.io.File

/**
 * 激活成功 / 已激活页（墨白主题）：墨色印盖下并勾出对号，320 ms；下方项目品牌、项目与设备位、设备网关连接状态。
 * 本屏没有关键数字，所以不用朱砂。内容还没到时如实写「等待后台发布导览内容」。
 * @param celebrate 刚激活时播放盖印动效；重启后进入本页直接显示终态
 * @param brandLogo 项目品牌 Logo（内容包到了才有，浅底版）；null 不占位
 * @param welcome 项目品牌欢迎语；null 不占位
 * @param contentReady 内容包已经到了：不再显示「等待后台发布导览内容」
 */
@Composable
fun ActivatedScreen(
    projectName: String,
    slotName: String,
    gateway: GatewayState,
    celebrate: Boolean,
    network: NetworkStatus,
    info: TerminalInfo,
    nowMs: Long,
    brandLogo: File? = null,
    welcome: String? = null,
    contentReady: Boolean = false,
) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    Column(
        Modifier
            .fillMaxSize()
            .background(c.surfacePage)
            .padding(LocalTerminalMetrics.current.edge),
    ) {
        TerminalHeader(stringResource(R.string.brand_name), info.versionLine())
        if (m.layout.isPortraitFamily) {
            Spacer(Modifier.weight(1f))
            Seal(celebrate)
            Spacer(Modifier.height(56.dp))
            Summary(projectName, slotName, gateway, nowMs, brandLogo, welcome, contentReady)
            Spacer(Modifier.height(72.dp))
            Details(network, info)
            Spacer(Modifier.weight(1f))
        } else {
            Row(Modifier.weight(1f).padding(top = 40.dp)) {
                Column(Modifier.weight(1.15f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    Seal(celebrate)
                    Spacer(Modifier.height(56.dp))
                    Summary(projectName, slotName, gateway, nowMs, brandLogo, welcome, contentReady)
                }
                Spacer(Modifier.width(80.dp))
                Column(Modifier.weight(0.85f).fillMaxHeight(), verticalArrangement = Arrangement.Center) {
                    Details(network, info)
                }
            }
        }
    }
}

@Composable
private fun Seal(celebrate: Boolean) {
    val c = LocalTerminalColors.current
    val m = LocalTerminalMetrics.current
    val progress = remember { Animatable(if (celebrate) 0f else 1f) }
    LaunchedEffect(celebrate) {
        if (celebrate) progress.animateTo(1f, tween(ZjTokens.Motion.durationEnterMs, easing = ZjEase))
    }
    val label = stringResource(R.string.done_title)
    Canvas(
        Modifier
            .size(m.icon(160.dp))
            .semantics { contentDescription = label }
            .graphicsLayer {
                val p = progress.value
                alpha = (p * 1.6f).coerceAtMost(1f)
                scaleX = 0.92f + 0.08f * p
                scaleY = 0.92f + 0.08f * p
            },
    ) {
        val s = size.minDimension
        // 墨色印：朱砂只给关键数字与选中态（墨白主题规则）
        drawRoundRect(c.textPrimary, cornerRadius = CornerRadius(s * 0.16f))
        val path = Path().apply {
            moveTo(s * 0.28f, s * 0.52f)
            lineTo(s * 0.44f, s * 0.67f)
            lineTo(s * 0.73f, s * 0.36f)
        }
        val measure = PathMeasure().apply { setPath(path, false) }
        val partial = Path()
        measure.getSegment(0f, measure.length * progress.value, partial, true)
        drawPath(partial, c.surfacePage, style = Stroke(width = s * 0.075f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        // 印边内的一道细框，呼应「径印」
        drawRoundRect(
            c.surfacePage.copy(alpha = 0.35f),
            topLeft = Offset(s * 0.08f, s * 0.08f),
            size = androidx.compose.ui.geometry.Size(s * 0.84f, s * 0.84f),
            cornerRadius = CornerRadius(s * 0.1f),
            style = Stroke(width = s * 0.012f),
        )
    }
}

@Composable
private fun Summary(
    projectName: String,
    slotName: String,
    gateway: GatewayState,
    nowMs: Long,
    brandLogo: File?,
    welcome: String?,
    contentReady: Boolean,
) {
    val c = LocalTerminalColors.current
    Txt(stringResource(R.string.done_title), TerminalType.display, c.textPrimary)
    Spacer(Modifier.height(32.dp))
    if (brandLogo != null) {
        BrandLogo(brandLogo, maxWidth = 360.dp, maxHeight = 96.dp, description = projectName)
        Spacer(Modifier.height(20.dp))
    }
    Txt(projectName, TerminalType.title, c.textPrimary, maxLines = 2)
    welcome?.let {
        Spacer(Modifier.height(8.dp))
        Txt(it, TerminalType.body, c.textSecondary, maxLines = 2)
    }
    Spacer(Modifier.height(8.dp))
    Txt(slotName, TerminalType.body, c.textMuted, maxLines = 1)
    Spacer(Modifier.height(40.dp))
    val (text, tone) = when (gateway) {
        is GatewayState.Online -> stringResource(R.string.gw_online) to LineTone.POSITIVE
        GatewayState.Connecting -> stringResource(R.string.gw_connecting) to LineTone.NEUTRAL
        GatewayState.Idle -> stringResource(R.string.gw_idle) to LineTone.NEUTRAL
        is GatewayState.Reconnecting -> stringResource(R.string.gw_reconnecting, gateway.reason, remainingLabel(gateway.retryAtMs - nowMs)) to LineTone.WARNING
        is GatewayState.Replaced -> gateway.reason to LineTone.DANGER
        is GatewayState.Revoked -> gateway.reason to LineTone.DANGER
    }
    ToneLine(text, tone)
    if (!contentReady) {
        Spacer(Modifier.height(8.dp))
        ToneLine(stringResource(R.string.done_next), LineTone.NEUTRAL)
    }
}

@Composable
private fun Details(network: NetworkStatus, info: TerminalInfo) {
    val none = stringResource(R.string.info_none)
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        InfoLine(stringResource(R.string.info_model), info.model)
        InfoLine(stringResource(R.string.info_resolution), info.resolution)
        InfoLine(stringResource(R.string.info_ip), network.ipv4 ?: none)
        InfoLine(stringResource(R.string.info_android), info.androidRelease)
        InfoLine(stringResource(R.string.info_version), info.versionLine())
    }
}
