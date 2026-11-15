package com.zhijing.core.gateway

import com.zhijing.core.generated.protocol.DeviceHeartbeatPayload
import com.zhijing.core.generated.protocol.DeviceOfflineSample
import com.zhijing.core.generated.protocol.DeviceOfflineSummary
import com.zhijing.core.protocol.DeviceProtocol

/**
 * 离线期心跳样本（docs/历史/M1-实施计划.md §3.8）：与服务器失联时按心跳周期记本地样本，重连后作为 offlineSummary 事件一次补交。
 * 最多 [max] 条，超出从最旧的丢并计入 dropped；时间用终端本地时钟（api 按心跳里的时钟偏差校正）。
 * 只在内存里：离线期间重启的样本不保留，reboots 报 null（不知道）。
 */
class OfflineHeartbeats(private val max: Int = DeviceProtocol.OFFLINE_SAMPLES_MAX) {
    private val samples = ArrayDeque<DeviceOfflineSample>()
    private var fromMs: Long? = null
    private var dropped = 0L

    /** 是否处于离线记录中 */
    val recording: Boolean
        @Synchronized get() = fromMs != null

    @Synchronized
    fun size(): Int = samples.size

    /** 与服务器失联（曾在线的连接断开）；已在记录中则不改开始时间 */
    @Synchronized
    fun wentOffline(atMs: Long) {
        if (fromMs == null) fromMs = atMs
    }

    /** 记一条样本；没在离线记录中时忽略 */
    @Synchronized
    fun record(atMs: Long, heartbeat: DeviceHeartbeatPayload) {
        if (fromMs == null) return
        samples.addLast(DeviceOfflineSample(DeviceProtocol.iso(atMs), heartbeat))
        while (samples.size > max) {
            samples.removeFirst()
            dropped++
        }
    }

    /**
     * 重连成功：取出补报摘要并清空。离线期一条样本都没有（断开很短）时返回 null，不补报。
     */
    @Synchronized
    fun drain(onlineAtMs: Long): DeviceOfflineSummary? {
        val from = fromMs ?: return null
        val summary = if (samples.isEmpty() && dropped == 0L) {
            null
        } else {
            DeviceOfflineSummary(
                offlineFrom = DeviceProtocol.iso(from),
                offlineTo = DeviceProtocol.iso(onlineAtMs),
                samples = samples.toList(),
                dropped = dropped,
                reboots = null,
            )
        }
        samples.clear()
        dropped = 0
        fromMs = null
        return summary
    }
}
