package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageLanguage
import com.zhijing.core.generated.pkg.PackageMediaRef
import com.zhijing.core.generated.pkg.PackagePhrase
import com.zhijing.core.generated.pkg.PackagePhrasebook
import com.zhijing.core.generated.pkg.PackageText
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 终端「对话」最小版：分类分组、两个方向的显示与朗读语种、音频随大字语种（不跨语种）、只放本地在的文件。
 * 短语库用与 Node 对拍的同一份向量 phrases-v13.json（文字是平台预置问答）。
 */
class PhraseBoardTest {
    private val vec = Json.parseToJsonElement(
        PhraseBoardTest::class.java.classLoader!!.getResourceAsStream("phrases-v13.json")!!.readBytes().toString(Charsets.UTF_8),
    ).jsonObject
    private val manifest = vec["manifest"]!!.jsonObject
    private val settings = Json { ignoreUnknownKeys = true }
        .decodeFromJsonElement(ListSerializer(PackageLanguage.serializer()), manifest["languageSettings"]!!)
    private val fallback = manifest["fallbackLanguages"]!!.jsonArray.map { it.jsonPrimitive.content }
    private val defaultLanguage = manifest["defaultLanguage"]!!.jsonPrimitive.content
    private val book = ContentFormat.parsePhrasebook(vec["phrasebook"].toString().toByteArray())
    private val all: (PackageMediaRef) -> Boolean = { true }

    private fun chain(lang: String) = ContentSelect.languageChain(defaultLanguage, fallback, settings, lang)
    private fun phrase(id: String) = book.phrases.first { it.id == id }

    private fun speak(id: String, direction: PhraseBoard.Direction, visitor: String, exists: (PackageMediaRef) -> Boolean = all): PhraseBoard.Spoken? {
        val s = PhraseBoard.speakLang(direction, visitor, defaultLanguage)
        val l = PhraseBoard.listLang(direction, visitor, defaultLanguage)
        return PhraseBoard.speak(phrase(id), chain(s), s, chain(l), l, exists)
    }

    @Test
    fun sectionsFollowCategoryOrderAndListLanguage() {
        val en = PhraseBoard.sections(book, chain("en"), "en")
        assertEquals(listOf("facilities", "safety"), en.map { it.key })
        assertEquals("Facilities", en[0].name?.text)
        assertEquals(listOf("p-toilet", "p-say-again"), en[0].items.map { it.phrase.id })
        assertEquals("Where is the restroom?", en[0].items[0].label.text)
        // 只有日文的短语：英文列表里照样列出，显示日文并标回退
        assertEquals("ja", en[0].items[1].label.lang)
        assertTrue(en[0].items[1].label.fallback)
        // 韩文：分类名「急救与安全」没有韩文 → 日文没有 → 英文
        val ko = PhraseBoard.sections(book, chain("ko"), "ko")
        assertEquals("시설", ko[0].name?.text)
        assertEquals("First aid and safety", ko[1].name?.text)
        assertEquals("My child is missing.", ko[1].items[0].label.text)
    }

    @Test
    fun emptyAndUnknownCategories() {
        val orphan = PackagePhrase(
            id = "p-orphan",
            categoryKey = "other",
            intent = "other",
            texts = listOf(PackageText("zh-Hans", "测试文本：未归类短语")),
            audio = emptyList(),
        )
        val silent = PackagePhrase(id = "p-blank", categoryKey = "safety", intent = "blank", texts = listOf(PackageText("en", " ")), audio = emptyList())
        val b = PackagePhrasebook(book.categories, listOf(silent, orphan))
        val sections = PhraseBoard.sections(b, chain("zh-Hans"), "zh-Hans")
        // 没有文字的短语不列，空分类不列；分类表里找不到的放最后、组名为 null
        assertEquals(listOf("other"), sections.map { it.key })
        assertNull(sections[0].name)
    }

