package com.zhijing.terminal.lab.ambient

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.math.abs

/**
 * 时间轴与预算：真实时间 → 参数（假时钟注入）、每分钟更新一次、微动周期在 40–60 秒、
 * 离屏位图每边不超过屏幕的 1/4。
 */
class AmbientClockTest {
    private val shanghai = ZoneId.of("Asia/Shanghai")

    private fun at(year: Int, month: Int, day: Int, hour: Int, minute: Int = 0): Long =
        LocalDateTime.of(year, month, day, hour, minute).atZone(shanghai).toInstant().toEpochMilli()

    private fun clockAt(millis: Long) = AmbientClock({ millis }, shanghai)

    @Test
    fun readsHourAndSeasonFromTheClock() {
        val params = clockAt(at(2026, 6, 21, 12, 30)).now
        assertEquals(12.5f, params.timeOfDay, 0.001f)
        assertTrue("夏至应该在 0.25 附近：${params.season}", abs(params.season - 0.25f) < 0.02f)
    }

    @Test
    fun springEquinoxIsTheStartOfTheYearPosition() {
        assertEquals(0f, clockAt(at(2026, 3, 20, 0)).now.season, 0.001f)
        assertTrue(clockAt(at(2026, 3, 19, 0)).now.season > 0.98f)
        val winter = clockAt(at(2026, 12, 21, 12)).now.season
        assertTrue("冬至应该在 0.75 附近：$winter", abs(winter - 0.75f) < 0.02f)
    }

    @Test
    fun minutesAreContinuousNotStepped() {
        val clock = clockAt(at(2026, 9, 1, 8, 0))
        val before = clock.now
        val after = clock.paramsAt(at(2026, 9, 1, 8, 1))
        assertEquals(1f / 60f, after.timeOfDay - before.timeOfDay, 0.0001f)
        assertEquals(before.season, after.season, 0.00001f)
    }

    @Test
    fun parametersRefreshOncePerMinute() {
        assertEquals(60_000L, AmbientClock.updateIntervalMs)
    }

    @Test
    fun clockIsInjectable() {
        var millis = at(2026, 5, 1, 6, 0)
        val clock = AmbientClock({ millis }, shanghai)
        assertEquals(6f, clock.now.timeOfDay, 0.001f)
        millis = at(2026, 5, 1, 21, 0)
        assertEquals(21f, clock.now.timeOfDay, 0.001f)
    }

    @Test
    fun seasonOfWrapsAcrossNewYear() {
        val clock = clockAt(at(2026, 1, 1, 0))
        val season = clock.seasonOf(LocalDate.of(2026, 1, 1))
        assertTrue("元旦应该在一年的后半段（冬）：$season", season > 0.75f && season < 1f)
        assertEquals(0f, clock.seasonOf(LocalDate.of(2026, 3, 20)), 0.001f)
    }

    @Test
    fun driftIsSlowAndCanBeTurnedOff() {
        assertTrue(AmbientMotion.driftPeriodMs in 40_000..60_000)
        assertTrue(AmbientMotion.driftFraction <= 0.08f)
        assertTrue(AmbientMotion.driftEnabled(AmbientQuality.HIGH, reduceMotion = false))
        assertTrue(!AmbientMotion.driftEnabled(AmbientQuality.HIGH, reduceMotion = true))
        assertTrue(!AmbientMotion.driftEnabled(AmbientQuality.MEDIUM, reduceMotion = false))
        assertTrue(!AmbientMotion.driftEnabled(AmbientQuality.LOW, reduceMotion = false))
    }

    @Test
    fun offscreenBitmapsStayUnderAQuarterOfTheScreen() {
        for ((width, height) in listOf(1080 to 1920, 1920 to 1080, 3840 to 2160)) {
            for (quality in AmbientQuality.entries) {
                val scenery = AmbientBudget.scenerySize(width, height, quality)
                val divisor = if (quality == AmbientQuality.LOW) AmbientBudget.lowDivisor else AmbientBudget.offscreenDivisor
                assertTrue(scenery.width <= width / divisor)
                assertTrue(scenery.height <= height / divisor)
                assertTrue(AmbientBudget.grainEdge(width, height) <= minOf(width, height) / 4 + 1)
                val total = AmbientBudget.totalBytes(width, height, quality)
                assertTrue("$width×$height $quality 位图 $total 字节超预算", total <= AmbientBudget.limitBytes(width, height))
            }
        }
        // 1080×1920 高档：背景 + 漂移 + 纸纹 ≈ 1.27 MB；低档只有 1/8 位图 + 纸纹
        val high = AmbientBudget.totalBytes(1080, 1920, AmbientQuality.HIGH)
        assertTrue("1080p 高档位图 $high 字节超过 2 MB", high <= 2L * 1024 * 1024)
        val low = AmbientBudget.totalBytes(1080, 1920, AmbientQuality.LOW)
        assertTrue("1080p 低档位图 $low 字节超过 1 MB", low <= 1L * 1024 * 1024)
    }

    @Test
    fun qualityFollowsTheDevice() {
        assertEquals(AmbientQuality.HIGH, AmbientQuality.forDevice(4096, lowRamDevice = false))
        assertEquals(AmbientQuality.MEDIUM, AmbientQuality.forDevice(3072, lowRamDevice = false))
        assertEquals(AmbientQuality.LOW, AmbientQuality.forDevice(1536, lowRamDevice = false))
        assertEquals(AmbientQuality.LOW, AmbientQuality.forDevice(8192, lowRamDevice = true))
    }
}
