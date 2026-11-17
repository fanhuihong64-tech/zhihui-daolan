package com.zhijing.terminal.lab.scroll

import com.zhijing.terminal.ui.theme.ZjObject

/** 四段动效。每段都能单独预览（[ScrollMapSample] 的 `only` 参数），也能由同一个播放头（0..1）串起来。 */
enum class ScrollMapStage(val window: ClosedFloatingPointRange<Float>) {
    /** ① 长卷从中线向两侧展开 */
    UNROLL(0.00f..0.375f),
    /** ② 点位立牌逐块立起（错开） */
    BOARDS(0.32f..0.68f),
    /** ③ 毛笔沿路线逐段写出 */
    BRUSH(0.38f..0.75f),
    /** ④ 终点盖章（下压 120ms 后回弹） */
    SEAL(0.80f..1.00f),
}

/**
 * 播放头 → 各段进度。总时长 2400ms；每段自身 ≤900ms（纸 900、牌 311/块、笔 480/段、印 480），
 * 低档整段缩短到 300ms，减少动效直接跳终态。曲线全系统唯一一条：cubic-bezier(0.22, 1, 0.36, 1)。
 *
 * 注意：除 [window]/[local]/[eased] 外，[board] / [brushLeg] / [written] 收的是「这一段自己的进度」（0..1），
 * 这样单独预览一段时不必换算全局播放头。
 */
object ScrollMapTimeline {
    const val TOTAL_MS = 2_400
    const val LOW_TIER_MS = 300

    /** 一块牌从纸面立起占整段的比例 */
    const val BOARD_RISE = 0.36f

    /** 毛笔每段占整段的比例；段与段之间靠 step 错开 */
    const val BRUSH_LEG = 0.54f

    const val DEFAULT_BOARDS = 6
    const val DEFAULT_LEGS = 6

    fun window(stage: ScrollMapStage): ClosedFloatingPointRange<Float> = stage.window

    /** 全局播放头 → 某段的局部进度，夹到 0..1 */
    fun local(progress: Float, stage: ScrollMapStage): Float = local(progress, stage.window)

    fun local(progress: Float, window: ClosedFloatingPointRange<Float>): Float {
        val span = window.endInclusive - window.start
        if (span <= 0f) return if (progress >= window.endInclusive) 1f else 0f
        return ((progress - window.start) / span).coerceIn(0f, 1f)
    }

    /** 同一条曲线：只在这里取缓动，四段不各写各的 */
    fun eased(progress: Float, stage: ScrollMapStage): Float = eased(progress, stage.window)

    fun eased(progress: Float, window: ClosedFloatingPointRange<Float>): Float =
        ZjObject.ease.transform(local(progress, window))

    fun easedLocal(local: Float): Float = ZjObject.ease.transform(local.coerceIn(0f, 1f))

    /**
     * 纸的展开：前 35% 先停一拍（像把卷轴扶正），剩下 65% 用唯一曲线拉开。
     * 这样播放头 0.15 时纸只摊开一半多一点，序列帧里看得出「慢慢展开」。
     */
    fun unroll(stageProgress: Float): Float {
        val hold = 0.35f
        val x = ((stageProgress.coerceIn(0f, 1f) - hold) / (1f - hold)).coerceIn(0f, 1f)
        return ZjObject.ease.transform(x)
    }

    /** 第 [index] 块牌的起立进度（入参是立牌段自己的进度） */
    fun board(stageProgress: Float, index: Int, count: Int = DEFAULT_BOARDS): Float {
        val n = count.coerceAtLeast(1)
        val step = if (n <= 1) 0f else (1f - BOARD_RISE) / (n - 1)
        val start = step * index
        return local(stageProgress, start..(start + BOARD_RISE))
    }

    /** 第 [index] 段笔画（入参是毛笔段自己的进度） */
    fun brushLeg(stageProgress: Float, index: Int, legs: Int = DEFAULT_LEGS): Float {
        val n = legs.coerceAtLeast(1)
        val step = if (n <= 1) 0f else (1f - BRUSH_LEG) / (n - 1)
        val start = step * index
        return local(stageProgress, start..(start + BRUSH_LEG))
    }

    /** 已写出的路线比例：每段各自缓动后累加，笔尖一站一站往前走（入参是毛笔段自己的进度） */
    fun written(stageProgress: Float, legs: Int = DEFAULT_LEGS): Float {
        val n = legs.coerceAtLeast(1)
        var sum = 0f
        for (i in 0 until n) sum += easedLocal(brushLeg(stageProgress, i, n))
        return (sum / n).coerceIn(0f, 1f)
    }

    /** 播放一遍需要多久；减少动效为 0（直接终态） */
    fun durationMs(reducedMotion: Boolean, lowTier: Boolean): Int = when {
        reducedMotion -> 0
        lowTier -> LOW_TIER_MS
        else -> TOTAL_MS
    }

    /** 各段自身时长（毫秒），报告里按这个核对「单段 ≤ 900ms」。 */
    fun stageMs(stage: ScrollMapStage, totalMs: Int = TOTAL_MS): Int =
        ((stage.window.endInclusive - stage.window.start) * totalMs).toInt()
}