    @Test
    fun visitorSpeaksShowsDefaultLanguageAndPlaysIt() {
        // 游客（英文）点「洗手间」：大字中文给工作人员看并朗读中文 opus，小字英文确认
        val s = speak("p-toilet", PhraseBoard.Direction.VISITOR, "en")!!
        assertEquals("请问洗手间在哪里？", s.spoken.text)
        assertEquals("Where is the restroom?", s.confirm?.text)
        assertEquals("zh-Hans", s.audio?.lang)
        assertEquals("opus", s.audio?.ref?.format)
        assertEquals(PhraseBoard.key("p-toilet", "zh-Hans"), s.key)
    }

    @Test
    fun staffSpeaksInVisitorLanguage() {
        // 工作人员对日文游客：大字日文；日文只有 mp3 也照放
        val ja = speak("p-toilet", PhraseBoard.Direction.STAFF, "ja")!!
        assertEquals("トイレはどこですか？", ja.spoken.text)
        assertEquals("请问洗手间在哪里？", ja.confirm?.text)
        assertEquals("mp3", ja.audio?.ref?.format)
        // 韩文游客：文字有韩文，但韩文没有音频 → 不播（不拿日文或英文的音频顶替）
        val ko = speak("p-toilet", PhraseBoard.Direction.STAFF, "ko")!!
        assertEquals("화장실이 어디에 있나요?", ko.spoken.text)
        assertNull(ko.audio)
        assertNull(ko.key)
    }

    @Test
    fun audioFollowsShownTextLanguageWhenTextFallsBack() {
        // 「走失」没有日文：日文游客端显示英文（回退），音频也跟着英文
        val s = speak("p-lost-child", PhraseBoard.Direction.STAFF, "ja")!!
        assertEquals("en", s.spoken.lang)
        assertTrue(s.spoken.fallback)
        assertEquals("en", s.audio?.lang)
        assertTrue(s.audio!!.fallback)
        // 与共享规则 PhraseSelect.pickAudio 一致
        assertEquals(PhraseSelect.pickAudio(chain("ja"), phrase("p-lost-child"), "ja")?.ref, s.audio?.ref)
    }

    @Test
    fun onlyLocalFilesArePlayed() {
        // 英文 opus 不在本地 → 用英文 mp3；英文都不在 → 不播，也不跨到中文
        val noOpus = speak("p-lost-child", PhraseBoard.Direction.STAFF, "en") { it.format != "opus" }!!
        assertEquals("mp3", noOpus.audio?.ref?.format)
        val none = speak("p-lost-child", PhraseBoard.Direction.STAFF, "en") { it.lang != "en" }!!
        assertEquals("My child is missing.", none.spoken.text)
        assertNull(none.audio)
    }

    @Test
    fun sameLanguageHasNoConfirmLine() {
        // 游客语种就是默认语种：两个方向都只显示一行
        val s = speak("p-toilet", PhraseBoard.Direction.VISITOR, "zh-Hans")!!
        assertNull(s.confirm)
        // 只有日文的短语，中文游客说：大字回退成日文，小字中文也回退到同一条日文 → 不重复显示
        val ja = speak("p-say-again", PhraseBoard.Direction.VISITOR, "zh-Hans")!!
        assertEquals("ja", ja.spoken.lang)
        assertNull(ja.confirm)
        assertEquals("opus", ja.audio?.ref?.format)
    }

    @Test
    fun keysAndDirections() {
        assertTrue(PhraseBoard.isPhraseKey(PhraseBoard.key("p-toilet", "en")))
        assertFalse(PhraseBoard.isPhraseKey(NarrationSelect.key("p-toilet", "en")))
        assertFalse(PhraseBoard.isPhraseKey(null))
        assertEquals("en", PhraseBoard.listLang(PhraseBoard.Direction.VISITOR, "en", "zh-Hans"))
        assertEquals("zh-Hans", PhraseBoard.speakLang(PhraseBoard.Direction.VISITOR, "en", "zh-Hans"))
        assertEquals("zh-Hans", PhraseBoard.listLang(PhraseBoard.Direction.STAFF, "en", "zh-Hans"))
        assertEquals("en", PhraseBoard.speakLang(PhraseBoard.Direction.STAFF, "en", "zh-Hans"))
    }
}
