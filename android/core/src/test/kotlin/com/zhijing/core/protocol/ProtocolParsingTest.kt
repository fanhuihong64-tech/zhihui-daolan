package com.zhijing.core.protocol

import com.zhijing.core.generated.protocol.DeviceCommandAck
import com.zhijing.core.generated.protocol.DeviceCommandKind
import com.zhijing.core.generated.protocol.DeviceCommandPayload
import com.zhijing.core.generated.protocol.DeviceCommandPhase
import com.zhijing.core.generated.protocol.DeviceContentDesiredResponse
import com.zhijing.core.generated.protocol.DeviceContentState
import com.zhijing.core.generated.protocol.DeviceEnvelope
import com.zhijing.core.generated.protocol.DeviceHeartbeatPayload
import com.zhijing.core.generated.protocol.DeviceMessageType
import com.zhijing.core.generated.protocol.DeviceNetwork
import com.zhijing.core.generated.protocol.DeviceNetworkType
import com.zhijing.core.generated.protocol.DeviceOfflineSummary
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 协议解析的向下兼容：服务端新增字段、终端旧版本缺字段、可空字段显式 null。
 * 契约里 nullable 的字段必须能解出 null，而不是解析失败。
 */
class ProtocolParsingTest {
    private val json = DeviceProtocol.json

    @Test
    fun `旧版心跳缺可空字段时按 null 解出`() {
        val text = """{"seq":7,"uptimeSeconds":100,"network":{"type":"wifi"},"appVersion":"1.0.0"}"""
        val hb = json.decodeFromString(DeviceHeartbeatPayload.serializer(), text)
        assertEquals(7L, hb.seq)
        assertEquals(DeviceNetworkType.WIFI, hb.network.type)
        assertNull(hb.network.signal)
        assertNull(hb.storageTotalMb)
        assertNull(hb.memoryFreeMb)
        assertNull(hb.cpuPercent)
        assertNull(hb.temperatureC)
        assertNull(hb.volume)
        assertNull(hb.brightness)
        assertNull(hb.screenOn)
        assertNull(hb.contentVersion)
        assertNull(hb.clockSkewMs)
        assertNull(hb.capabilities)
    }

    @Test
    fun `未来新增字段与显式 null 都不影响解析`() {
        val text = """
            {"seq":8,"uptimeSeconds":200,"network":{"type":"ethernet","signal":null,"future":"x"},
             "appVersion":"1.0.0","volume":null,"brightness":null,"screenOn":null,
             "futureField":{"nested":true},"storageTotalMb":4096}
        """.trimIndent()
        val hb = json.decodeFromString(DeviceHeartbeatPayload.serializer(), text)
        assertEquals(DeviceNetworkType.ETHERNET, hb.network.type)
        assertNull(hb.network.signal)
        assertNull(hb.volume)
        assertEquals(4096L, hb.storageTotalMb)
    }

    @Test
    fun `必填字段缺失时明确失败`() {
        val missingSeq = """{"uptimeSeconds":1,"network":{"type":"wifi"},"appVersion":"1"}"""
        assertTrue(runCatching { json.decodeFromString(DeviceHeartbeatPayload.serializer(), missingSeq) }.isFailure)
        val missingNetwork = """{"seq":1,"uptimeSeconds":1,"appVersion":"1"}"""
        assertTrue(runCatching { json.decodeFromString(DeviceHeartbeatPayload.serializer(), missingNetwork) }.isFailure)
        val unknownNetwork = """{"seq":1,"uptimeSeconds":1,"network":{"type":"bluetooth"},"appVersion":"1"}"""
        assertTrue(runCatching { json.decodeFromString(DeviceHeartbeatPayload.serializer(), unknownNetwork) }.isFailure)
    }

    @Test
    fun `内容对账响应 可空字段缺省或显式 null 都是 null 参数原样保留`() {
        val old = """{"state":"current"}"""
        val a = json.decodeFromString(DeviceContentDesiredResponse.serializer(), old)
        assertEquals(DeviceContentState.CURRENT, a.state)
        assertNull(a.releaseSeq)
        assertNull(a.contentHash)
        assertNull(a.params)

        val full = """
            {"state":"update","releaseId":"r1","releaseSeq":12,"contentHash":null,
             "rolloutId":null,"commandId":"c1","params":{"slotId":"s1","future":1}}
        """.trimIndent()
        val b = json.decodeFromString(DeviceContentDesiredResponse.serializer(), full)
        assertEquals(DeviceContentState.UPDATE, b.state)
        assertEquals(12L, b.releaseSeq)
        assertNull(b.contentHash)
        assertEquals("c1", b.commandId)
        assertEquals("s1", b.params!!["slotId"]!!.jsonPrimitive.content)
        assertEquals(1, b.params!!["future"]!!.jsonPrimitive.int)
    }

