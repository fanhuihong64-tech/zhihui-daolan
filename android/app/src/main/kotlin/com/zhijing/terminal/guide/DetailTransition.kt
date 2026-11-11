package com.zhijing.terminal.guide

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

    /** 详情里方形小地图的边长（设计单位）：横屏右栏更宽，给 280；竖屏 240，都放得下标题旁 */
    fun thumbSizeDp(landscape: Boolean): Int = if (landscape) 280 else 240

    /** 竖屏详情面板升起的起始位移（设计单位） */
    const val RISE_DP = 56

    /** 横屏详情面板展开的起始横移（设计单位） */
    const val SLIDE_DP = 40
}
