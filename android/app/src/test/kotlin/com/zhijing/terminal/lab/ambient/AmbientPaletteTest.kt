package com.zhijing.terminal.lab.ambient

import com.zhijing.core.design.TerminalTokens
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/**
 * 背景的颜色合同（返工一）：
 * 1. 文字区坐在「提亮纸面」上，24 整点 × 4 季对主 / 次文字都 ≥ 4.5:1；
 * 2. 四季远山同一时刻两两 ΔE ≥ 6（JND 约 2.3，6 约 2.6 倍，3–5 米外看得出换季）；实测最小 8.4；
 * 3. 相邻一小时 / 相邻一周的色差有上限且 > 0（不许跳变，也不许停住）；
 * 4. 夜里明显是夜（纸面明度掉到 0.12 以下，与正午差 ≥ 0.5），日月只在各自窗口出现；
 * 5. 只用暖中性：所有颜色蓝通道 ≤ 红通道，朱砂只作极淡一抹。
 */
class AmbientPaletteTest {
    private val light = TerminalTokens.Light

    @Test
    fun textOnTheLitSheetStaysReadableAtEveryHourAndSeason() {
        var worst = Float.MAX_VALUE
        var where = ""
        for (hour in 0..23) {
            for (seasonIndex in 0..3) {
                val background = AmbientMoment.at(hour.toFloat(), seasonIndex / 4f).textZoneColor()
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
        println("提亮纸面对次文字的最差对比度：$worst（$where）")
    }

    /** 比任务书更密的扫一遍（每 15 分钟 × 8 个季节位置）。 */
    @Test
    fun textStaysReadableBetweenTheHours() {
        var worst = Float.MAX_VALUE
        var where = ""
        for (quarter in 0 until 24 * 4) {
            for (seasonStep in 0 until 8) {
                val background = AmbientMoment.at(quarter / 4f, seasonStep / 8f).textZoneColor()
                val secondary = AmbientPalette.contrastRatio(background, light.textSecondary)
                if (secondary < worst) {
                    worst = secondary
                    where = "${quarter / 4f} 点、${seasonStep / 8f} 年位"
                }
            }
        }
        assertTrue("点与点之间提亮纸面对次文字只有 $worst（$where）", worst >= 4.5f)
    }

    @Test
    fun mutedTextOnACardStaysReadable() {
        val card = light.surfacePanel
        assertTrue(AmbientPalette.contrastRatio(card, light.textMuted) >= 4.5f)
        assertTrue(AmbientPalette.contrastRatio(card, light.textSecondary) >= 4.5f)
    }

    @Test
    fun fourSeasonsAreTellingApartByTheRidge() {
        var worst = Float.MAX_VALUE
        var where = ""
        for (hour in listOf(9f, 12f, 18f, 22f)) {
            val scenes = (0..3).map { index ->
                AmbientMoment.at(hour, index / 4f).ridgeComposite()
            }
            for (i in 0..3) {
                for (j in i + 1..3) {
                    val delta = AmbientPalette.deltaE(scenes[i], scenes[j])
                    assertTrue(
                        "$hour 点：第 $i 季与第 $j 季的远山只差 ΔE $delta（${scenes[i]} / ${scenes[j]}）",
                        delta >= 6f,
                    )
                    if (delta < worst) {
                        worst = delta
                        where = "$hour 点、$i 与 $j 季"
                    }
                }
            }
        }
        println("四季远山最差色差：ΔE $worst（$where）")
    }

    @Test
    fun seasonalRidgeStaysLowChroma() {
        for (hour in listOf(12f, 22f)) {
            for (index in 0..3) {
                val composite = AmbientMoment.at(hour, index / 4f).ridgeComposite()
                assertTrue("$hour 点、第 $index 季的远山彩度 ${AmbientPalette.chroma(composite)} 偏高", AmbientPalette.chroma(composite) <= 32f)
            }
        }
    }

    @Test
    fun sceneChangesEveryHourButNeverJumps() {
        var maxDelta = 0f
        var minDelta = Float.MAX_VALUE
        var hour = 0f
        while (hour < 24f) {
            val a = AmbientMoment.at(hour, 0.25f).paper
            val b = AmbientMoment.at(hour + 1f, 0.25f).paper
            val delta = AmbientPalette.deltaE(a, b)
            // 上限按实测（晨昏最快的一段约 23）留余量；硬切会是 40 以上
            assertTrue("${hour} 点到 ${hour + 1f} 点之间纸面跳了 ΔE $delta", delta <= 26f)
            maxDelta = maxOf(maxDelta, delta)
            minDelta = minOf(minDelta, delta)
            hour += 1f
        }
        assertTrue("相邻一小时里纸面完全不动（ΔE $minDelta）", minDelta > 0f)
        println("相邻一小时纸面最大色差：ΔE $maxDelta")
    }

    @Test
    fun perMinuteUpdatesNeverJump() {
        var maxDelta = 0f
        var minute = 0
        while (minute < 24 * 60) {
            val hour = minute / 60f
            val delta = AmbientPalette.deltaE(
                AmbientMoment.at(hour, 0.5f).paper,
                AmbientMoment.at(hour + 1f / 60f, 0.5f).paper,
            )
            assertTrue("${hour} 点这一分钟纸面跳了 ΔE $delta", delta <= 1.5f)
            maxDelta = maxOf(maxDelta, delta)
            minute += 1
        }
        println("每分钟最大色差：ΔE $maxDelta")
    }

    @Test
    fun seasonMovesEveryWeekWithoutJumping() {
        var maxDelta = 0f
        var minDelta = Float.MAX_VALUE
        var day = 0
        while (day < 365) {
            val a = AmbientMoment.at(12f, day / 365f).ridgeComposite()
            val b = AmbientMoment.at(12f, (day + 7) / 365f).ridgeComposite()
            val delta = AmbientPalette.deltaE(a, b)
            assertTrue("第 $day 天到第 ${day + 7} 天的远山跳了 ΔE $delta", delta <= 3f)
            maxDelta = maxOf(maxDelta, delta)
            minDelta = minOf(minDelta, delta)
            day += 7
        }
        assertTrue("相邻一周里远山完全不动（ΔE $minDelta）", minDelta > 0f)
        println("相邻一周远山最大色差：ΔE $maxDelta")
    }

    @Test
    fun nightIsClearlyNight() {
        val noon = AmbientPalette.luminance(AmbientMoment.at(12f, 0.25f).paper)
        val night = AmbientPalette.luminance(AmbientMoment.at(22f, 0.25f).paper)
        assertTrue("夜里纸面还是太亮：$night", night <= 0.12f)
        assertTrue("正午 $noon 与夜里 $night 差得太少", noon - night >= 0.5f)
        // 低档只用纸面明度 + 日月，也要分得出昼夜
        val lowNoon = AmbientPalette.luminance(AmbientMoment.at(12f, 0.5f).paper)
        val lowNight = AmbientPalette.luminance(AmbientMoment.at(22f, 0.5f).paper)
        assertTrue("低档昼夜分不出来", lowNoon - lowNight >= 0.5f)
    }

    @Test
    fun sunAndMoonOnlyShowInTheirWindows() {
        for (step in 0 until 24 * 6) {
            val hour = step / 6f
            val moment = AmbientMoment.at(hour, 0.25f)
            val inSunWindow = hour in 5.5f..18.5f
            assertTrue("$hour 点不该有太阳却在：${moment.sunAlpha}", inSunWindow || moment.sunAlpha == 0f)
            assertTrue("$hour 点太阳太亮：${moment.sunAlpha}", moment.sunAlpha <= 0.86f)
            assertTrue("$hour 点月亮的墨线太浓：${moment.moonInkAlpha}", moment.moonInkAlpha <= 0.2f)
        }
        val noon = AmbientMoment.at(12f, 0.25f)
        assertTrue("正午的太阳应近纸白", AmbientPalette.luminance(noon.sun) >= 0.75f)
        val dawn = AmbientMoment.at(6.2f, 0.25f)
        assertTrue("清晨的太阳该偏暖（朱砂一抹）", AmbientPalette.chroma(dawn.sun) >= 8f && dawn.sun.red > dawn.sun.blue)
    }

    @Test
    fun sunWalksTheSkyArc() {
        val morning = AmbientMoment.at(6.2f, 0.25f).sunProgress
        val noon = AmbientMoment.at(12f, 0.25f).sunProgress
        val evening = AmbientMoment.at(17.8f, 0.25f).sunProgress
        assertTrue("清晨应在弧线左端：$morning", morning < 0.1f)
        assertTrue("正午应在弧线最高处：$noon", abs(noon - 0.5f) < 0.02f)
        assertTrue("傍晚应在弧线右端：$evening", evening > 0.9f)
    }

    @Test
    fun accentsCrossFadeBetweenSeasons() {
        val spring = AmbientMoment.at(12f, 0f)
        assertEquals(1f, spring.accentWeight(AmbientAccent.WILLOW), 0.001f)
        assertEquals(0f, spring.accentWeight(AmbientAccent.LOTUS), 0.001f)
        val midsummerish = AmbientMoment.at(12f, 0.25f)
        assertEquals(1f, midsummerish.accentWeight(AmbientAccent.LOTUS), 0.001f)
        val between = AmbientMoment.at(12f, 0.125f)
        assertEquals(0.5f, between.accentWeight(AmbientAccent.WILLOW), 0.05f)
        assertEquals(0.5f, between.accentWeight(AmbientAccent.LOTUS), 0.05f)
        for (step in 0 until 100) {
            val moment = AmbientMoment.at(12f, step / 100f)
            val sum = AmbientAccent.entries.sumOf { moment.accentWeight(it).toDouble() }
            assertEquals("点缀权重和应为 1", 1.0, sum, 0.001)
        }
    }

    @Test
    fun paletteStaysWarmWithoutPurpleOrBlue() {
        for (hourStep in 0 until 24 * 6) {
            for (seasonStep in 0..3) {
                val moment = AmbientMoment.at(hourStep / 6f, seasonStep / 4f)
                val named = listOf(
                    "纸面" to moment.paper,
                    "墨" to moment.wash,
                    "远山" to moment.ridge,
                    "纸面（提亮）" to moment.sheet,
                    "地平线" to moment.horizon,
                    "太阳" to moment.sun,
                    "淡月" to moment.moonPale,
                    "墨月" to moment.moonInk,
                    "柳" to AmbientPalette.accentColor.getValue(AmbientAccent.WILLOW),
                    "荷" to AmbientPalette.accentColor.getValue(AmbientAccent.LOTUS),
                    "叶" to AmbientPalette.accentColor.getValue(AmbientAccent.LEAF),
                    "雪" to AmbientPalette.accentColor.getValue(AmbientAccent.SNOW),
                )
                named.forEach { (name, color) ->
                    assertTrue(
                        "${hourStep / 6f} 点、${seasonStep}/4 年的${name}不是暖中性：$color",
                        color.blue <= color.red,
                    )
                }
            }
        }
    }

    @Test
    fun cinnabarOnlyAsAFaintHorizonTint() {
        for (hourStep in 0 until 24 * 6) {
            val moment = AmbientMoment.at(hourStep / 6f, 0.5f)
            assertEquals(AmbientPalette.horizonColor, moment.horizon)
            assertTrue("朱砂一抹太重：${moment.horizonAlpha}", moment.horizonAlpha in 0f..0.05f)
        }
    }

    @Test
    fun sceneryBandAndTextSheetDoNotOverlap() {
        assertTrue(AmbientLayout.portraitSheetTop in 0.55f..0.7f)
        assertTrue(AmbientLayout.landscapeSheetTop in 0.5f..0.7f)
        assertTrue(AmbientBudget.lowDivisor > AmbientBudget.offscreenDivisor)
    }
}