    @Test
    fun `信封忽略未知字段 指令参数转成强类型`() {
        val text = """
            {"v":1,"id":"0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b","type":"command",
             "ts":"2026-11-08T04:10:00Z","extra":"ignored",
             "payload":{"commandId":"c1","kind":"setVolume","params":{"level":42},
                        "issuedAt":"2026-11-08T04:10:00Z","expiresAt":"2026-11-08T04:11:00Z","future":true}}
        """.trimIndent()
        val envelope = json.decodeFromString(DeviceEnvelope.serializer(), text)
        assertEquals(DeviceMessageType.COMMAND, envelope.type)
        val command = json.decodeFromJsonElement(DeviceCommandPayload.serializer(), envelope.payload)
        assertEquals(DeviceCommandKind.SET_VOLUME, command.kind)
        assertEquals(42, command.params["level"]!!.jsonPrimitive.int)
    }

    @Test
    fun `消息类型与指令种类按契约串名双向映射`() {
        assertEquals(DeviceMessageType.COMMAND_ACK, json.decodeFromString(DeviceMessageType.serializer(), "\"command.ack\""))
        assertEquals(DeviceMessageType.AUTH_REFRESH, json.decodeFromString(DeviceMessageType.serializer(), "\"auth.refresh\""))
        assertEquals("\"setPowerSchedule\"", json.encodeToString(DeviceCommandKind.serializer(), DeviceCommandKind.SET_POWER_SCHEDULE))
        assertEquals("\"rotateCredentials\"", json.encodeToString(DeviceCommandKind.serializer(), DeviceCommandKind.ROTATE_CREDENTIALS))
        // 未知消息类型不当成可忽略字段：明确失败，避免静默丢指令
        assertTrue(runCatching { json.decodeFromString(DeviceMessageType.serializer(), "\"future.message\"") }.isFailure)
    }

    @Test
    fun `实际值随心跳编码 可空字段写出显式 null`() {
        val hb = DeviceHeartbeatPayload(
            seq = 9,
            uptimeSeconds = 3600,
            network = DeviceNetwork(DeviceNetworkType.WIFI, 88, "192.168.1.9"),
            appVersion = "1.2.3",
            volume = 35,
            brightness = 60,
            screenOn = true,
            contentVersion = "hash-1",
        )
        val payload = DeviceProtocol.payload(hb)
        assertEquals(35, payload["volume"]!!.jsonPrimitive.int)
        assertEquals(60, payload["brightness"]!!.jsonPrimitive.int)
        assertTrue(payload["screenOn"]!!.jsonPrimitive.content.toBoolean())
        // 契约 nullable：不参与本次上报的字段也要写出来
        assertTrue(payload.containsKey("temperatureC"))
        assertTrue(payload.containsKey("capabilities"))
        assertTrue(payload["temperatureC"] is kotlinx.serialization.json.JsonNull)

        val back = json.decodeFromJsonElement(DeviceHeartbeatPayload.serializer(), payload)
        assertEquals(hb, back)
    }

    @Test
    fun `回执的可空字段编码后能解回`() {
        val ack = DeviceCommandAck("c1", DeviceCommandPhase.SUCCEEDED, error = null, result = null)
        val payload = DeviceProtocol.payload(ack)
        assertTrue(payload.containsKey("error"))
        assertTrue(payload.containsKey("result"))
        val back = json.decodeFromJsonElement(DeviceCommandAck.serializer(), payload)
        assertEquals(ack, back)
    }

    @Test
    fun `离线补报旧数据缺 reboots 也能解出`() {
        val text = """
            {"offlineFrom":"2026-11-08T01:00:00Z","offlineTo":"2026-11-08T02:00:00Z","dropped":0,
             "samples":[{"at":"2026-11-08T01:30:00Z",
               "heartbeat":{"seq":1,"uptimeSeconds":10,"network":{"type":"wifi"},"appVersion":"1"}}]}
        """.trimIndent()
        val summary = json.decodeFromString(DeviceOfflineSummary.serializer(), text)
        assertNull(summary.reboots)
        assertEquals(1, summary.samples.size)
        assertNull(summary.samples.single().heartbeat.volume)
    }

    @Test
    fun `ISO 时间编码与负时间戳`() {
        assertEquals("1970-01-01T00:00:00Z", DeviceProtocol.iso(0))
        assertEquals(-1000L, DeviceProtocol.parseIso(DeviceProtocol.iso(-1000)))
        assertEquals(DeviceProtocol.parseIso("2026-11-08T04:10:00Z"), DeviceProtocol.parseIso(DeviceProtocol.iso(DeviceProtocol.parseIso("2026-11-08T04:10:00Z"))))
        assertTrue(runCatching { DeviceProtocol.parseIso("2026-11-08 04:10") }.isFailure)
        assertFalse(DeviceProtocol.iso(0).contains("+"))
    }
}
