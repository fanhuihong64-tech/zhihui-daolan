package com.zhijing.terminal.ui.screens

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
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.R
import com.zhijing.terminal.ui.components.BrandMark
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
import com.zhijing.terminal.ui.theme.TerminalType

/**
 * 启动页（Compose 段）：与系统 SplashScreen 同一外观（黛蓝底、径印居中 192），接着显示品牌字与细进度条，
 * 直到网络状态与设备身份就绪。
 * @param animate 截图测试里关掉无限动画
 */
@Composable
fun SplashScreen(appVersion: String, animate: Boolean = true) {
    val m = LocalTerminalMetrics.current
    Box(
        Modifier
            .fillMaxSize()
            .background(TerminalTokens.Dark.surfacePage)
            .padding(LocalTerminalMetrics.current.edge),
    ) {
        // 径印严格居中，与系统 SplashScreen 的图标位置重合，切换时不跳动；品牌字挂在印下方
        BrandMark(
            markSize = m.icon(192.dp),
            modifier = Modifier.align(Alignment.Center),
            description = stringResource(R.string.brand_mark_desc),
            seal = true,
        )
        Column(
            modifier = Modifier.align(Alignment.Center).offset(y = m.icon(192.dp) / 2 + 48.dp + 53.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Txt(stringResource(R.string.brand_name), TerminalType.title, TerminalTokens.Dark.textPrimary)
            Spacer(Modifier.height(8.dp))
            Txt(stringResource(R.string.brand_latin), TerminalType.label, TerminalTokens.Dark.textMuted)
        }
        Column(
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            ThinProgress(animate)
            Txt(stringResource(R.string.version_label, appVersion), TerminalType.monoCaption, TerminalTokens.Dark.textMuted)
        }
    }
}

@Composable
private fun ThinProgress(animate: Boolean) {
    val track = TerminalTokens.Dark.lineHairline
    val bar = TerminalTokens.Dark.textSecondary
    val phase = if (animate) {
        val t = rememberInfiniteTransition(label = "splash-progress")
        val v by t.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(1600, easing = LinearEasing), RepeatMode.Restart),
            label = "phase",
        )
        v
    } else {
        0.35f
    }
    Canvas(Modifier.width(320.dp).height(4.dp)) {
        val r = CornerRadius(size.height / 2)
        drawRoundRect(track, cornerRadius = r)
        val seg = size.width * 0.3f
        val x = (size.width + seg) * phase - seg
        val left = x.coerceAtLeast(0f)
        val right = (x + seg).coerceAtMost(size.width)
        if (right > left) drawRoundRect(bar, topLeft = Offset(left, 0f), size = Size(right - left, size.height), cornerRadius = r)
    }
}
