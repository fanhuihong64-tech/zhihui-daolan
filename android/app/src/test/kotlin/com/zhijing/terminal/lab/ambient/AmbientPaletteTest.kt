package com.zhijing.terminal.lab.ambient

import com.zhijing.core.design.TerminalTokens
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/**
 * 背景的颜色合同：
 * 1. 24 个整点 × 4 个季节，背景最坏合成色对主 / 次文字的对比度都 ≥ 4.5:1（WCAG AA）；
 * 2. 时间与季节是连续插值，不是四张图硬切（相邻采样之间变化极小，首尾闭合）；
 * 3. 只出现暖中性：所有颜色的蓝通道都不高于红通道，不出现紫蓝；朱砂只在地平线一抹、不透明度 ≤ 6%。
 */
class AmbientPaletteTest {
    private val light = TerminalTokens.Light

    @Test
    fun textStaysReadableAtEveryHourAndSeason() {
        var worst = Float.MAX_VALUE
        var where = ""
        for (hour in 0..23) {
            for (seasonIndex in 0..3) {
                val background = AmbientMoment.at(hour.toFloat(), seasonIndex / 4f).textZoneWorst()
                val primary = AmbientPalette.contrastRatio(background, light.textPrimary)
                val secondary = AmbientPalette.contrastRatio(background, light.textSecondary)
                assertTrue("$hour 点、第 $seasonIndex 季：主文字对比度只有 $primary", primary >= 4.5f)
                assertTrue("$hour 点、第 $seasonIndex 季：次文字对比度只有 $secondary", secondary >= 4.5f)
                if (secondary < worst) {
                    worst = secondary
                    where = "$hour 点、第 $seasonIndex 季"
                }
            }
        }
        println("背景对次文字的最差对比度：$worst（$where）")
    }

    /** 比任务书更密的扫一遍（每 10 分钟 × 8 个季节位置），防止关键帧之间漏掉低谷。 */
    @Test
    fun textStaysReadableBetweenTheHours() {
        var worst = Float.MAX_VALUE
        var where = ""
        for (minuteStep in 0 until 24 * 6) {
            for (seasonStep in 0 until 8) {
                val background = AmbientMoment.at(minuteStep / 6f, seasonStep / 8f).textZoneWorst()
                val secondary = AmbientPalette.contrastRatio(background, light.textSecondary)
                if (secondary < worst) {
                    worst = secondary
                    where = "${minuteStep / 6f} 点、${seasonStep / 8f} 年位"
                }
            }
        }
        assertTrue("点与点之间背景对次文字只有 $worst（$where）", worst >= 4.5f)
    }

    /** 卡片自带纸面：卡上的弱文字（开放时间这类）也够读。 */
    @Test
    fun mutedTextOnACardStaysReadable() {
        val card = light.surfacePanel
        assertTrue(AmbientPalette.contrastRatio(card, light.textMuted) >= 4.5f)
        assertTrue(AmbientPalette.contrastRatio(card, light.textSecondary) >= 4.5f)
    }

    @Test
    fun backgroundChangesContinuouslyAndWrapsAtMidnight() {
        val step = 0.05f
        var previous = AmbientPalette.luminance(AmbientMoment.at(0f, 0.25f).textZoneWorst())
        var maxJump = 0f
        var hour = step
        while (hour <= 24f) {
            val current = AmbientPalette.luminance(AmbientMoment.at(hour, 0.25f).textZoneWorst())
            maxJump = maxOf(maxJump, abs(current - previous))
            previous = current
            hour += step
        }
        assertTrue("相邻采样之间明度跳了 $maxJump，看着会闪", maxJump <= 0.02f)
        assertEquals(
            AmbientMoment.at(0f, 0.25f).paper,
            AmbientMoment.at(24f, 0.25f).paper,
        )
    }

    @Test
    fun dayAndNightAreVisiblyDifferent() {
        val noon = AmbientPalette.luminance(AmbientMoment.at(12f, 0.25f).textZoneWorst())
        val night = AmbientPalette.luminance(AmbientMoment.at(22f, 0.25f).textZoneWorst())
        assertTrue("正午 $noon 与夜里 $night 差得太少，看不出时段", abs(noon - night) >= 0.12f)
    }

    @Test
    fun seasonsWalkFromSpringToWinterAndWrap() {
        val tints = listOf(0f, 0.25f, 0.5f, 0.75f).map { AmbientPalette.seasonalTint(it) }
        assertEquals(4, tints.toSet().size)
        assertEquals(AmbientPalette.seasonalTint(0f), AmbientPalette.seasonalTint(1f))
    }

    @Test
    fun paletteStaysWarmWithoutPurpleOrBlue() {
        for (hourStep in 0 until 24 * 6) {
            for (seasonStep in 0 until 4) {
                val moment = AmbientMoment.at(hourStep / 6f, seasonStep / 4f)
                listOf(
                    "纸面" to moment.paper,
                    "墨" to moment.wash,
                    "季节" to moment.seasonal,
                    "光" to moment.glow,
                    "远山" to moment.ridge,
                ).forEach { (name, color) ->
                    assertTrue(
                        "${hourStep / 6f} 点、${seasonStep}/4 年的${name}不是暖中性：$color",
                        color.blue <= color.red,
                    )
                }
            }
        }
    }

    @Test
    fun cinnabarOnlyAsAVeryLightHorizonTint() {
        for (hourStep in 0 until 24 * 6) {
            val moment = AmbientMoment.at(hourStep / 6f, 0.5f)
            assertEquals(AmbientPalette.horizonColor, moment.horizon)
            assertTrue("朱砂一抹太重：${moment.horizonAlpha}", moment.horizonAlpha in 0f..0.06f)
        }
    }

    @Test
    fun sceneryBandStaysBelowTextSafeZone() {
        assertTrue(AmbientBudget.textSafeFraction >= 0.7f)
        assertTrue(AmbientBudget.ridgeTopFraction > AmbientBudget.textSafeFraction)
    }
}
