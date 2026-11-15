package com.zhijing.core.assist

import com.zhijing.core.generated.pkg.PackageAssist
import com.zhijing.core.generated.protocol.AssistReason
import com.zhijing.core.generated.protocol.AssistTier
import com.zhijing.core.generated.protocol.DeviceCameraKind
import com.zhijing.core.generated.protocol.DeviceMicrophoneKind
import com.zhijing.core.protocol.DeviceProtocol
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 救援电话显示规则与能力定档：与 Node 对拍（assist-v16.json，Node 侧 packages/contract/test/assist.test.ts 读同一份）。
 */
class AssistPhonesTest {
    private val raw = AssistPhonesTest::class.java.classLoader!!.getResourceAsStream("assist-v16.json")!!.readBytes()
    private val vec: JsonObject = Json.parseToJsonElement(raw.toString(Charsets.UTF_8)).jsonObject

    private fun reason(s: String) = AssistReason.entries.first { DeviceProtocol.json.encodeToString(AssistReason.serializer(), it) == "\"$s\"" }

    @Test
    fun phonesMatchSharedVector() {
        val cases = vec["cases"]!!.jsonArray
        assertTrue(cases.size >= 8)
        for (c in cases) {
            val o = c.jsonObject
            val a = o["assist"]!!.let { if (it is JsonNull) null else DeviceProtocol.json.decodeFromJsonElement(PackageAssist.serializer(), it) }
            val got = AssistPhones.phonesFor(a, reason(o["reason"]!!.jsonPrimitive.content), o["online"]!!.jsonPrimitive.boolean)
            val want = o["phones"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(o["name"]!!.jsonPrimitive.content, want, got)
        }
    }

    @Test
    fun tiersMatchSharedVector() {
        val tiers = vec["tiers"]!!.jsonArray
        assertTrue(tiers.isNotEmpty())
        for (t in tiers) {
            val o = t.jsonObject
            val cam = DeviceProtocol.json.decodeFromJsonElement(DeviceCameraKind.serializer(), o["camera"]!!)
            val mic = DeviceProtocol.json.decodeFromJsonElement(DeviceMicrophoneKind.serializer(), o["microphone"]!!)
            val want = DeviceProtocol.json.decodeFromJsonElement(AssistTier.serializer(), o["tier"]!!)
            assertEquals(o.toString(), want, CapabilityDetector.assistTierFor(cam, mic, o["speaker"]!!.jsonPrimitive.boolean))
        }
    }
}
