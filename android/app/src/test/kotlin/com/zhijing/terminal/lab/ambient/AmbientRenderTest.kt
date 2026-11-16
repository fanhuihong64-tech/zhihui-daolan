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
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * 不看图的几项校验：
 * 1. 背景是纸面物件——不能点、不进焦点顺序；
 * 2. 真实渲染出来的提亮纸面不比对比度模型更暗（文字坐在上面，模型不能比实际乐观）；
 * 3. 夜里上半屏（天与山）确实暗下来，不是「阴天下午」；
 * 4. 低档也建位图（只含纸面、日月、提亮纸面），每边 1/8。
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
    fun renderedSheetIsNoDarkerThanTheContrastModel() {
        for ((hourOfDay, seasonAt) in listOf(6f to 0.0f, 12f to 0.25f, 18f to 0.5f, 22f to 0.75f)) {
            val moment = AmbientMoment.at(hourOfDay, seasonAt)
            for (quality in listOf(AmbientQuality.HIGH, AmbientQuality.MEDIUM)) {
                val bitmap = AmbientScenery.render(1080, 1920, moment, quality, landscape = false)
                val scenery = AmbientBudget.scenerySize(1080, 1920, quality)
                assertEquals(scenery.width, bitmap.width)
                assertEquals(scenery.height, bitmap.height)

                // 跳过纸面上缘的柔化带，只量内容真正坐着的那块
                val top = ((AmbientLayout.portraitSheetTop + 0.06f) * bitmap.height).toInt()
                val rows = (bitmap.height - top).coerceAtLeast(1)
                val pixels = IntArray(bitmap.width * rows)
                bitmap.getPixels(pixels, 0, bitmap.width, 0, top, bitmap.width, rows)
                val darkest = pixels.minOf { AmbientPalette.luminance(Color(it)) }
                val model = AmbientPalette.luminance(moment.textZoneColor())
                assertTrue(
                    "$hourOfDay 点 $quality 档提亮纸面实际最暗 $darkest，比模型 $model 更暗",
                    darkest >= model - 0.06f,
                )
            }
        }
    }

    @Test
    @Config(sdk = [35])
    fun nightSkyIsClearlyDarkerThanNoon() {
        fun skyLuminance(hour: Float): Float {
            val moment = AmbientMoment.at(hour, 0.5f)
            val bitmap = AmbientScenery.render(1080, 1920, moment, AmbientQuality.HIGH, landscape = false)
            val rows = (bitmap.height * 0.30f).toInt().coerceAtLeast(1)
            val pixels = IntArray(bitmap.width * rows)
            bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, rows)
            return pixels.map { AmbientPalette.luminance(Color(it)) }.average().toFloat()
        }
        val noon = skyLuminance(12f)
        val night = skyLuminance(22f)
        assertTrue("正午上空 $noon 与夜里 $night 差不多暗", noon - night >= 0.3f)
        assertTrue("夜里上空还太亮：$night", night <= 0.15f)
    }

    @Test
    @Config(sdk = [35])
    fun lowQualityStillDrawsDayAndNight() {
        val noon = AmbientScenery.render(1080, 1920, AmbientMoment.at(12f, 0.25f), AmbientQuality.LOW, landscape = false)
        assertEquals(AmbientBudget.scenerySize(1080, 1920, AmbientQuality.LOW).width, noon.width)
        val top = (noon.height * 0.05f).toInt()
        fun sky(bright: Boolean): Float {
            val moment = AmbientMoment.at(if (bright) 12f else 22f, 0.25f)
            val bitmap = AmbientScenery.render(1080, 1920, moment, AmbientQuality.LOW, landscape = false)
            val rows = (bitmap.height * 0.30f).toInt().coerceAtLeast(1)
            val pixels = IntArray(bitmap.width * rows)
            bitmap.getPixels(pixels, 0, bitmap.width, 0, top, bitmap.width, rows)
            return pixels.map { AmbientPalette.luminance(Color(it)) }.average().toFloat()
        }
        assertTrue("低档昼夜分不出来", sky(true) - sky(false) >= 0.3f)
    }

    /** 首次绘制的成本：1080p 上一张 270×480 的离线位图，不是全屏位图。 */
    @Test
    @Config(sdk = [35])
    fun firstRenderIsCheap() {
        val moment = AmbientMoment.at(18f, 0.5f)
        val started = System.nanoTime()
        val bitmap = AmbientScenery.render(1080, 1920, moment, AmbientQuality.HIGH, landscape = false)
        val millis = (System.nanoTime() - started) / 1_000_000
        println("首次绘制：${bitmap.width}×${bitmap.height} 背景位图 ${millis}ms（Robolectric 软件渲染）")
        assertNotNull(bitmap)
        assertTrue("首次绘制 ${millis}ms 太慢", millis < 300)
    }
}
