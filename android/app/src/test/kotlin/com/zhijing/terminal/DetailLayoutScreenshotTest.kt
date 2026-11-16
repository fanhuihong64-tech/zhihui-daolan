package com.zhijing.terminal

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.captureRoboImage
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.generated.pkg.PackageLayoutTemplate
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.terminal.guide.DetailPanel
import com.zhijing.terminal.guide.GuideScreen
import com.zhijing.terminal.guide.GuideSession
import com.zhijing.terminal.guide.HomePanel
import com.zhijing.terminal.guide.LocalNarration
import com.zhijing.terminal.guide.MapCamera
import com.zhijing.terminal.guide.NarrationState
import com.zhijing.terminal.guide.StaticNarration
import com.zhijing.terminal.guide.map.TileSource
import com.zhijing.terminal.ui.theme.LocalTerminalColors
import com.zhijing.terminal.ui.theme.LocalTerminalMetrics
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
 * t2u 截图（产物 build/outputs/roborazzi/t2u-*，存到 scratch，不提交）：
 * 详情页多图 / 无媒体 / 日文回退 × 竖横与大字、首页三模板 × 竖横与小档、选中贴边点位与导航全程。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DetailLayoutScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val tmp = TemporaryFolder()

    private val now = 1_762_569_000_000L

    private fun imported(zipName: String = "fixture-v11.zip"): GuideContent {
        val zip = File(tmp.root, zipName)
        zip.writeBytes(javaClass.classLoader!!.getResourceAsStream(zipName)!!.readBytes())
        val store = PackageStore(File(tmp.root, "content"), PackageTrust.parse(DEV_KEY))
        val result = store.importPackage(FilePackageSource(zip))
        assertTrue(result.toString(), result is ImportResult.Activated || result is ImportResult.Unchanged)
        return GuideContent(store.active()!!)
    }

    private fun hall(c: GuideContent): PackagePoi = c.pois.first { it.texts.first().title == "HALL B" }

    /** 所有文字节点的屏幕框（无字版截图用来把文字遮成纸面，形状和位置保留） */
    private fun textBounds(): List<Rect> {
        val out = mutableListOf<Rect>()
        fun walk(node: SemanticsNode) {
            if (node.config.contains(SemanticsProperties.Text)) out += node.boundsInRoot
            node.children.forEach(::walk)
        }
        walk(compose.onRoot().fetchSemanticsNode())
        return out
    }

    private fun capture(name: String) {
        // 状态在测试线程写完先让快照通知落地，再推帧
        compose.waitForIdle()
        // 相机 / 面板过渡都用 withFrameNanos：必须按 16ms 一帧推进，单次 advanceTimeBy 只给一帧，
        // 动画会停在开头（选中点位看着不居中）。推 60 帧 ≈ 1 秒，足够走完 600ms 回中与 280ms 入场。
        repeat(60) { compose.mainClock.advanceTimeBy(16) }
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/t2u-$name.png")
    }

    private fun variantPoi(content: GuideContent, base: PackagePoi, variant: Int): PackagePoi = when (variant) {
        // 多图 + 讲解 + 长正文
        0 -> base.copy(images = listOf(base.images!!.first(), base.images.first().copy(id = "second")))
        // 无媒体、无讲解：换一个本来就没有图片 / 音频的点位（PoiMediaCarousel 按点位 id 缓存，
        // 同一 id 原地清空列表不会刷新，用 GATE A 才是真实的无媒体页面）
        1 -> content.pois.first { it.texts.first().title == "GATE A" }
        // 当前语种没有讲解：回退到英文播放（语种小标签写实际播放语种）
        else -> base
    }

    private fun detailStates(namePrefix: String, portrait: Boolean) {
        // v12 有路网：主按钮「去这里」是可用的渐变胶囊（v11 没有路网，只能看到禁用形态）
        val content = imported("fixture-v12.zip")
        val base = hall(content)
        val session = GuideSession(content, now)
        session.lang = "zh-Hans"
        val tiles = TileSource(content.basemap, content.basemapFile)
        val player = StaticNarration(
            NarrationState(
                key = "${base.id}|zh-Hans",
                playing = true,
                positionMs = 1_200,
                durationMs = 3_000,
                speed = 1.25f,
            ),
        )
        var variant by mutableIntStateOf(0)
        var large by mutableStateOf(false)
        var masks by mutableStateOf<List<Rect>>(emptyList())
        compose.mainClock.autoAdvance = false
        compose.setContent {
            val c = LocalTerminalColors.current
            TerminalTheme(fontCoefficientOverride = if (large) 1.25f else null) {
                CompositionLocalProvider(LocalNarration provides player) {
                    Box(Modifier.fillMaxSize().background(c.surfacePage)) {
                        if (portrait) {
                            Column(Modifier.fillMaxSize()) {
                                Box(Modifier.weight(0.34f).fillMaxWidth().background(TerminalTokens.Light.surfaceRaised))
                                Box(Modifier.weight(0.66f).fillMaxWidth()) {
                                    DetailPanel(content, session, variantPoi(content, base, variant), tiles, Modifier.fillMaxSize())
                                }
                            }
                        } else {
                            Row(Modifier.fillMaxSize()) {
                                Box(Modifier.weight(1f).fillMaxHeight().background(TerminalTokens.Light.surfaceRaised))
                                Box(Modifier.width(600.dp).fillMaxHeight().background(c.surfacePanel)) {
                                    DetailPanel(content, session, variantPoi(content, base, variant), tiles, Modifier.fillMaxSize())
                                }
                            }
                        }
                        Canvas(Modifier.matchParentSize()) {
                            masks.forEach { r ->
                                drawRect(TerminalTokens.Light.surfacePage, topLeft = r.topLeft, size = r.size)
                            }
                        }
                    }
                }
            }
        }
        capture("$namePrefix-multi")
        masks = textBounds()
        capture("$namePrefix-multi-notext")
        masks = emptyList()
        variant = 1
        capture("$namePrefix-nomedia")
        variant = 2
        session.lang = "ja"
        capture("$namePrefix-ja-fallback")
        session.lang = "zh-Hans"
        large = true
        variant = 0
        capture("$namePrefix-large-text")
    }

    private fun homeStates(namePrefix: String, portrait: Boolean) {
        val content = imported()
        val session = GuideSession(content, now)
        var template by mutableStateOf(PackageLayoutTemplate.MAP)
        compose.mainClock.autoAdvance = false
        compose.setContent {
            val c = LocalTerminalColors.current
            TerminalTheme {
                Box(Modifier.fillMaxSize().background(c.surfacePage)) {
                    if (portrait) {
                        Column(Modifier.fillMaxSize()) {
                            Box(Modifier.weight(0.55f).fillMaxWidth().background(TerminalTokens.Light.surfaceRaised))
                            HomePanel(content, session, template, true, now, Modifier.weight(0.45f).fillMaxWidth())
                        }
                    } else {
                        Row(Modifier.fillMaxSize()) {
                            Box(Modifier.weight(1f).fillMaxHeight().background(TerminalTokens.Light.surfaceRaised))
                            Box(Modifier.width(600.dp).fillMaxHeight().background(c.surfacePanel)) {
                                HomePanel(content, session, template, false, now, Modifier.fillMaxSize())
                            }
                        }
                    }
                }
            }
        }
        capture("$namePrefix-map")
        template = PackageLayoutTemplate.LIST
        capture("$namePrefix-list")
        template = PackageLayoutTemplate.LARGE
        capture("$namePrefix-large")
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun portraitDetail() = detailStates("detail-portrait", true)

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun landscapeDetail() = detailStates("detail-landscape", false)

    @Test
    @Config(sdk = [35], qualifiers = SMALL_PORTRAIT)
    fun smallPortraitDetail() = detailStates("detail-small-portrait", true)

    @Test
    @Config(sdk = [35], qualifiers = SMALL_LANDSCAPE)
    fun smallLandscapeDetail() = detailStates("detail-small-landscape", false)

    @Test
    @Config(sdk = [35], qualifiers = LARGE_PORTRAIT)
    fun largePortraitDetail() = detailStates("detail-large-portrait", true)

    @Test
    @Config(sdk = [35], qualifiers = LARGE_LANDSCAPE)
    fun largeLandscapeDetail() = detailStates("detail-large-landscape", false)

    @Test
    @Config(sdk = [35], qualifiers = LARGE_PORTRAIT)
    fun largePortraitHome() = homeStates("home-large-portrait", true)

    @Test
    @Config(sdk = [35], qualifiers = LARGE_LANDSCAPE)
    fun largeLandscapeHome() = homeStates("home-large-landscape", false)

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun portraitHome() = homeStates("home-portrait", true)

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun landscapeHome() = homeStates("home-landscape", false)

    @Test
    @Config(sdk = [35], qualifiers = SMALL_PORTRAIT)
    fun smallPortraitHome() = homeStates("home-small-portrait", true)

    @Test
    @Config(sdk = [35], qualifiers = SMALL_LANDSCAPE)
    fun smallLandscapeHome() = homeStates("home-small-landscape", false)

    /** 选中靠右的点位（VIEW C）：应落在可见区正中；竖横两屏各一张 */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun portraitSelectedCentered() = selectedCentered("center-portrait", true)

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun landscapeSelectedCentered() = selectedCentered("center-landscape", false)

    private fun selectedCentered(name: String, portrait: Boolean) {
        // 截图用减弱动效：相机直接落到目标（生产里这条路径也是「设置里关动效」的真实行为），
        // 截到的是最终取景而不是动画中间帧
        android.provider.Settings.Global.putFloat(
            androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>().contentResolver,
            android.provider.Settings.Global.ANIMATOR_DURATION_SCALE,
            0f,
        )
        val content = imported("fixture-v12.zip")
        val session = GuideSession(content, now)
        val poi = content.pois.first { it.texts.first().title == "VIEW C" }
        session.select(poi.id)
        val camera = MapCamera(content.basemap.width.toDouble(), content.basemap.height.toDouble())
        compose.mainClock.autoAdvance = false
        compose.setContent {
            // key 读会话状态：测试里直接在非组合线程改状态，确保每次模式 / 选中变化都重新组合
            androidx.compose.runtime.key(session.mode, session.selectedId, session.navStops) {
                TerminalTheme { GuideScreen(content, session, camera, now) }
            }
        }
        if (portrait) compose.waitForIdle()
        capture(name)
    }

    /** 导航全程：在 setContent 之前就进入 NAV，避免测试线程中途改会话状态的组合时序问题 */
    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun portraitNav() = navShot("center-portrait-nav")

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun landscapeNav() = navShot("center-landscape-nav")

    private fun navShot(name: String) {
        android.provider.Settings.Global.putFloat(
            androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>().contentResolver,
            android.provider.Settings.Global.ANIMATOR_DURATION_SCALE,
            0f,
        )
        val content = imported("fixture-v12.zip")
        val session = GuideSession(content, now)
        val poi = content.pois.first { it.texts.first().title == "VIEW C" }
        session.startNav(listOf(poi.id), tour = false)
        val camera = MapCamera(content.basemap.width.toDouble(), content.basemap.height.toDouble())
        compose.mainClock.autoAdvance = false
        compose.setContent { TerminalTheme { GuideScreen(content, session, camera, now) } }
        capture(name)
    }

    private companion object {
        const val PORTRAIT = "w540dp-h960dp-port-xhdpi"
        const val LANDSCAPE = "w960dp-h540dp-land-xhdpi"
        const val SMALL_PORTRAIT = "w800dp-h1280dp-port-mdpi"
        const val SMALL_LANDSCAPE = "w1280dp-h800dp-land-mdpi"
        // 4K 档：与 A/B 同为 540/960 dp 短边，像素翻倍（MultiScreenShotTest 的 C/D）
        const val LARGE_PORTRAIT = "w540dp-h960dp-port-xxxhdpi"
        const val LARGE_LANDSCAPE = "w960dp-h540dp-land-xxxhdpi"
        const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="
    }
}
