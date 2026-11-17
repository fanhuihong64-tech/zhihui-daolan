package com.zhijing.terminal.standby

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** 待机长卷的轻微位移（屏幕宽 / 高的比例，0.01 = 1%）。 */
data class StandbyShift(val x: Float, val y: Float) {
    companion object {
        val Zero = StandbyShift(0f, 0f)
    }
}

/**
 * 待机长卷的慢动效参数（纯函数，截图测试直接喂时间）：
 * - 缓慢平移：240 秒一个来回，幅度 ≤ 屏宽 1%；只动 transform，不重绘长卷。
 * - 防烧屏换位：每 15 分钟换一个小位置（4 个位置轮转），用 24 秒缓慢挪过去；
 *   4 个位置都在 ±0.8% 内，肉眼几乎看不出跳，但像素不会一直停在同一点。
 * - 弱档（[TerminalPerfTier.LOW]）由调用方传 0 / 静态一帧，这里不做判断。
 */
object StandbyMotion {
    const val BURN_IN_PERIOD_MS = 15 * 60 * 1000L
    const val BURN_IN_TWEEN_MS = 24_000
    const val SLOW_PAN_PERIOD_MS = 240_000L
    const val SLOW_PAN_FRACTION = 0.010f
    const val SCALE = 1.05f

    private val slots = arrayOf(
        StandbyShift(0f, 0f),
        StandbyShift(0.006f, -0.004f),
        StandbyShift(-0.006f, 0.004f),
        StandbyShift(0.003f, 0.007f),
    )

    /** 第 [elapsedMs] 时刻的防烧屏位置；每 15 分钟换一格，4 格循环。 */
    fun shiftAt(elapsedMs: Long): StandbyShift {
        val index = ((elapsedMs.coerceAtLeast(0L) / BURN_IN_PERIOD_MS) % slots.size).toInt()
        return slots[index]
    }

    /** 缓慢平移的三角波：0 → -1 → +1 → 0，周期 [SLOW_PAN_PERIOD_MS]。 */
    fun panAt(elapsedMs: Long): Float {
        val t = (elapsedMs.coerceAtLeast(0L) % SLOW_PAN_PERIOD_MS).toFloat() / SLOW_PAN_PERIOD_MS
        val triangle = if (t < 0.5f) t * 2f else 2f - t * 2f
        return triangle * 2f - 1f
    }
}

/** 待机触发时长的兜底：现有终端配置没给正数时用 120 秒（不新增后台页）。 */
object StandbyPolicy {
    const val DEFAULT_IDLE_SECONDS = 120
}

/**
 * 待机唤醒闸门：第一下触摸只负责回到首页；淡出的 300 ms 里所有按压都被吃掉，
 * 不会落到已经露出来的首页按钮上。正式宿主（GuideHost）在指针 Initial 阶段调用。
 */
class StandbyWakeGate {
    var leaving by mutableStateOf(false)
        private set
    var revision by mutableIntStateOf(0)
        private set

    /** 返回 true 表示这一下是唤醒（宿主据此切回首页）；淡出期间返回 false，但仍要消费。 */
    fun press(): Boolean {
        if (leaving) return false
        leaving = true
        revision++
        return true
    }

    fun finish() {
        if (!leaving) return
        leaving = false
        revision++
    }

    companion object {
        const val FADE_MS = 300L
    }
}
