package com.zhijing.core.protocol

import com.zhijing.core.generated.protocol.DeviceCommandAck
import com.zhijing.core.generated.protocol.DeviceCommandPhase
import com.zhijing.core.generated.protocol.DeviceMessageType
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class DeviceProtocolTest {
    @Test
    fun `签名原文与契约一致`() {
        val input = DeviceProtocol.tokenSigningInput("dev-1", "cred-2", "2026-11-08T04:10:00.000Z", "n0nce")
        assertEquals("zhijing-device-token\ndev-1\ncred-2\n2026-11-08T04:10:00.000Z\nn0nce", input)
        assertEquals(5, input.split('\n').size)
    }

    @Test
    fun `UUIDv7 格式与时间戳`() {
        val now = 1_762_560_000_000L
        val id = Uuid7.next(now, Random(1))
        assertTrue(id, Regex("^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$").matches(id))
        assertEquals(now, id.replace("-", "").substring(0, 12).toLong(16))
    }

    @Test
    fun `可空字段编码为显式 null（契约字段是 nullable 不是 optional）`() {
        val payload = DeviceProtocol.payload(DeviceCommandAck("c1", DeviceCommandPhase.RECEIVED))
        assertTrue(payload.containsKey("error"))
        assertTrue(payload.containsKey("result"))
        val text = DeviceProtocol.encode(DeviceProtocol.envelope(DeviceMessageType.COMMAND_ACK, payload, 0))
        val parsed = DeviceProtocol.json.parseToJsonElement(text).jsonObject
        assertEquals("command.ack", parsed["type"]!!.jsonPrimitive.content)
        assertEquals("1970-01-01T00:00:00Z", parsed["ts"]!!.jsonPrimitive.content)
    }

    @Test
    fun `ISO 时间兼容带偏移的写法`() {
        assertEquals(DeviceProtocol.parseIso("2026-11-08T04:10:00Z"), DeviceProtocol.parseIso("2026-11-08T12:10:00+08:00"))
        assertEquals(DeviceProtocol.parseIso("2026-11-08T04:10:00Z") + 123, DeviceProtocol.parseIso("2026-11-08T04:10:00.123Z"))
    }

    @Test
    fun `服务器时钟校准`() {
        var local = 1_000_000L
        val clock = ServerClock { local }
        assertEquals(null, clock.skewMs)
        clock.observe(1_120_000L)
        assertEquals(1_120_000L, clock.nowMs())
        assertEquals(-120_000L, clock.skewMs)
        local += 500
        // Date 头只有秒精度，偏差 < 2 秒不覆盖
        clock.observeCoarse(1_120_000L)
        assertEquals(120_000L, clock.offsetMs)
    }
}
