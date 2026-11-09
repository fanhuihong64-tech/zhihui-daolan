package com.zhijing.core.assist

import com.zhijing.core.generated.protocol.AssistReason
import com.zhijing.core.generated.protocol.AssistSignalKind
import com.zhijing.core.generated.protocol.AssistSignalPayload
import com.zhijing.core.generated.protocol.AssistStatus
import com.zhijing.core.generated.protocol.DeviceMessageType
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AssistWireTest {
    private fun obj(s: String): JsonObject = Json.parseToJsonElement(s).jsonObject

    @Test
    fun raiseGoesOutAsAssistRaiseWithContractFieldNames() {
        val out = mutableListOf<Pair<DeviceMessageType, JsonObject>>()
        val center = AssistCenter(MemoryAssistQueueStore(), { null }, { 1_762_650_000_000L }, { "abcdefgh12" })
        center.link = AssistWire.link { t, p -> out.add(t to p); true }
        center.setOnline(true)
        center.raise(AssistReason.UNWELL, "zh-Hans")
        val (type, p) = out.single()
        assertEquals(DeviceMessageType.ASSIST_RAISE, type)
        assertEquals("abcdefgh12", p["localId"]!!.jsonPrimitive.content)
        assertEquals("unwell", p["reason"]!!.jsonPrimitive.content)
        assertEquals("text", p["tier"]!!.jsonPrimitive.content)
        assertEquals("2025-11-09T01:00:00Z", p["raisedAt"]!!.jsonPrimitive.content)
        assertEquals("false", p["queued"]!!.jsonPrimitive.content)
        assertTrue("capabilities" in p)
    }

    @Test
    fun ackReplyAndSignalAreDispatched() {
        val center = AssistCenter(MemoryAssistQueueStore(), { null }, { 1_762_650_000_000L }, { "abcdefgh12" })
        center.raise(AssistReason.LOST, null)
        assertTrue(
            AssistWire.dispatch(
                center,
                DeviceMessageType.ASSIST_ACK,
                obj("""{"localId":"abcdefgh12","requestId":"0190f0e0-0000-7000-8000-000000000001","status":"handling","handling":"text","merged":false,"at":"2025-11-09T01:00:02Z"}"""),
            ),
        )
        assertEquals(AssistStatus.HANDLING, center.view.value!!.status)
        assertEquals(0, center.pendingCount())
        assertTrue(
            AssistWire.dispatch(
                center,
                DeviceMessageType.ASSIST_REPLY,
                obj("""{"requestId":"0190f0e0-0000-7000-8000-000000000001","localId":"abcdefgh12","replyId":"0190f0e0-0000-7000-8000-000000000002","text":"测试文本：请在原地稍候","at":"2025-11-09T01:00:30Z"}"""),
            ),
        )
        assertEquals("测试文本：请在原地稍候", center.view.value!!.replies.single().text)
        var signal: AssistSignalPayload? = null
        assertTrue(
            AssistWire.dispatch(
                center,
                DeviceMessageType.ASSIST_SIGNAL,
                obj("""{"requestId":"0190f0e0-0000-7000-8000-000000000001","callId":"0190f0e0-0000-7000-8000-000000000003","kind":"ring","media":"voice","data":null}"""),
            ) { signal = it },
        )
        assertEquals(AssistSignalKind.RING, signal!!.kind)
        assertFalse(AssistWire.dispatch(center, DeviceMessageType.ASSIST_ACK, obj("""{"bad":1}""")))
        assertFalse(AssistWire.dispatch(center, DeviceMessageType.HEARTBEAT, obj("{}")))
    }
}
