package com.zhijing.core.content

import com.zhijing.core.generated.pkg.PackageLanguage
import com.zhijing.core.generated.pkg.PackageMediaRef
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 讲解离线播放的选取：语言回退（到默认语种）、格式偏好、只放本地在的文件；以及播放器的换轨与停止规则。
 * 语言设置同夹具 fixture-v11：简体中文（默认）、English、日本語（回退英文）、한국어（回退日文）。
 */
class NarrationSelectTest {
    private val settings = listOf(
        PackageLanguage(lang = "zh-Hans", displayName = "简体中文", fallbackLang = null),
        PackageLanguage(lang = "en", displayName = "English", fallbackLang = null),
        PackageLanguage(lang = "ja", displayName = "日本語", fallbackLang = "en"),
        PackageLanguage(lang = "ko", displayName = "한국어", fallbackLang = "ja"),
    )

    private fun chain(lang: String, fallback: List<String> = emptyList(), withSettings: Boolean = true) =
        ContentSelect.languageChain("zh-Hans", fallback, if (withSettings) settings else null, lang)

    private fun ref(lang: String, format: String) = PackageMediaRef(
        lang = lang,
        file = "blobs/$lang-$format.$format",
        sha256 = "0".repeat(64),
        durationMs = 3_000,
        format = format,
        size = 1_000,
    )

    private val zhOpus = ref("zh-Hans", "opus")
    private val zhMp3 = ref("zh-Hans", "mp3")
    private val enOpus = ref("en", "opus")
    private val enMp3 = ref("en", "mp3")
    private val all = listOf(zhMp3, zhOpus, enMp3, enOpus)
    private val everything: (PackageMediaRef) -> Boolean = { true }

    @Test
    fun picksRequestedLanguageAndPrefersOpus() {
        val got = NarrationSelect.pick(chain("en"), all, "en", everything)!!
        assertEquals(enOpus, got.ref)
        assertEquals("en", got.lang)
        assertFalse(got.fallback)
    }

    @Test
    fun missingLanguageFallsBackToDefaultAndIsMarked() {
        // 没有逐语种回退设置（v1.0 包）：韩文直接回落默认语种中文
        val got = NarrationSelect.pick(chain("ko", withSettings = false), all, "ko", everything)!!
        assertEquals(zhOpus, got.ref)
        assertEquals("zh-Hans", got.lang)
        assertTrue(got.fallback)
    }

    @Test
    fun followsProjectChainBeforeDefault() {
        // 韩文 → 日文（没有）→ 英文（有）：放英文，标回退
        val got = NarrationSelect.pick(chain("ko"), all, "ko", everything)!!
        assertEquals("en", got.lang)
        assertTrue(got.fallback)
        // 只有中文时，链走到底落到默认语种
        val zhOnly = NarrationSelect.pick(chain("ko"), listOf(zhMp3, zhOpus), "ko", everything)!!
        assertEquals("zh-Hans", zhOnly.lang)
        assertEquals(zhOpus, zhOnly.ref)
    }

    @Test
    fun missingLocalOpusUsesMp3OfSameLanguage() {
        val got = NarrationSelect.pick(chain("en"), all, "en", { it != enOpus })!!
        assertEquals(enMp3, got.ref)
        assertFalse(got.fallback)
    }

    @Test
    fun noLocalFileForLanguageFallsToNextLanguage() {
        // 英文两个文件都不在本地（被回收或没下完）：不放链外语种、也不联网，落到默认语种中文
        val got = NarrationSelect.pick(chain("en"), all, "en", { it.lang != "en" })!!
        assertEquals("zh-Hans", got.lang)
        assertTrue(got.fallback)
    }

    @Test
    fun nothingLocalMeansNoPlayer() {
        assertNull(NarrationSelect.pick(chain("en"), all, "en", { false }))
        assertNull(NarrationSelect.pick(chain("en"), emptyList(), "en", everything))
        // 链上没有的语种（包里只有法文，项目没启用）不放
        assertNull(NarrationSelect.pick(chain("en"), listOf(ref("fr", "opus")), "en", everything))
    }

    @Test
    fun agreesWithSharedRuleWhenEverythingIsLocal() {
        // 文件都在本地时与 ContentSelect.pickAudio（与 Node 对拍的规则）结果一致
        for (lang in listOf("zh-Hans", "en", "ja", "ko")) {
            for (target in ContentSelect.AudioTarget.entries) {
                assertEquals(
                    "$lang $target",
                    ContentSelect.pickAudio(chain(lang), all, lang, target),
                    NarrationSelect.pick(chain(lang), all, lang, everything, target),
                )
            }
        }
    }

