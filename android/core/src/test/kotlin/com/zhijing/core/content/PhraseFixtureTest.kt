package com.zhijing.core.content

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/**
 * 夹具 fixture-v13.zip（web/tools/package-build/src/fixture-v11.ts --phrases 生成：底图、点位与讲解同 fixture-v12，
 * 加平台预置常用问答；中文 opus + mp3、英文 opus 是测试音调，日文与韩文没有短语音频）走完整导入后：
 * 讲解与常用语都只读本地内容包，文件被回收时按规则回落或不播。
 *
 * 签名：开发密钥种子不在本沙箱，夹具用沙箱生成的测试密钥签名，这里信任它的公钥（keyId d09f981bb4160236，只用于测试）。
 */
class PhraseFixtureTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private fun content(): Pair<PackageStore, GuideContent> {
        val s = PackageStore(File(tmp.root, "content"), PackageTrust.parse(FIXTURE_V13_KEY))
        val f = File(tmp.root, "v13.zip").apply {
            writeBytes(PhraseFixtureTest::class.java.classLoader!!.getResourceAsStream("fixture-v13.zip")!!.readBytes())
        }
        val r = s.importPackage(FilePackageSource(f))
        assertTrue(r.toString(), r is ImportResult.Activated)
        return s to GuideContent(s.active()!!)
    }

    @Test
    fun phrasebookLoadsAndSpeaksFromLocalFiles() {
        val (_, c) = content()
        val book = c.phrasebook
        assertNotNull(book)
        val visitorEn = c.phraseSections(PhraseBoard.Direction.VISITOR, "en")
        assertEquals("Facilities", visitorEn.first().name?.text)
        val toilet = book!!.phrases.first { it.intent == "toilet" }
        // 英文游客说：大字中文、朗读中文 opus，文件在本地
        val v = c.phraseSpeak(toilet, PhraseBoard.Direction.VISITOR, "en")!!
        assertEquals("zh-Hans", v.spoken.lang)
        assertEquals("opus", v.audio?.ref?.format)
        assertTrue(c.localFile(v.audio!!.ref).isFile)
        // 工作人员对韩文游客说：大字韩文，没有韩文音频 → 不播
        val k = c.phraseSpeak(toilet, PhraseBoard.Direction.STAFF, "ko")!!
        assertEquals("ko", k.spoken.lang)
        assertNull(k.audio)
        // 工作人员对英文游客说：英文 opus
        assertEquals("en", c.phraseSpeak(toilet, PhraseBoard.Direction.STAFF, "en")?.audio?.lang)
    }

    @Test
    fun narrationFallsBackWhenLocalFileIsGone() {
        val (_, c) = content()
        val hall = c.pois.first { it.texts.first().title == "HALL B" }
        assertEquals("en", c.audio(hall, "en")?.lang)
        // 韩文 → 日文（无讲解）→ 英文：回退并标注
        val ko = c.audio(hall, "ko")!!
        assertEquals("en", ko.lang)
        assertTrue(ko.fallback)
        // 英文 opus 被回收：用英文 mp3；英文两个都没了：落到默认语种中文
        val enOpus = hall.audio.first { it.lang == "en" && it.format == "opus" }
        val enMp3 = hall.audio.first { it.lang == "en" && it.format == "mp3" }
        assertTrue(c.localFile(enOpus).delete())
        assertEquals("mp3", c.audio(hall, "en")?.ref?.format)
        assertTrue(c.localFile(enMp3).delete())
        val zh = c.audio(hall, "en")!!
        assertEquals("zh-Hans", zh.lang)
        assertTrue(zh.fallback)
    }

    private companion object {
        const val FIXTURE_V13_KEY = "o38PMNCw+bc0jg431Z+tBZC+IbhIzvErkNbTPKNynws="
    }
}
