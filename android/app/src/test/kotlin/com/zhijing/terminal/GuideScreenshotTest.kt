package com.zhijing.terminal

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.core.gateway.GatewayState
import com.zhijing.hal.DeviceHardware
import com.zhijing.hal.NetworkStatus
import com.zhijing.hal.Transport
import com.zhijing.terminal.guide.AttractScreen
import com.zhijing.terminal.guide.GuideMode
import com.zhijing.terminal.guide.GuideScreen
import com.zhijing.terminal.guide.GuideSession
import com.zhijing.terminal.guide.IdlePhase
import com.zhijing.terminal.guide.IdlePolicy
import com.zhijing.terminal.guide.LanguagePanelLogic
import com.zhijing.terminal.guide.LanguageUiConfig
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.ui.screens.ActivatedScreen
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * 导览主界面截图（CI 产物 android-screens，文件名 android-m3-*）。
 *
 * 内容来自测试夹具 fixture-v1.zip：web/tools/package-build 从端到端测试项目真实生成（底图 = e2e/fixtures/space-basemap.png
 * 切出的 PMTiles，点位 GATE A / HALL B / VIEW C 是底图上印着的地名，「您在这里」是夹具设定的设备位），
 * 用开发密钥签名；这里走与终端相同的导入流程（验签、逐文件哈希、双槽切换）后再渲染。
 * 地图用 Compose 后备渲染器（Robolectric 不能加载 MapLibre 的 native 库），叠加层与正式渲染器同一套。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class GuideScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val tmp = TemporaryFolder()

    // 2026-11-08 10:30 Asia/Shanghai
    private val now = 1_762_569_000_000L

    private fun content(): GuideContent {
        val dir = tmp.newFolder()
        val zip = File(dir, "fixture-v1.zip")
        zip.writeBytes(javaClass.classLoader!!.getResourceAsStream("fixture-v1.zip")!!.readBytes())
        val store = PackageStore(File(dir, "content"), PackageTrust.parse(DEV_KEY))
        val result = store.importPackage(FilePackageSource(zip))
        assertTrue(result.toString(), result is ImportResult.Activated)
        return GuideContent(store.active()!!)
    }

    private fun capture(name: String) {
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(500)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-m3-$name.png")
    }

    private fun render(setup: (GuideContent, GuideSession) -> Unit = { _, _ -> }, idle: IdlePhase = IdlePhase.Active): GuideSession {
        val content = content()
        val session = GuideSession(content, now)
        setup(content, session)
        val camera = MapCamera(content.basemap.width.toDouble(), content.basemap.height.toDouble())
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme { GuideScreen(content, session, camera, now, idle) } }
        return session
    }

    private fun shoot(name: String, setup: (GuideContent, GuideSession) -> Unit = { _, _ -> }, idle: IdlePhase = IdlePhase.Active) {
        render(setup, idle)
        capture(name)
    }

    private fun hall(c: GuideContent) = c.pois.first { it.texts.first().title == "HALL B" }.id

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun homePortrait() = shoot("home-portrait")

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun homeLandscape() = shoot("home-landscape")

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun homeLandscapeEnglishFallback() = shoot("home-landscape-en", { _, s -> s.lang = "en" })

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun categoryPortrait() = shoot("category-portrait", { _, s -> s.toggleCategory("venue") }, IdlePhase.Countdown(7))

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun detailPortrait() = shoot("detail-portrait", { c, s -> s.select(hall(c)) })

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun detailLandscape() = shoot("detail-landscape", { c, s ->
        s.lang = "ko"
        s.select(hall(c))
    })

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun searchPortrait() = shoot("search-portrait", { _, s ->
        s.openSearch()
        s.query = "ga"
    })

    /** 语言面板方案一（默认）：竖屏底部面板，列出夹具的全部 4 个语种 */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun languagePanelPortrait() = shoot("language-panel-portrait", { _, s -> s.langPanelOpen = true })

    /** 语言面板方案一：横屏侧边面板 */
    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun languagePanelLandscape() = shoot("language-panel-landscape", { _, s -> s.langPanelOpen = true })

    /** 语言方案二：主页大按钮 + 侧边面板（拍完恢复默认方案一） */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun languageScheme2Portrait() {
        LanguageUiConfig.variant = LanguagePanelLogic.Variant.HOME_BUTTON
        try {
            // 一个用例只能 setContent 一次：第二张在同一组合上打开面板后再截
            val session = render()
            capture("language-scheme2-home-portrait")
            session.langPanelOpen = true
            capture("language-scheme2-panel-portrait")
        } finally {
            LanguageUiConfig.variant = LanguagePanelLogic.Variant.TOP_BUTTON
        }
    }

    /** 语言方案二横屏：主页大按钮 + 右侧边面板（与竖屏同一套侧边落位，拍完恢复默认方案一） */
    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun languageScheme2Landscape() {
        LanguageUiConfig.variant = LanguagePanelLogic.Variant.HOME_BUTTON
        try {
            val session = render()
            capture("language-scheme2-home-landscape")
            session.langPanelOpen = true
            capture("language-scheme2-panel-landscape")
        } finally {
            LanguageUiConfig.variant = LanguagePanelLogic.Variant.TOP_BUTTON
        }
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun searchLandscape() = shoot("search-landscape", { _, s ->
        s.openSearch()
        s.query = "v"
    })

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun attractPortrait() {
        val content = content()
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme { AttractScreen(content, now, driftPhase = 0.35f) } }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(500)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-m3-attract-portrait.png")
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun attractLandscape() {
        val content = content()
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme { AttractScreen(content, now, driftPhase = 0.7f) } }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(500)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-m3-attract-landscape.png")
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun awaitingContentPortrait() {
        val lan = NetworkStatus(Transport.ETHERNET, online = true, validated = true, ipv4 = "192.168.1.20")
        val info = DeviceHardware.current().let {
            TerminalInfo(model = it.displayName, androidRelease = "Android ${it.androidRelease}", resolution = "1080×1920", appVersion = BuildConfig.VERSION_NAME)
        }
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme { ActivatedScreen("端到端测试项目", "测试园区 1 号屏", GatewayState.Online("s", now), false, lan, info, now) } }
        compose.mainClock.advanceTimeBy(1_000)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-m3-awaiting-content-portrait.png")
    }

    @Test
    @Config(sdk = [35])
    fun sessionResetClearsEverything() {
        val content = content()
        val s = GuideSession(content, now)
        s.lang = "ja"
        s.toggleCategory("venue")
        s.openSearch()
        s.query = "hall"
        s.select(hall(content))
        assertEquals(GuideMode.DETAIL, s.mode)
        s.resetToHome()
        assertEquals(GuideMode.HOME, s.mode)
        assertEquals(content.defaultLanguage, s.lang)
        assertEquals("", s.query)
        assertEquals(null, s.selectedId)
        assertEquals(null, s.category)
        assertTrue(s.isClean)
        s.enterAttract()
        assertTrue(s.touch(now + 1)) // 第一下只唤醒
        assertEquals(GuideMode.HOME, s.mode)
    }

    @Test
    @Config(sdk = [35])
    fun idlePolicy() {
        assertEquals(IdlePhase.Active, IdlePolicy.phase(10_000, 60, 180, clean = false))
        assertEquals(IdlePhase.Countdown(10), IdlePolicy.phase(50_000, 60, 180, clean = false))
        assertEquals(IdlePhase.Countdown(1), IdlePolicy.phase(59_500, 60, 180, clean = false))
        assertEquals(IdlePhase.ResetHome, IdlePolicy.phase(60_000, 60, 180, clean = false))
        assertEquals(IdlePhase.Active, IdlePolicy.phase(200_000, 60, 180, clean = true))
        assertEquals(IdlePhase.Attract, IdlePolicy.phase(240_000, 60, 180, clean = true))
    }

    private companion object {
        const val PORTRAIT = "w1080dp-h1920dp-port-mdpi"
        const val LANDSCAPE = "w1920dp-h1080dp-land-mdpi"
        const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="
    }
}
