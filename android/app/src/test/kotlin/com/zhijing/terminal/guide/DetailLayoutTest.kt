package com.zhijing.terminal.guide

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.zhijing.core.content.FilePackageSource
import com.zhijing.core.content.GuideContent
import com.zhijing.core.content.ImportResult
import com.zhijing.core.content.LoadedPackage
import com.zhijing.core.content.PackageStore
import com.zhijing.core.content.PackageTrust
import com.zhijing.core.design.TerminalTokens
import com.zhijing.core.generated.pkg.PackagePoi
import com.zhijing.terminal.guide.map.TileSource
import org.junit.Assert.assertEquals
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
 * 详情页布局的三件实测：
 * 1) 讲解条时间用等宽数字、固定宽度，横竖屏都只占一行（遗留②）；
 * 2) 没有媒体时媒体区整块不占位；只有一张图时不出页码；
 * 3) 没有讲解音频时讲解条整条不出现。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DetailLayoutTest {
    @get:Rule
    val compose = createComposeRule()

    @get:Rule
    val tmp = TemporaryFolder()

    private val now = 1_762_569_000_000L

    private fun imported(): GuideContent {
        val zip = File(tmp.root, "fixture-v11.zip")
        zip.writeBytes(javaClass.classLoader!!.getResourceAsStream("fixture-v11.zip")!!.readBytes())
        val store = PackageStore(File(tmp.root, "content"), PackageTrust.parse(DEV_KEY))
        val result = store.importPackage(FilePackageSource(zip))
        assertTrue(result.toString(), result is ImportResult.Activated || result is ImportResult.Unchanged)
        return GuideContent(store.active()!!)
    }

    private fun hall(c: GuideContent): PackagePoi = c.pois.first { it.texts.first().title == "HALL B" }

    private fun render(poi: PackagePoi, lang: String = "zh-Hans", panelWidth: Dp? = null, large: Boolean = false) {
        val content = imported()
        val session = GuideSession(content, now)
        session.lang = lang
        val tiles = TileSource(content.basemap, content.basemapFile)
        val player = StaticNarration(
            NarrationState(
                key = "${poi.id}|${content.audio(poi, lang)?.lang ?: lang}",
                playing = true,
                positionMs = 1_200,
                durationMs = 3_000,
            ),
        )
        compose.mainClock.autoAdvance = false
        compose.setContent {
            TerminalTheme(fontCoefficientOverride = if (large) 1.25f else null) {
                CompositionLocalProvider(LocalNarration provides player) {
                    Box(Modifier.fillMaxSize().background(TerminalTokens.Light.surfacePage)) {
                        Box(
                            Modifier
                                .then(if (panelWidth != null) Modifier.width(panelWidth).fillMaxHeight() else Modifier.fillMaxSize()),
                        ) {
                            DetailPanel(content, session, poi, tiles, Modifier.fillMaxSize())
                        }
                    }
                }
            }
        }
        compose.mainClock.advanceTimeBy(1_000)
        compose.waitForIdle()
    }

    private fun timeBoundsHeight(): Float {
        val node = compose.onNodeWithText("00:01 / 00:03", useUnmergedTree = true)
            .assertIsDisplayed()
            .fetchSemanticsNode()
        return node.boundsInRoot.height
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun narrationTimeIsOneLinePortrait() {
        val content = imported()
        render(hall(content))
        // 单行：36sp 行高在基准字号下约 36；54dp 足够区分一行 / 两行
        assertTrue("time height ${timeBoundsHeight()}", timeBoundsHeight() < 64f)
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun narrationTimeIsOneLineLandscape() {
        val content = imported()
        render(hall(content))
        assertTrue("time height ${timeBoundsHeight()}", timeBoundsHeight() < 64f)
    }

    @Test
    @Config(sdk = [35], qualifiers = LANDSCAPE)
    fun narrationSeekKeepsAtLeast160dpAtLargeText() {
        val content = imported()
        render(hall(content), panelWidth = 600.dp, large = true)
        val seek = compose.onNodeWithTag("narrationSeek", useUnmergedTree = true)
            .assertIsDisplayed()
            .fetchSemanticsNode()
        val min = with(compose.density) { 160.dp.roundToPx() }
        assertTrue("seek width ${seek.size.width}px < $min px", seek.size.width >= min)
        assertTrue("time height ${timeBoundsHeight()}", timeBoundsHeight() < 80f)
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun singleImageHasNoPageNumberOrArrows() {
        val content = imported()
        val poi = hall(content)
        render(poi)
        assertTrue(compose.onAllNodesWithText("1 / 1", useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        assertTrue(
            compose.onAllNodesWithContentDescription("上一项", useUnmergedTree = true).fetchSemanticsNodes().isEmpty(),
        )
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun multipleImagesShowPageNumber() {
        val content = imported()
        val poi = hall(content)
        val image = poi.images.orEmpty().first()
        render(poi.copy(images = listOf(image, image.copy(id = "second")), videos = emptyList()))
        compose.onNodeWithText("1 / 2", useUnmergedTree = true).assertIsDisplayed()
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun noMediaLeavesNoFrameAndNoPageNumber() {
        val content = imported()
        val poi = hall(content)
        render(poi.copy(images = emptyList(), videos = emptyList(), playback = null))
        assertTrue(compose.onAllNodesWithText("1 / 1", useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        assertTrue(compose.onAllNodesWithText("1 / 2", useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
        assertTrue(
            compose.onAllNodesWithContentDescription("上一项", useUnmergedTree = true).fetchSemanticsNodes().isEmpty(),
        )
    }

    @Test
    @Config(sdk = [35], qualifiers = PORTRAIT)
    fun noAudioHidesNarrationBar() {
        val content = imported()
        val poi = hall(content)
        val s = GuideStrings.of("zh-Hans")
        render(poi.copy(audio = emptyList()))
        assertTrue(compose.onAllNodesWithText(s.narration, useUnmergedTree = true).fetchSemanticsNodes().isEmpty())
    }

    /** 首页分类列数随栏宽：竖屏 1080 三列，横屏右栏 600 两列，大按钮模板固定两列（长英文名放得下） */
    @Test
    @Config(sdk = [35])
    fun categoryColumnsFollowWidth() {
        assertEquals(3, categoryColumns(1080.dp, large = false))
        assertEquals(2, categoryColumns(600.dp, large = false))
        assertEquals(2, categoryColumns(840.dp, large = false))
        assertEquals(2, categoryColumns(1080.dp, large = true))
    }

    private companion object {
        const val PORTRAIT = "w1080dp-h1920dp-port-mdpi"
        const val LANDSCAPE = "w1920dp-h1080dp-land-mdpi"
        const val DEV_KEY = "Nv263ZmDyXq+3XfBgUkbYoSnKZaj3T8JGvNJZxUPJ+A="
    }
}
