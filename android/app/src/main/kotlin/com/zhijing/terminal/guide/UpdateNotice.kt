package com.zhijing.terminal.guide

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.ui.components.Txt
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.TerminalType

/**
 * 内容更新轻提示：底部居中一枚小条，淡入淡出，显示 [UpdateNoticeTiming.SHOW_MS] 后由调用方撤下。
 * 不加任何点击处理，触摸照常落到下面的导览界面；[text] 为 null 时不显示。
 */
@Composable
fun UpdateNotice(text: String?) {
    val c = LocalTerminalColors.current
    // 淡出期间保留上一句文字，不在消失动画里变空
    var last by remember { mutableStateOf(text) }
    if (text != null) last = text
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
        AnimatedVisibility(
            visible = text != null,
            enter = fadeIn(tween(UpdateNoticeTiming.FADE_MS)),
            exit = fadeOut(tween(UpdateNoticeTiming.FADE_MS)),
            modifier = Modifier.padding(bottom = 64.dp),
        ) {
            Txt(
                last.orEmpty(),
                TerminalType.label,
                c.textPrimary,
                maxLines = 1,
                modifier = Modifier
                    .semantics { liveRegion = LiveRegionMode.Polite }
                    .clip(RoundedCornerShape(TerminalTokens.Radius.control))
                    .background(c.surfaceRaised)
                    .padding(horizontal = 28.dp, vertical = 16.dp),
            )
        }
    }
}

object UpdateNoticeTiming {
    const val SHOW_MS = 4_000L
    const val FADE_MS = 240
}
