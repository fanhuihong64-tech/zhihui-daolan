package com.zhijing.terminal.lab.ambient

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.isFocusable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * 不看图的两项校验：
 * 1. 背景是纸面物件——不能点、不进焦点顺序；
 * 2. 真实渲染出来的纸面不比对比度模型假设的更暗（模型已按 1.15 倍墨晕留余量，这里再给 0.06 明度容差）。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AmbientRenderTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    @Config(sdk = [35])
    fun backgroundIsNeitherClickableNorFocusable() {
        compose.mainClock.autoAdvance = false
        compose.setContent {
            TerminalTheme(colors = TerminalTokens.Light) {
                AmbientBackground(timeOfDay = 9f, season = 0.25f)
            }
        }
        compose.mainClock.advanceTimeBy(1_000)
        assertEquals(0, compose.onAllNodes(hasClickAction()).fetchSemanticsNodes().size)
        assertEquals(0, compose.onAllNodes(isFocusable()).fetchSemanticsNodes().size)
    }

    @Test
    @Config(sdk = [35])
    fun renderedPaperIsNoDarkerThanTheContrastModel() {
        for ((hourOfDay, seasonAt) in listOf(6f to 0.0f, 12f to 0.25f, 18f to 0.5f, 22f to 0.75f)) {
            val moment = AmbientMoment.at(hourOfDay, seasonAt)
            for (quality in listOf(AmbientQuality.HIGH, AmbientQuality.MEDIUM)) {
                val bitmap = AmbientScenery.render(1080, 1920, moment, quality)
                assertNotNull("$quality 档没有渲染出背景位图", bitmap)
                val scenery = AmbientBudget.scenerySize(1080, 1920)
                assertEquals(scenery.width, bitmap!!.width)
                assertEquals(scenery.height, bitmap.height)

                val rows = (bitmap.height * AmbientBudget.textSafeFraction).toInt().coerceAtLeast(1)
                val pixels = IntArray(bitmap.width * rows)
                bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, rows)
                val darkest = pixels.minOf { AmbientPalette.luminance(Color(it)) }
                val model = AmbientPalette.luminance(moment.textZoneWorst())
                assertTrue(
                    "$hourOfDay 点 $quality 档实际最暗 $darkest，比模型 $model 更暗",
                    darkest >= model - 0.06f,
                )
            }
        }
        assertNull("低档不该建背景位图", AmbientScenery.render(1080, 1920, AmbientMoment.at(12f, 0.25f), AmbientQuality.LOW))
    }

    /** 首次绘制的成本：一张 270×480 的离线位图（1080p 屏），不是全屏位图。 */
    @Test
    @Config(sdk = [35])
    fun firstRenderIsCheap() {
        val moment = AmbientMoment.at(18f, 0.5f)
        val started = System.nanoTime()
        val bitmap = AmbientScenery.render(1080, 1920, moment, AmbientQuality.HIGH)
        val millis = (System.nanoTime() - started) / 1_000_000
        println("首次绘制：${bitmap?.width}×${bitmap?.height} 背景位图 ${millis}ms（Robolectric 软件渲染）")
        assertNotNull(bitmap)
        assertTrue("首次绘制 ${millis}ms 太慢", millis < 300)
    }
}
