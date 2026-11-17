package com.zhijing.terminal.standby

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.runtime.Composable
import com.zhijing.core.content.GuideContent
import com.zhijing.core.customize.StandbyPlan
import com.zhijing.terminal.guide.AttractScreen
import com.zhijing.terminal.guide.StandbyScreen

/**
 * 待机画面的唯一挂载点：先看老屏保有没有启用，再决定放哪一种。
 *
 * 取舍（写进报告）：项目已有「待机播放」（图片 / 视频轮播）或开了「亮点轮播」时，屏保优先，原样使用；
 * 两者都没有时才用新的长卷待机。切回首页的 300 ms 淡出由 [AnimatedContent] 给，
 * 触摸期间不穿透由 GuideHost 的 [StandbyWakeGate] 负责。
 */
@Composable
fun GuideStandbyMount(
    attracting: Boolean,
    standbyPlan: StandbyPlan?,
    highlights: Boolean,
    content: GuideContent,
    nowMs: Long,
    dark: Boolean,
    tier: TerminalPerfTier,
    reduceMotion: Boolean,
    home: @Composable () -> Unit,
) {
    AnimatedContent(
        targetState = attracting,
        transitionSpec = {
            // 只给「回首页」做 300 ms 淡出；进待机直接切，避免把首页先换成旧漂移屏保再淡入
            if (targetState == false) {
                fadeIn(tween(StandbyWakeGate.FADE_MS.toInt())) togetherWith
                    fadeOut(tween(StandbyWakeGate.FADE_MS.toInt()))
            } else {
                EnterTransition.None togetherWith ExitTransition.None
            }
        },
        label = "standby-exit",
    ) { atRest ->
        if (atRest) {
            when {
                standbyPlan != null -> StandbyScreen(content, standbyPlan, nowMs, dark)
                highlights -> AttractScreen(content, nowMs)
                else -> StandbyScrollScreen(content, nowMs, tier, reduceMotion, dark)
            }
        } else {
            home()
        }
    }
}
