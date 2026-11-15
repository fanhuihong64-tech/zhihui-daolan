package com.zhijing.terminal

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.core.content.PhraseBoard
import com.zhijing.terminal.guide.GuideMode
import com.zhijing.terminal.guide.GuideScreen
import com.zhijing.terminal.guide.GuideSession
import com.zhijing.terminal.guide.LocalNarration
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.guide.NarrationState
import com.zhijing.terminal.guide.StaticNarration
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * 终端「对话」最小版：常用语页（内容包 v1.3 phrases.json，CI 产物文件名 android-m3-phrases-*）。
 *
 * 夹具 fixture-v13.zip 由 web/tools/package-build/src/fixture-v11.ts --phrases 生成：底图、点位（底图上印着的地名）与讲解同 fixture-v12，
 * 短语是平台预置的景区常用问答；中文 opus + mp3、英文 opus 是测试音调，日文与韩文没有短语音频。
 * 夹具与其他夹具一样用开发密钥签名（keyId ef2bfba6b870c56f），这里信任开发密钥公钥。
 * 播放器换成固定状态（Robolectric 里不出声），其余与真机同一套界面。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GuidePhrasesScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val tmp = TemporaryFolder()

    // 2026-11-08 10:30 Asia/Shanghai
    private val now = 1_762_569_000_000L

    private fun content(): GuideContent {
        val zip = File(tmp.root, "fixture-v13.zip")
        zip.writeBytes(javaClass.classLoader!!.getResourceAsStream("fixture-v13.zip")!!.readBytes())
        val store = PackageStore(File(tmp.root, "content"), PackageTrust.parse(DEV_KEY))
        val result = store.importPackage(FilePackageSource(zip))
        assertTrue(result.toString(), result is ImportResult.Activated)
        return GuideContent(store.active()!!)
    }

    private fun toilet(c: GuideContent) = c.phrasebook!!.phrases.first { it.intent == "toilet" }

    private fun shoot(name: String, lang: String, direction: PhraseBoard.Direction, spoken: Boolean, playing: Boolean) {
        val content = content()
        val session = GuideSession(content, now)
        session.lang = lang
        session.openPhrases()
        session.switchPhraseDirection(direction)
        val said = if (spoken) content.phraseSpeak(toilet(content), direction, lang) else null
        if (spoken) session.phraseSpokenId = toilet(content).id
        val state = said?.key?.takeIf { playing }?.let { NarrationState(key = it, playing = true, positionMs = 900, durationMs = 3_000) } ?: NarrationState()
        val player = StaticNarration(state)
        val camera = MapCamera(content.basemap.width.toDouble(), content.basemap.height.toDouble())
        compose.mainClock.autoAdvance = false
        compose.setContent {
            TerminalTheme {
                CompositionLocalProvider(LocalNarration provides player) { GuideScreen(content, session, camera, now) }
            }
        }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(500)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-m3-phrases-$name.png")
    }

    /** 竖屏英文游客说：点了「洗手间」，大字中文给工作人员看、正在朗读中文 */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun visitorSpeaksPortrait() = shoot("visitor-portrait-en", "en", PhraseBoard.Direction.VISITOR, spoken = true, playing = true)

    /** 横屏韩文，工作人员说：大字韩文，没有韩文语音 → 写明请看屏幕 */
    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun staffSpeaksNoAudioLandscape() = shoot("staff-landscape-ko", "ko", PhraseBoard.Direction.STAFF, spoken = true, playing = false)

    /** 横屏中文：刚打开，只有分类与列表 */
    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun listLandscape() = shoot("list-landscape-zh", "zh-Hans", PhraseBoard.Direction.VISITOR, spoken = false, playing = false)

    /** 闲置回首页：清掉方向与刚点的那条，回到干净首页；没有短语库的包关掉常用语页 */
    @Test
    @Config(sdk = [35])
    fun resetClearsPhrases() {
        val c = content()
        val s = GuideSession(c, now)
        s.openPhrases()
        s.switchPhraseDirection(PhraseBoard.Direction.STAFF)
        s.phraseSpokenId = toilet(c).id
        assertEquals(GuideMode.PHRASES, s.mode)
        s.resetToHome()
        assertEquals(GuideMode.HOME, s.mode)
        assertEquals(PhraseBoard.Direction.VISITOR, s.phraseDirection)
        assertNull(s.phraseSpokenId)
        assertTrue(s.isClean)
    }

    private companion object {
        const val PORTRAIT = "w1080dp-h1920dp-port-mdpi"
        const val LANDSCAPE = "w1920dp-h1080dp-land-mdpi"
        /** 开发密钥公钥（夹具 fixture-v13 与其他夹具同用开发密钥签名，keyId ef2bfba6b870c56f） */
        const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="
    }
}
