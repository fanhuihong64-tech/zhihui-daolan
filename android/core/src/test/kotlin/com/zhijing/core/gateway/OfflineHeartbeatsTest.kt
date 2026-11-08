package com.zhijing.core.gateway

import com.zhijing.core.generated.protocol.DeviceEventKind
import com.zhijing.core.generated.protocol.DeviceHeartbeatPayload
import com.zhijing.core.generated.protocol.DeviceNetwork
import com.zhijing.core.generated.protocol.DeviceNetworkType
import com.zhijing.core.protocol.DeviceProtocol
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OfflineHeartbeatsTest {
    private fun hb(seq: Long) = DeviceHeartbeatPayload(seq = seq, uptimeSeconds = seq, network = DeviceNetwork(DeviceNetworkType.UNKNOWN), appVersion = "test")

    @Test
    fun `没失联时不记 失联后按时间记 重连取出摘要并清空`() {
        val o = OfflineHeartbeats()
        o.record(1_000, hb(1))
        assertEquals(0, o.size())
        o.wentOffline(10_000)
        o.wentOffline(20_000) // 已在记录中，不改开始时间
        assertTrue(o.recording)
        o.record(310_000, hb(2))
        o.record(610_000, hb(3))
        val s = o.drain(700_000)!!
        assertEquals(DeviceProtocol.iso(10_000), s.offlineFrom)
        assertEquals(DeviceProtocol.iso(700_000), s.offlineTo)
        assertEquals(listOf(2L, 3L), s.samples.map { it.heartbeat.seq })
        assertEquals(DeviceProtocol.iso(310_000), s.samples.first().at)
        assertEquals(0L, s.dropped)
        assertNull(s.reboots)
        assertFalse(o.recording)
        assertNull(o.drain(800_000))
    }

    @Test
    fun `超过上限从最旧的丢并计数`() {
        val o = OfflineHeartbeats(max = 3)
        o.wentOffline(0)
        for (i in 1L..5L) o.record(i * 1000, hb(i))
        val s = o.drain(10_000)!!
        assertEquals(listOf(3L, 4L, 5L), s.samples.map { it.heartbeat.seq })
        assertEquals(2L, s.dropped)
    }

    @Test
    fun `断开很短没有样本时不补报`() {
        val o = OfflineHeartbeats()
        o.wentOffline(0)
        assertNull(o.drain(2_000))
        assertFalse(o.recording)
    }

    @Test
    fun `补报事件 kind 为 offlineSummary 说明离线时长与条数`() {
        val o = OfflineHeartbeats()
        o.wentOffline(0)
        o.record(300_000, hb(1))
        val e = GatewayClient.offlineEvent(o.drain(30 * 60_000)!!)
        assertEquals(DeviceEventKind.OFFLINE_SUMMARY, e.kind)
        assertEquals("离线约 30 分钟，补报 1 条心跳", e.message)
        assertEquals(1, (e.data!!["samples"] as kotlinx.serialization.json.JsonArray).size)
    }
}
