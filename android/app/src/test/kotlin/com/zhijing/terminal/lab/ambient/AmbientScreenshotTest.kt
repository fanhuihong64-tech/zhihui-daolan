package com.zhijing.terminal.lab.ambient

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.github.takahirom.roborazzi.RoborazziComposeOptions
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.size
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.ui.theme.TerminalTheme
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * 样板截图。产物在 build/outputs/roborazzi/ambient-*.png，验收时拷贝出来拼联系图，不进仓库。
 *
 * 每张都按固定画布尺寸拍（竖 1080×1920、横 1920×1080，mdpi 下 1dp = 1px），
 * 不依赖 Robolectric 的屏幕方向设置——这条 Activity 在 kiosk 里锁方向，靠 qualifiers 转不过来。
 *
 * 覆盖：竖屏 4 季 × 4 时段（7 / 12 / 18 / 22 点）16 张，横屏 4 季 × 昼夜 8 张，
 * 低档 / 高档对比 2 张，无字版 2 张。
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AmbientScreenshotTest {
    private val portraitWidth = 1080
    private val portraitHeight = 1920

    private fun shoot(
        name: String,
        width: Int,
        height: Int,
        hour: Float,
        season: Float,
        quality: AmbientQuality = AmbientQuality.HIGH,
        showText: Boolean = true,
        reduceMotion: Boolean = true,
    ) {
        captureRoboImage(
            "build/outputs/roborazzi/ambient-$name.png",
            RoborazziOptions(),
            RoborazziComposeOptions { size(width, height) },
        ) {
            TerminalTheme(colors = TerminalTokens.Light) {
                AmbientSample(
                    timeOfDay = hour,
                    season = season,
                    quality = quality,
                    reduceMotion = reduceMotion,
                    showText = showText,
                )
            }
        }
    }

    @Test
    @Config(sdk = [35])
    fun fourSeasonsAcrossTheDayPortrait() {
        for (seasonIndex in 0..3) {
            for (hourOfDay in listOf(7, 12, 18, 22)) {
                shoot("p$seasonIndex-$hourOfDay", portraitWidth, portraitHeight, hourOfDay.toFloat(), seasonIndex / 4f)
            }
        }
    }

    @Test
    @Config(sdk = [35])
    fun fourSeasonsDayAndNightLandscape() {
        for (seasonIndex in 0..3) {
            for (hourOfDay in listOf(12, 22)) {
                shoot("l$seasonIndex-$hourOfDay", portraitHeight, portraitWidth, hourOfDay.toFloat(), seasonIndex / 4f)
            }
        }
    }

    @Test
    @Config(sdk = [35])
    fun highVersusLowQuality() {
        for (quality in listOf(AmbientQuality.HIGH, AmbientQuality.LOW)) {
            shoot("quality-${quality.name.lowercase()}", portraitWidth, portraitHeight, 18f, 0.5f, quality)
        }
    }

    @Test
    @Config(sdk = [35])
    fun textHiddenStillShowsWhatToPress() {
        for (hourOfDay in listOf(12, 22)) {
            shoot("notext-$hourOfDay", portraitWidth, portraitHeight, hourOfDay.toFloat(), 0.25f, showText = false)
        }
    }

    /** 24 小时条：同一季（秋），每 2 小时一格，共 12 格，用来看天光是不是连续变化的。 */
    @Test
    @Config(sdk = [35])
    fun dayStripEveryTwoHours() {
        for (hourOfDay in 0 until 24 step 2) {
            captureRoboImage(
                "build/outputs/roborazzi/ambient-strip-%02d.png".format(hourOfDay),
                RoborazziOptions(),
                RoborazziComposeOptions { size(480, 854) },
            ) {
                AmbientBackground(
                    timeOfDay = hourOfDay.toFloat(),
                    season = 0.5f,
                    reduceMotion = true,
                )
            }
        }
    }
}
