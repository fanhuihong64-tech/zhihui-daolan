package com.zhijing.core.power

import com.zhijing.core.generated.protocol.PowerScheduleRule
import com.zhijing.core.generated.protocol.SetPowerScheduleParams
import com.zhijing.core.protocol.DeviceProtocol
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PowerPlanTest {
    private val plan = PowerPlans.from(
        SetPowerScheduleParams("Asia/Shanghai", listOf(PowerScheduleRule(days = listOf(1, 2, 3, 4, 5, 6, 7), on = "08:00", off = "22:00"))),
    )

    private fun at(iso: String) = DeviceProtocol.parseIso(iso)

    @Test
    fun `下一次事件与当前时段`() {
        // 2026-11-08 10:00 北京时间 = 02:00Z：开机时段，下一次是 22:00 关
        val now = at("2026-11-08T02:00:00Z")
        assertFalse(PowerPlans.isOffAt(plan, now))
        assertEquals(PowerEvent(at("2026-11-08T14:00:00Z"), PowerEventKind.OFF), PowerPlans.nextEvent(plan, now))
        // 23:00 北京时间：关机时段，下一次是次日 08:00 开
        val night = at("2026-11-08T15:00:00Z")
        assertTrue(PowerPlans.isOffAt(plan, night))
        assertEquals(PowerEvent(at("2026-11-09T00:00:00Z"), PowerEventKind.ON), PowerPlans.nextEvent(plan, night))
    }

    @Test
    fun `跨夜规则 只在周末`() {
        val p = PowerPlans.from(SetPowerScheduleParams("Asia/Shanghai", listOf(PowerScheduleRule(listOf(6), "18:00", "02:00"))))
        // 2026-11-07 是周六；周六 23:00 在开机时段，下一次是周日 02:00 关
        val now = at("2026-11-07T15:00:00Z")
        assertFalse(PowerPlans.isOffAt(p, now))
        assertEquals(PowerEvent(at("2026-11-07T18:00:00Z"), PowerEventKind.OFF), PowerPlans.nextEvent(p, now))
    }

    @Test
    fun `空规则与非法参数`() {
        val empty = PowerPlans.from(SetPowerScheduleParams("UTC", emptyList()))
        assertNull(PowerPlans.nextEvent(empty, 0))
        assertFalse(PowerPlans.isOffAt(empty, 0))
        val bad = runCatching { PowerPlans.from(SetPowerScheduleParams("Mars/Base", emptyList())) }
        assertTrue(bad.isFailure)
        val badTime = runCatching { PowerPlans.from(SetPowerScheduleParams("UTC", listOf(PowerScheduleRule(listOf(1), "25:00", "08:00")))) }
        assertTrue(badTime.isFailure)
    }
}
