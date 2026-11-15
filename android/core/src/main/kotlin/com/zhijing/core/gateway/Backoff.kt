package com.zhijing.core.gateway

import kotlin.math.min
import kotlin.random.Random

/**
 * 指数退避 + 抖动（docs/历史/M1-实施计划.md §5：1 秒起、上限 5 分钟、±30% 抖动），
 * 大面积断网恢复时让上万台终端错开重连。
 */
class Backoff(
    private val baseMs: Long = 1_000,
    private val maxMs: Long = 300_000,
    private val jitter: Double = 0.3,
    private val random: Random = Random.Default,
) {
    var attempt: Int = 0
        private set

    fun next(): Long {
        val exp = min(maxMs.toDouble(), baseMs * Math.pow(2.0, min(attempt, 30).toDouble()))
        attempt++
        val factor = 1.0 + (random.nextDouble() * 2 - 1) * jitter
        return (exp * factor).toLong().coerceIn(1, (maxMs * (1 + jitter)).toLong())
    }

    fun reset() {
        attempt = 0
    }
}