    @Test
    fun formatRankingKeepsPackageOrderAndPutsUnknownLast() {
        val odd = PackageMediaRef(lang = "en", file = "blobs/x.wav", sha256 = "0".repeat(64), durationMs = null, format = null, size = 1)
        assertEquals(listOf(enOpus, enMp3, odd), NarrationSelect.ranked(listOf(odd, enMp3, enOpus)))
        assertEquals(listOf(enMp3, enOpus, odd), NarrationSelect.ranked(listOf(odd, enMp3, enOpus), ContentSelect.AudioTarget.H5))
    }

    @Test
    fun trackSwitchOnLanguageChange() {
        val key = NarrationSelect.key("p1", "zh-Hans")
        assertEquals("p1|en", NarrationSelect.switchedKey(key, "p1", "p1|en"))
        // 回退后实际语种没变：不重放
        assertNull(NarrationSelect.switchedKey(key, "p1", "p1|zh-Hans"))
        // 不是这个点位的、或播放器空着：不动
        assertNull(NarrationSelect.switchedKey(key, "p2", "p2|en"))
        assertNull(NarrationSelect.switchedKey(null, "p1", "p1|en"))
        // 新语种连回退都没有本地音频：不换（由调用方停）
        assertNull(NarrationSelect.switchedKey(key, "p1", null))
        // 点位 ID 是另一个的前缀时不误认
        assertFalse(NarrationSelect.isFor("p10|en", "p1"))
    }

    @Test
    fun stopsWhenLeavingDetailOrGoingHome() {
        val key = NarrationSelect.key("p1", "en")
        assertFalse(NarrationSelect.shouldStop(key, "p1"))
        // 回首页（含闲置清理）、进屏保、搜索、导航：都不在详情页
        assertTrue(NarrationSelect.shouldStop(key, null))
        // 换到另一个点位的详情
        assertTrue(NarrationSelect.shouldStop(key, "p2"))
        // 播放器空着
        assertFalse(NarrationSelect.shouldStop(null, null))
        // 常用语只在常用语页开着时放
        val phrase = PhraseBoard.key("p-toilet", "zh-Hans")
        assertFalse(NarrationSelect.shouldStop(phrase, null, phrasesOpen = true))
        assertTrue(NarrationSelect.shouldStop(phrase, null, phrasesOpen = false))
        assertTrue(NarrationSelect.shouldStop(key, null, phrasesOpen = true))
    }

    @Test
    fun videoPausesNarrationAndHandsItBack() {
        val k = NarrationSelect.key("p1", "en")
        // 轮到有声视频且编排要求让路：在放的讲解先停；没在放、编排是「视频静音」、或是常用语，都不动
        assertTrue(NarrationSelect.pauseForVideo(k, playing = true, pauseNarration = true))
        assertFalse(NarrationSelect.pauseForVideo(k, playing = false, pauseNarration = true))
        assertFalse(NarrationSelect.pauseForVideo(k, playing = true, pauseNarration = false))
        assertFalse(NarrationSelect.pauseForVideo(null, playing = true, pauseNarration = true))
        assertFalse(NarrationSelect.pauseForVideo(PhraseBoard.KEY_PREFIX + "x|en", playing = true, pauseNarration = true))
        // 视频换下：同一条、停在原处 → 接着放
        assertTrue(NarrationSelect.resumeAfterVideo(k, k, playing = false, ended = false, leaving = false))
        // 游客中途自己点了讲解、换了语种、已放完、没暂停过：不动
        assertFalse(NarrationSelect.resumeAfterVideo(k, k, playing = true, ended = false, leaving = false))
        assertFalse(NarrationSelect.resumeAfterVideo(k, NarrationSelect.key("p1", "ja"), playing = false, ended = false, leaving = false))
        assertFalse(NarrationSelect.resumeAfterVideo(k, k, playing = false, ended = true, leaving = false))
        assertFalse(NarrationSelect.resumeAfterVideo(null, k, playing = false, ended = false, leaving = false))
        // 离开详情（轮播整个撤掉）：不接着放，交给停止规则
        assertFalse(NarrationSelect.resumeAfterVideo(k, k, playing = false, ended = false, leaving = true))
        assertTrue(NarrationSelect.shouldStop(k, detailPoiId = null))
    }
}
