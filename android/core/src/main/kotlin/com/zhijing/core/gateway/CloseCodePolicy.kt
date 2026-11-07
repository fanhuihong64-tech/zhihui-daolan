package com.zhijing.core.gateway

/** 连接结束后怎么办。 */
sealed interface CloseAction {
    /** 按退避重连；[refreshToken] 先换新令牌；[minDelayMs] 至少等这么久 */
    data class Reconnect(val refreshToken: Boolean, val minDelayMs: Long, val reason: String) : CloseAction

    /** 凭据已吊销：清掉本地凭据，回到设备码页重新激活 */
    data class ClearCredentials(val reason: String) : CloseAction

    /** 同一设备在别处连上了：不抢回，停在离线状态等人处理 */
    data class StandDown(val reason: String) : CloseAction
}

/** 网关关闭码（@zhijing/contract DEVICE_CLOSE_CODES）→ 终端动作。 */
object CloseCodePolicy {
    const val PROTOCOL_ERROR = 4400
    const val TOKEN_INVALID = 4401
    const val REVOKED = 4403
    const val HEARTBEAT_TIMEOUT = 4408
    const val REPLACED = 4409
    const val BACKPRESSURE = 4429
    const val SERVICE_RESTART = 1012

    /** 本地约定：没有关闭帧的断线（网络中断、握手失败） */
    const val NETWORK_LOST = -1

    /** 背压断开后至少等 30 秒，别加重网关负担 */
    const val BACKPRESSURE_MIN_DELAY_MS = 30_000L

    /** 协议错误多半是版本不匹配，别高频重试 */
    const val PROTOCOL_ERROR_MIN_DELAY_MS = 10_000L

    fun decide(code: Int): CloseAction = when (code) {
        TOKEN_INVALID -> CloseAction.Reconnect(refreshToken = true, minDelayMs = 0, reason = "令牌失效，换新令牌后重连")
        REVOKED -> CloseAction.ClearCredentials("设备凭据已被吊销")
        REPLACED -> CloseAction.StandDown("这台设备的身份在另一台终端上连接了")
        BACKPRESSURE -> CloseAction.Reconnect(false, BACKPRESSURE_MIN_DELAY_MS, "网关繁忙，稍后重连")
        PROTOCOL_ERROR -> CloseAction.Reconnect(false, PROTOCOL_ERROR_MIN_DELAY_MS, "协议错误，稍后重连")
        HEARTBEAT_TIMEOUT -> CloseAction.Reconnect(false, 0, "心跳超时，正在重连")
        SERVICE_RESTART -> CloseAction.Reconnect(false, 0, "服务重启，正在重连")
        else -> CloseAction.Reconnect(false, 0, "连接中断，正在重连")
    }
}
