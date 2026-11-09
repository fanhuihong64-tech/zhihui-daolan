package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageNotice
import com.zhijing.core.generated.pkg.PackageNoticeLevel
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * 内容包 v1.5 公告选取规则：与 Node 对拍（notices-v15.json，与 web/packages/core/test/vectors/notices-v15.json
 * 同一份字节）。规则实现 [NoticeSelect] 逐条照抄 web/packages/core/src/notices.ts。
 */
class NoticeSelectTest {
    private val raw = NoticeSelectTest::class.java.classLoader!!.getResourceAsStream("notices-v15.json")!!.readBytes()
    private val vec = Json.parseToJsonElement(raw.toString(Charsets.UTF_8)).jsonObject

    private fun noticeOf(o: kotlinx.serialization.json.JsonObject): PackageNotice = PackageNotice(
        id = o["id"]!!.jsonPrimitive.content,
        titles = emptyList(),
        bodies = emptyList(),
        level = if (o["level"]!!.jsonPrimitive.content == "important") PackageNoticeLevel.IMPORTANT else PackageNoticeLevel.NORMAL,
        startsAt = o["startsAt"]!!.jsonPrimitive.content,
        endsAt = o["endsAt"]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content,
    )

    @Test
    fun vectorsMatchNode() {
        val cases = vec["cases"]!!.jsonArray.map { it.jsonObject }
        assertEquals(8, cases.size)
        for (c in cases) {
            val name = c["name"]!!.jsonPrimitive.content
            val notices = c["notices"]!!.jsonArray.map { noticeOf(it.jsonObject) }
            val now = NoticeSelect.parseEpochMs(c["now"]!!.jsonPrimitive.content)!!
            val generatedAt = NoticeSelect.parseEpochMs(c["generatedAt"]!!.jsonPrimitive.content)
            val selection = NoticeSelect.select(notices, now, generatedAt)
            val expect = c["expect"]!!.jsonObject
            assertEquals(name, expect["active"]!!.jsonArray.map { it.jsonPrimitive.content }, selection.active.map { it.id })
            assertEquals(name, expect["home"]!!.jsonArray.map { it.jsonPrimitive.content }, NoticeSelect.home(selection).map { it.id })
            assertEquals(
                name,
                expect["standby"]?.takeIf { it !is JsonNull }?.jsonPrimitive?.content,
                NoticeSelect.standby(selection)?.id,
            )
            assertEquals(name, expect["clockSkew"]!!.jsonPrimitive.boolean, selection.clockSkew)
        }
    }
}
