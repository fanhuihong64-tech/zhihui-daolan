package com.zhijing.core.log

/**
 * 本地日志的保留上限（「动态智能清理」的设定值）：
 * - [maxDays]：只留最近几天的文件（含今天）；
 * - [maxBytes]：日志目录总字节上限，超了从最旧的删；
 * - 单个文件写到 [segmentBytes] 就切下一段，免得一天一个文件涨得太大。
 *
 * 默认 7 天 / 20 MB。后台下发的值走 [of]：null 用默认、越界的夹到 [MIN_DAYS]..[MAX_DAYS] 与
 * [MIN_BYTES]..[MAX_BYTES]，不会因为一个坏值把日志关掉或让目录失控。
 */
data class LogRetention(val maxDays: Int = DEFAULT_DAYS, val maxBytes: Long = DEFAULT_BYTES) {
    init {
        require(maxDays in MIN_DAYS..MAX_DAYS) { "日志保留天数超出范围：$maxDays" }
        require(maxBytes in MIN_BYTES..MAX_BYTES) { "日志总大小超出范围：$maxBytes" }
    }

    /** 单个文件的大小上限：总上限的四分之一，夹在 [MIN_SEGMENT_BYTES]..[MAX_SEGMENT_BYTES] */
    val segmentBytes: Long
        get() = (maxBytes / SEGMENTS).coerceIn(MIN_SEGMENT_BYTES, MAX_SEGMENT_BYTES)

    companion object {
        const val DEFAULT_DAYS = 7
        const val DEFAULT_BYTES = 20L * 1024 * 1024

        const val MIN_DAYS = 1
        const val MAX_DAYS = 90
        const val MIN_BYTES = 1L * 1024 * 1024
        const val MAX_BYTES = 200L * 1024 * 1024

        /** 总上限切成几段：一段写满换下一段，清理时也只删整段，不会把一个正在写的文件截断 */
        const val SEGMENTS = 4
        const val MIN_SEGMENT_BYTES = 256L * 1024
        const val MAX_SEGMENT_BYTES = 16L * 1024 * 1024

        val DEFAULT = LogRetention()

        /** 后台下发的值（可为空，空 = 用默认）；越界的夹到范围内 */
        fun of(maxDays: Int?, maxBytes: Long?): LogRetention = LogRetention(
            maxDays = (maxDays ?: DEFAULT_DAYS).coerceIn(MIN_DAYS, MAX_DAYS),
            maxBytes = (maxBytes ?: DEFAULT_BYTES).coerceIn(MIN_BYTES, MAX_BYTES),
        )
    }
}
