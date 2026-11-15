package com.zhijing.terminal

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.hal.NetworkStatus
import com.zhijing.hal.Transport
import com.zhijing.terminal.guide.GuideScreen
import com.zhijing.terminal.guide.GuideSession
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.ui.components.ZjAppIcon
import com.zhijing.terminal.ui.objects.ObjectsSampleScreen
import com.zhijing.terminal.ui.objects.ZjButton
import com.zhijing.terminal.ui.objects.ZjButtonLabel
import com.zhijing.terminal.ui.objects.ZjButtonVariant
import com.zhijing.terminal.ui.screens.ActivationCodeScreen
import com.zhijing.terminal.ui.screens.CodeFeedback
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * 物件样板页、五种物件换色后的四个代表页面（首页 / 导览 / 激活 / 已激活）、新 App 图标的竖横屏截图。
 * 竖屏 1080×1920、横屏 1920×1080；样板页另拍一张「无字版」（状态名全去掉，只留物件名）。
 * 内容来自既有测试夹具（fixture-v1 首页、fixture-v12 导航），不编数据。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ObjectsScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val tmp = TemporaryFolder()

    private val now = 1_762_569_000_000L

    private fun content(resource: String): GuideContent {
        val dir = tmp.newFolder()
        val zip = File(dir, resource)
        zip.writeBytes(javaClass.classLoader!!.getResourceAsStream(resource)!!.readBytes())
        val store = PackageStore(File(dir, "content"), PackageTrust.parse(DEV_KEY))
        val result = store.importPackage(FilePackageSource(zip))
        assertTrue(result.toString(), result is ImportResult.Activated)
        return GuideContent(store.active()!!)
    }

    private fun shoot(name: String, content: @Composable () -> Unit) {
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme { content() } }
        compose.mainClock.advanceTimeBy(1_000)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-objects-$name.png")
    }

    private fun guide(name: String, resource: String, setup: (GuideContent, GuideSession) -> Unit = { _, _ -> }) {
        val c = content(resource)
        val session = GuideSession(c, now)
        setup(c, session)
        val camera = MapCamera(c.basemap.width.toDouble(), c.basemap.height.toDouble())
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme { GuideScreen(c, session, camera, now, flowPhase = 0.4f) } }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
        compose.mainClock.advanceTimeBy(500)
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/android-objects-$name.png")
    }

    private fun poi(c: GuideContent, title: String) = c.pois.first { it.texts.first().title == title }

    private val info = com.zhijing.hal.DeviceHardware.current().let {
        TerminalInfo(
            model = it.displayName,
            androidRelease = "Android ${it.androidRelease}",
            resolution = "1080×1920",
            appVersion = BuildConfig.VERSION_NAME,
        )
    }

    // ── 样板页 ──────────────────────────────────────────────────

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun objectsPortrait() = shoot("sample-portrait") { ObjectsSampleScreen() }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun objectsLandscape() = shoot("sample-landscape") { ObjectsSampleScreen() }

    /** 无字版：状态名全遮掉，只留物件名（验收「无字测试」） */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun objectsNoText() = shoot("sample-no-text-portrait") { ObjectsSampleScreen(showStateLabels = false) }

    // ── 首页 ────────────────────────────────────────────────────

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun homePortrait() = guide("home-portrait", "fixture-v1.zip")

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun homeLandscape() = guide("home-landscape", "fixture-v1.zip")

    // ── 导览页 ──────────────────────────────────────────────────

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun navPortrait() = guide("nav-portrait", "fixture-v12.zip") { c, s ->
        s.startNav(listOf(poi(c, "HALL B").id), tour = false)
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun navLandscape() = guide("nav-landscape", "fixture-v12.zip") { c, s ->
        s.startNav(listOf(poi(c, "VIEW C").id), tour = false)
    }

    // ── 激活页 ──────────────────────────────────────────────────

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun activationPortrait() = shoot("activation-portrait") {
        ActivationCodeScreen("Q7KM4P2", null, false, now, info, {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun activationLandscape() = shoot("activation-landscape") {
        ActivationCodeScreen("Q7KM4P2XHD9R", CodeFeedback.Invalid(3), false, now, info, {}, {}, {}, {}, {})
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun activatedPortrait() = shoot("activated-portrait") {
        com.zhijing.terminal.ui.screens.ActivatedScreen(
            "测试项目",
            "东门入口 1 号屏",
            com.zhijing.core.gateway.GatewayState.Online("s", now),
            false,
            NetworkStatus(Transport.ETHERNET, online = true, validated = true, ipv4 = "192.168.1.20"),
            info,
            now,
        )
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun activatedLandscape() = shoot("activated-landscape") {
        com.zhijing.terminal.ui.screens.ActivatedScreen(
            "测试项目",
            "东门入口 1 号屏",
            com.zhijing.core.gateway.GatewayState.Reconnecting(2, now + 12_000L, "连接中断，正在重连"),
            false,
            NetworkStatus(Transport.ETHERNET, online = true, validated = true, ipv4 = "192.168.1.20"),
            info,
            now,
        )
    }

    // ── 按钮并排（主 / 次 / 禁用 / 危险）竖横各一张 ─────────────

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun buttonMatrixPortrait() = shoot("button-matrix-portrait") { ButtonMatrix() }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun buttonMatrixLandscape() = shoot("button-matrix-landscape") { ButtonMatrix() }

    @Composable
    private fun ButtonMatrix() {
        val c = LocalTerminalColors.current
        Column(
            Modifier.fillMaxSize().background(c.surfacePage).padding(48.dp),
            verticalArrangement = Arrangement.spacedBy(40.dp),
        ) {
            com.zhijing.terminal.ui.components.Txt("按钮", com.zhijing.terminal.ui.theme.TerminalType.title, c.textPrimary)
            Row(horizontalArrangement = Arrangement.spacedBy(24.dp), verticalAlignment = Alignment.CenterVertically) {
                MatrixSpecimen("主按钮") {
                    ZjButton(ZjButtonVariant.Primary, onClick = {}) { ZjButtonLabel("发布导览") }
                }
                MatrixSpecimen("次按钮") {
                    ZjButton(ZjButtonVariant.Secondary, onClick = {}) { ZjButtonLabel("结束导航") }
                }
                MatrixSpecimen("禁用") {
                    ZjButton(ZjButtonVariant.Primary, onClick = {}, enabled = false) { ZjButtonLabel("激活") }
                }
                MatrixSpecimen("危险按钮") {
                    ZjButton(ZjButtonVariant.Danger, onClick = {}) { ZjButtonLabel("退出锁定") }
                }
            }
        }
    }

    @Composable
    private fun MatrixSpecimen(caption: String, content: @Composable () -> Unit) {
        val c = LocalTerminalColors.current
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            content()
            com.zhijing.terminal.ui.components.Txt(caption, com.zhijing.terminal.ui.theme.TerminalType.label, c.textMuted)
        }
    }

    // ── 已激活页完成记号：改前 / 改后 ──────────────────────────

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun activatedMarkCompare() = shoot("activated-mark-compare") {
        val c = LocalTerminalColors.current
        Column(
            Modifier.fillMaxSize().background(c.surfacePage).padding(64.dp),
            verticalArrangement = Arrangement.spacedBy(48.dp),
        ) {
            com.zhijing.terminal.ui.components.Txt("已激活页 · 完成记号", com.zhijing.terminal.ui.theme.TerminalType.title, c.textPrimary)
            Row(horizontalArrangement = Arrangement.spacedBy(64.dp), verticalAlignment = Alignment.CenterVertically) {
                MatrixSpecimen("改前：黑方块，像能按的按钮") { OldSeal() }
                MatrixSpecimen("改后：平面完成记号") {
                    com.zhijing.terminal.ui.screens.CompletionMark(celebrate = false)
                }
            }
        }
    }

    /** 改前的样子（仅截图对比用）：墨色圆角方块 + 白勾 + 内细框，有按钮的厚度与色块 */
    @Composable
    private fun OldSeal() {
        val c = LocalTerminalColors.current
        androidx.compose.foundation.Canvas(Modifier.size(160.dp)) {
            val s = size.minDimension
            drawRoundRect(c.textPrimary, cornerRadius = androidx.compose.ui.geometry.CornerRadius(s * 0.16f))
            val path = androidx.compose.ui.graphics.Path().apply {
                moveTo(s * 0.28f, s * 0.52f)
                lineTo(s * 0.44f, s * 0.67f)
                lineTo(s * 0.73f, s * 0.36f)
            }
            drawPath(
                path,
                c.surfacePage,
                style = androidx.compose.ui.graphics.drawscope.Stroke(
                    width = s * 0.075f,
                    cap = androidx.compose.ui.graphics.StrokeCap.Round,
                    join = androidx.compose.ui.graphics.StrokeJoin.Round,
                ),
            )
            drawRoundRect(
                c.surfacePage.copy(alpha = 0.35f),
                topLeft = androidx.compose.ui.geometry.Offset(s * 0.08f, s * 0.08f),
                size = androidx.compose.ui.geometry.Size(s * 0.84f, s * 0.84f),
                cornerRadius = androidx.compose.ui.geometry.CornerRadius(s * 0.1f),
                style = androidx.compose.ui.graphics.drawscope.Stroke(width = s * 0.012f),
            )
        }
    }

    // ── 返工一：图标与主标的放大对比 ────────────────────────────

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun iconCompare() = shoot("r1-icon-compare") {
        val c = LocalTerminalColors.current
        Column(
            Modifier.fillMaxSize().background(c.surfacePage).padding(48.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(32.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(32.dp), verticalAlignment = Alignment.Bottom) {
                IconWithLabel(48, true, c)
                IconWithLabel(48, false, c)
                Spacer(Modifier.width(48.dp))
                IconWithLabel(192, true, c)
                IconWithLabel(192, false, c)
            }
        }
    }

    @Composable
    private fun IconWithLabel(size: Int, round: Boolean, colors: com.zhijing.core.design.TerminalColors) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            ZjAppIcon(size = size.dp, round = round)
            Spacer(Modifier.height(12.dp))
            com.zhijing.terminal.ui.components.Txt(
                "$size " + if (round) "圆" else "方",
                com.zhijing.terminal.ui.theme.TerminalType.monoCaption,
                colors.textMuted,
            )
        }
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun logoCompare() = shoot("r1-logo-compare") {
        Column(
            Modifier.fillMaxSize().background(LocalTerminalColors.current.surfacePage).padding(48.dp),
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            LogoRow(com.zhijing.core.design.TerminalTokens.Light, "浅底")
            CompositionLocalProvider(LocalTerminalColors provides com.zhijing.core.design.TerminalTokens.Dark) {
                LogoRow(com.zhijing.core.design.TerminalTokens.Dark, "深底")
            }
        }
    }

    @Composable
    private fun LogoRow(colors: com.zhijing.core.design.TerminalColors, name: String) {
        com.zhijing.terminal.ui.components.Txt(
            name,
            com.zhijing.terminal.ui.theme.TerminalType.monoCaption,
            colors.textMuted,
        )
        Row(
            Modifier.fillMaxWidth().background(colors.surfacePage).padding(24.dp),
            horizontalArrangement = Arrangement.spacedBy(48.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            com.zhijing.terminal.ui.components.ZjLogoMark(height = 24.dp)
            com.zhijing.terminal.ui.components.ZjLogoMark(height = 48.dp)
            com.zhijing.terminal.ui.components.ZjLogoMark(height = 192.dp)
        }
    }

    // ── App 图标：48 / 192 dp，圆形 / 方形遮罩 ──────────────────

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun appIcon48Round() = shoot("app-icon-48-round") { IconSheet(48, round = true) }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun appIcon48Square() = shoot("app-icon-48-square") { IconSheet(48, round = false) }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun appIcon192Round() = shoot("app-icon-192-round") { IconSheet(192, round = true) }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun appIcon192Square() = shoot("app-icon-192-square") { IconSheet(192, round = false) }

    @Composable
    private fun IconSheet(size: Int, round: Boolean) {
        val c = LocalTerminalColors.current
        Box(
            Modifier.fillMaxSize().background(c.surfacePage).padding(48.dp),
            contentAlignment = Alignment.Center,
        ) {
            ZjAppIcon(size = size.dp, round = round)
        }
    }

    private companion object {
        const val PORTRAIT = "w1080dp-h1920dp-port-mdpi"
        const val LANDSCAPE = "w1920dp-h1080dp-land-mdpi"
        const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="
    }
}
