package com.zhijing.terminal.guide

import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.zhijing.core.design.TerminalTokens

/**
 * 点位详情展开过渡的定版数字（第七件·4）：
 * 布局过渡 250–300 ms（取 280），从点位一侧升起 / 展开；系统「移除动画」开着时时长归 0（调用方改走 snap 与相机瞬移）。
 * 相机居中不在这里定：沿用回中动画的轨道（:core MapViewport.RECENTER_ANIMATION_MS，两引擎共用，终端体验设计 §5.3）。
 */
object DetailTransition {
    /** 详情布局过渡时长（ms），250–300 区间内 */
    const val DURATION_MS = 280

    /** 实际时长：减弱动效时 0（瞬切） */
    fun durationMs(reducedMotion: Boolean): Int = if (reducedMotion) 0 else DURATION_MS

    /**
     * 详情里方形小地图的边长（设计单位）：横屏右栏只有 600 宽、1080 高，缩到 200，
     * 让媒体、讲解、正文尽量在首屏露出；竖屏下半屏同样 200，标题行更紧凑。
     */
    fun thumbSizeDp(landscape: Boolean): Int = 200

    /**
     * 详情页组间距（4dp 栅格，组间 > 组内）：横屏右栏矮，用 16（组内 12）；竖屏下半屏高，用 32（组内 8）。
     * 标题 / 媒体 / 讲解 / 正文 / 开放时间之间都用它，小地图卡与媒体区不再贴在一起。
     */
    fun groupGap(landscape: Boolean): Dp = if (landscape) TerminalTokens.Space.row else TerminalTokens.Space.block

    /** 组内间距（标题与类型、副行之间）：横屏 12，竖屏 8 */
    fun itemGap(landscape: Boolean): Dp = if (landscape) TerminalTokens.Space.control else TerminalTokens.Space.tight

    /** 竖屏详情面板升起的起始位移（设计单位） */
    const val RISE_DP = 56

    /** 横屏详情面板展开的起始横移（设计单位） */
    const val SLIDE_DP = 40
}
