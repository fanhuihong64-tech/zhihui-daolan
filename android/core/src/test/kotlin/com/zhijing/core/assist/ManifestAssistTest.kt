package com.zhijing.core.assist

import com.zhijing.core.content.ContentFormat
import com.zhijing.core.generated.pkg.PackageAssist
import com.zhijing.core.generated.protocol.AssistReason
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.zip.ZipInputStream

/**
 * 清单里的现场求助电话按修订号读取：v1.5（只有公告、没有 assist）照常读，assist 为 null 时屏上只显示 120；
 * v1.6（公告与 assist 同时在）两样都读得出。清单取自测试夹具 fixture-v13.zip，只改修订号与 assist 字段。
 */
class ManifestAssistTest {
    private val base: JsonObject = run {
        val zip = ManifestAssistTest::class.java.classLoader!!.getResourceAsStream("fixture-v13.zip")!!
        ZipInputStream(zip).use { z ->
            generateSequence { z.nextEntry }.first { it.name == ContentFormat.MANIFEST }
            Json.parseToJsonElement(z.readBytes().toString(Charsets.UTF_8)).jsonObject
        }
    }

    private fun manifest(revision: Int, assist: JsonElement?): ByteArray {
        val m = base.toMutableMap()
        m["formatRevision"] = JsonPrimitive(revision)
        if (assist == null) m.remove("assist") else m["assist"] = assist
        return JsonObject(m).toString().toByteArray(Charsets.UTF_8)
    }

    @Test
    fun v15WithoutAssistStillReads() {
        val m = ContentFormat.parseManifest(manifest(5, null))
        assertEquals(5L, m.formatRevision)
        assertNull(m.assist)
        assertEquals(listOf("120"), AssistPhones.phonesFor(m.assist, AssistReason.UNWELL, true))
    }

    @Test
    fun v16CarriesAssistAlongsideNotices() {
        val assist = buildJsonObject {
            put("emergencyPhone", "120")
            put("rescuePhone", "0731-0000000")
        }
        val m = ContentFormat.parseManifest(manifest(6, assist))
        assertEquals(6L, m.formatRevision)
        assertEquals(PackageAssist(emergencyPhone = "120", rescuePhone = "0731-0000000"), m.assist)
        assertEquals(listOf("120", "0731-0000000"), AssistPhones.phonesFor(m.assist, AssistReason.UNWELL, true))
        // 同一个 v1.6 包里的公告文件照常解析（公告格式不因 assist 改变）
        val notices = ContentFormat.parseNotices(
            """{"notices":[{"id":"00000000-0000-7000-8000-0000000000f1","titles":[{"lang":"zh-Hans","text":"测试文本：公告"}],"bodies":[],"level":"normal","startsAt":"2026-11-01T09:00:00+08:00","endsAt":null}]}""".toByteArray(),
        )
        assertEquals(1, notices.notices.size)
    }

    @Test
    fun v16WithoutRescuePhoneFallsBackTo120() {
        val assist = buildJsonObject {
            put("emergencyPhone", "120")
            put("rescuePhone", null as String?)
        }
        val m = ContentFormat.parseManifest(manifest(6, assist))
        assertNull(m.assist?.rescuePhone)
        assertEquals(listOf("120"), AssistPhones.phonesFor(m.assist, AssistReason.UNWELL, true))
    }
}
