package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageLanguage
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 内容包 v1.3 常用短语库：与 Node 对拍（phrases-v13.json，与 web/tools/package-build/test/vectors/phrases-v13.json
 * 同一份字节，Node 侧的测试会比对两份字节）。phrases.json 本身用生成的 PackagePhrasebook 解析。
 */
class PhrasebookTest {
    private val raw = PhrasebookTest::class.java.classLoader!!.getResourceAsStream("phrases-v13.json")!!.readBytes()
    private val vec: JsonObject = Json.parseToJsonElement(raw.toString(Charsets.UTF_8)).jsonObject
    private val json = Json { ignoreUnknownKeys = true }
    private val manifest = vec["manifest"]!!.jsonObject
    private val settings = json.decodeFromJsonElement(ListSerializer(PackageLanguage.serializer()), manifest["languageSettings"]!!)
    private val fallback = manifest["fallbackLanguages"]!!.jsonArray.map { it.jsonPrimitive.content }
    private val defaultLanguage = manifest["defaultLanguage"]!!.jsonPrimitive.content
    private val book = ContentFormat.parsePhrasebook(vec["phrasebook"].toString().toByteArray())

    private fun chain(lang: String) = ContentSelect.languageChain(defaultLanguage, fallback, settings, lang)
    private fun JsonElement.strOrNull(): String? = if (this is JsonNull) null else jsonPrimitive.content
    private fun JsonElement.boolOrNull(): Boolean? = if (this is JsonNull) null else jsonPrimitive.boolean

    @Test
    fun parsesPhrasebook() {
        assertEquals(listOf("facilities", "safety"), book.categories.map { it.key })
        assertEquals(3, book.phrases.size)
        assertEquals("toilet", book.phrases.first().intent)
    }

    @Test
    fun chainsMatchNode() {
        for (c in vec["chains"]!!.jsonArray.map { it.jsonObject }) {
            val lang = c["lang"]!!.jsonPrimitive.content
            assertEquals(lang, c["chain"]!!.jsonArray.map { it.jsonPrimitive.content }, chain(lang))
        }
    }

    @Test
    fun textsMatchNode() {
        for (c in vec["texts"]!!.jsonArray.map { it.jsonObject }) {
            val lang = c["lang"]!!.jsonPrimitive.content
            val phrase = book.phrases.first { it.id == c["phraseId"]!!.jsonPrimitive.content }
            val got = PhraseSelect.pickText(chain(lang), phrase.texts, lang)
            assertEquals(c.toString(), c["text"]!!.strOrNull(), got?.text)
            assertEquals(c.toString(), c["actualLang"]!!.strOrNull(), got?.lang)
            assertEquals(c.toString(), c["fallback"]!!.boolOrNull(), got?.fallback)
        }
    }

    @Test
    fun audioMatchesNode() {
        for (c in vec["audio"]!!.jsonArray.map { it.jsonObject }) {
            val lang = c["lang"]!!.jsonPrimitive.content
            val target = if (c["target"]!!.jsonPrimitive.content == "h5") ContentSelect.AudioTarget.H5 else ContentSelect.AudioTarget.TERMINAL
            val phrase = book.phrases.first { it.id == c["phraseId"]!!.jsonPrimitive.content }
            val got = PhraseSelect.pickAudio(chain(lang), phrase, lang, target)
            assertEquals(c.toString(), c["file"]!!.strOrNull(), got?.ref?.file)
            assertEquals(c.toString(), c["actualLang"]!!.strOrNull(), got?.lang)
            assertEquals(c.toString(), c["fallback"]!!.boolOrNull(), got?.fallback)
        }
    }

    @Test
    fun categoryNamesMatchNode() {
        for (c in vec["categoryNames"]!!.jsonArray.map { it.jsonObject }) {
            val lang = c["lang"]!!.jsonPrimitive.content
            val cat = book.categories.first { it.key == c["key"]!!.jsonPrimitive.content }
            val got = PhraseSelect.pickText(chain(lang), cat.names, lang)
            assertEquals(c.toString(), c["text"]!!.strOrNull(), got?.text)
            assertEquals(c.toString(), c["actualLang"]!!.strOrNull(), got?.lang)
            assertEquals(c.toString(), c["fallback"]!!.boolOrNull(), got?.fallback)
        }
    }

    @Test
    fun audioNeverCrossesLanguages() {
        val toilet = book.phrases.first { it.intent == "toilet" }
        assertEquals("ko", PhraseSelect.pickText(chain("ko"), toilet.texts, "ko")!!.lang)
        assertNull(PhraseSelect.pickAudio(chain("ko"), toilet, "ko"))
        assertTrue(PhraseSelect.pickAudio(chain("ja"), toilet, "ja")!!.ref.file.endsWith(".mp3"))
    }
}
