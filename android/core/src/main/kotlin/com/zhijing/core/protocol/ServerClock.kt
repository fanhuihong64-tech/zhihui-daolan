package com.zhijing.core.protocol

/**
 * 服务器时钟估计。终端本地时间可能偏很多（一体机常没有 RTC 电池），换令牌的时间戳必须在服务器 ±300 秒内，
 * 所以每次拿到服务器时间（HTTP Date 头、hello.serverTime、令牌响应 serverTime）都校准一次偏移。
 */
class ServerClock(private val local: () -> Long = System::currentTimeMillis) {
    /** 服务器时间 − 本地时间（毫秒） */
    @Volatile
    var offsetMs: Long = 0L
        private set

    @Volatile
    var calibrated: Boolean = false
        private set

    fun localNow(): Long = local()

    fun nowMs(): Long = local() + offsetMs

    /** 心跳里的 clockSkewMs：终端时间减服务器时间 */
    val skewMs: Long? get() = if (calibrated) -offsetMs else null

    fun observe(serverMs: Long, localMs: Long = local()) {
        offsetMs = serverMs - localMs
        calibrated = true
    }

    /** HTTP Date 头只有秒精度：偏差不到 2 秒时不覆盖更精确的读数 */
    fun observeCoarse(serverMs: Long, localMs: Long = local()) {
        val candidate = serverMs - localMs
        if (!calibrated || kotlin.math.abs(candidate - offsetMs) > 2_000) observe(serverMs, localMs)
    }
}
