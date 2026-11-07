package com.zhijing.core.activation

import com.zhijing.core.protocol.DeviceProtocol

/** 激活码输入的检查结果。 */
sealed interface CodeCheck {
    data object Empty : CodeCheck
    data class Partial(val normalized: String) : CodeCheck
    data class TooLong(val normalized: String) : CodeCheck

    /** 含 0 / O / 1 / I：字母表里本来就没有，多半是把相近的字认错了 */
    data class Confusable(val normalized: String, val chars: Set<Char>) : CodeCheck

    data class Invalid(val normalized: String, val chars: Set<Char>) : CodeCheck
    data class Complete(val code: String) : CodeCheck
}

/**
 * 激活码：12 位，字母表与设备码相同（去掉 0 / O / 1 / I），标签上印成 `XXXX-XXXX-XXXX`。
 * 输入容忍小写、空格与各种连字符；0 / O / 1 / I 不会被静默改成别的字（服务端也不做映射），而是明确提示核对。
 */
object ActivationCodes {
    const val LENGTH = 12
    const val GROUP = 4
    private val CONFUSABLE = setOf('0', 'O', '1', 'I')
    private val SEPARATORS = setOf('-', '－', '—', '–', '_', '·')

    fun normalize(raw: String): String =
        raw.filterNot { it.isWhitespace() || it in SEPARATORS }.uppercase()

    fun check(raw: String): CodeCheck {
        val n = normalize(raw)
        if (n.isEmpty()) return CodeCheck.Empty
        val bad = n.filter { it !in DeviceProtocol.CODE_ALPHABET }.toSet()
        if (bad.isNotEmpty()) {
            return if (bad.all { it in CONFUSABLE }) CodeCheck.Confusable(n, bad) else CodeCheck.Invalid(n, bad)
        }
        return when {
            n.length < LENGTH -> CodeCheck.Partial(n)
            n.length > LENGTH -> CodeCheck.TooLong(n)
            else -> CodeCheck.Complete(n)
        }
    }

    fun format(code: String): String = normalize(code).chunked(GROUP).joinToString("-")
}

/**
 * 激活码输错冷却（docs/M1-实施计划.md §9.2：输错 5 次进入 10 分钟冷却）。服务端按注册与 IP 限流，
 * 这里在终端先挡住，并把服务端给的 retryAfterSeconds 当作更权威的冷却结束时间。
 */
class AttemptLimiter(private val maxFailures: Int = 5, private val windowMs: Long = 10 * 60_000L) {
    private val failures = ArrayDeque<Long>()
    private var forcedUntil = 0L

    @Synchronized
    fun fail(now: Long) {
        prune(now)
        failures.addLast(now)
    }

    @Synchronized
    fun cooldownUntil(now: Long): Long? {
        prune(now)
        if (forcedUntil > now) return forcedUntil
        if (failures.size >= maxFailures) return failures.first() + windowMs
        return null
    }

    @Synchronized
    fun remaining(now: Long): Int {
        prune(now)
        return (maxFailures - failures.size).coerceAtLeast(0)
    }

    @Synchronized
    fun coolUntil(until: Long) {
        forcedUntil = maxOf(forcedUntil, until)
    }

    private fun prune(now: Long) {
        while (failures.isNotEmpty() && now - failures.first() >= windowMs) failures.removeFirst()
    }
}
