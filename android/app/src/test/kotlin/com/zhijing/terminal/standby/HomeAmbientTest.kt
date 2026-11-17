package com.zhijing.terminal.standby

import com.zhijing.core.design.TerminalColors
import com.zhijing.core.design.TerminalTokens
import com.zhijing.terminal.lab.ambient.AmbientMoment
import com.zhijing.terminal.lab.ambient.AmbientPalette
import com.zhijing.terminal.lab.ambient.AmbientQuality
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

class HomeAmbientTest {
    private val shanghai = ZoneId.of("Asia/Shanghai")

    @Test
    fun clockSkewFallsBackToNeutralNoon() {
        val params = HomeAmbientPolicy.paramsAt(0L, clockSkew = true)
        assertEquals(HomeAmbientPolicy.NOON_HOUR, params.timeOfDay, 0.0001f)
        assertEquals(HomeAmbientPolicy.FALLBACK_SEASON, params.season, 0.0001f)
    }

    @Test
    fun normalTimeFollowsTheDeviceClock() {
        // 2026-11-08 10:30 Asia/Shanghai
        val params = HomeAmbientPolicy.paramsAt(1_762_569_000_000L, clockSkew = false, zone = shanghai)
        assertEquals(10.5f, params.timeOfDay, 0.001f)
        assertTrue(params.season in 0f..1f)
    }

    @Test
    fun lowTierUsesTheLowQualityBackground() {
        assertEquals(AmbientQuality.LOW, HomeAmbientPolicy.quality(TerminalPerfTier.LOW))
        assertEquals(AmbientQuality.HIGH, HomeAmbientPolicy.quality(TerminalPerfTier.NORMAL))
    }

    @Test
    fun uncalibratedOrPackageSkewIsTreatedAsBadTime() {
        assertFalse(HomeAmbientPolicy.clockSkew(null, packageSaysSkewed = false))
        assertFalse(HomeAmbientPolicy.clockSkew(true, packageSaysSkewed = false))
        assertTrue(HomeAmbientPolicy.clockSkew(false, packageSaysSkewed = false))
        assertTrue(HomeAmbientPolicy.clockSkew(true, packageSaysSkewed = true))
    }

    /**
     * 24 整点 × 4 季 × 浅 / 深两套主题：晨昏纸面、远山合成色、提亮纸面、日月与地平线都压到 86% 主题纸色之后，
     * 次文字仍 ≥ 4.5:1。测试打印最差值给回报用。
     */
    @Test
    fun veiledBackdropKeepsSecondaryTextReadableInBothThemes() {
        var worst = Float.MAX_VALUE
        var worstAt = ""
        for (theme in listOf(TerminalTokens.Light, TerminalTokens.Dark)) {
            for (hour in 0 until 24) {
                for (seasonIndex in 0..3) {
                    val moment = AmbientMoment.at(hour.toFloat(), seasonIndex / 4f)
                    val underlays = listOf(
                        "paper" to moment.paper,
                        "ridge" to moment.ridgeComposite(),
                        "sheet" to moment.sheet,
                        "sun" to moment.sun,
                        "horizon" to moment.horizon,
                        "moon" to moment.moonPale,
                    )
                    for ((name, underlay) in underlays) {
                        val panel = HomeAmbientPolicy.panelColor(theme, moment)
                        val background = HomeAmbientPolicy.veiled(underlay, panel)
                        val ratio = AmbientPalette.contrastRatio(theme.textSecondary, background)
                        if (ratio < worst) {
                            worst = ratio
                            worstAt = "$name ${hour}点 季$seasonIndex ${if (theme === TerminalTokens.Light) "浅" else "深"}"
                        }
                    }
                }
            }
        }
        println("T3H 首页提亮纸面对次文字最差对比度 = $worst:1（$worstAt）")
        assertTrue("最差 $worst:1（$worstAt）低于 4.5:1", worst >= 4.5f)
    }

    @Test
    fun veilIsTheSameBlendUsedByTheRenderer() {
        val theme: TerminalColors = TerminalTokens.Light
        val moment = AmbientMoment.at(22f, 0.75f)
        val panel = HomeAmbientPolicy.panelColor(theme, moment)
        val expected = AmbientPalette.blend(moment.paper, panel, HomeAmbientPolicy.VEIL_ALPHA)
        val actual = HomeAmbientPolicy.veiled(moment.paper, panel)
        assertEquals(expected, actual)
    }
}
