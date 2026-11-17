package com.zhijing.terminal.standby

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class StandbyMotionTest {
    @Test
    fun burnInPeriodIsInsideTheTenToTwentyMinuteWindow() {
        val minutes = StandbyMotion.BURN_IN_PERIOD_MS / 60_000.0
        assertTrue("防烧屏换位周期 $minutes 分钟应在 10–20 分钟内", minutes in 10.0..20.0)
        assertEquals(120, StandbyPolicy.DEFAULT_IDLE_SECONDS)
    }

    @Test
    fun burnInPositionsCycleAndStaySubtle() {
        val slots = (0..3).map { StandbyMotion.shiftAt(it * StandbyMotion.BURN_IN_PERIOD_MS) }
        assertEquals("四个位置应互不相同", 4, slots.toSet().size)
        for (slot in slots) {
            assertTrue("横向位移 ${slot.x} 应 ≤ 1%", abs(slot.x) <= 0.01f)
            assertTrue("纵向位移 ${slot.y} 应 ≤ 1%", abs(slot.y) <= 0.01f)
        }
        assertEquals(slots[0], StandbyMotion.shiftAt(4 * StandbyMotion.BURN_IN_PERIOD_MS))
    }

    @Test
    fun slowPanIsATriangleFromEdgeToEdgeAndBack() {
        assertEquals(-1f, StandbyMotion.panAt(0), 0.0001f)
        assertEquals(0f, StandbyMotion.panAt(StandbyMotion.SLOW_PAN_PERIOD_MS / 4), 0.0001f)
        assertEquals(1f, StandbyMotion.panAt(StandbyMotion.SLOW_PAN_PERIOD_MS / 2), 0.0001f)
        assertEquals(0f, StandbyMotion.panAt(StandbyMotion.SLOW_PAN_PERIOD_MS * 3 / 4), 0.0001f)
        assertEquals(-1f, StandbyMotion.panAt(StandbyMotion.SLOW_PAN_PERIOD_MS), 0.0001f)
        assertTrue(StandbyMotion.SLOW_PAN_PERIOD_MS >= 120_000)
    }

    @Test
    fun wakeGateEatsEveryPressUntilTheFadeEnds() {
        val gate = StandbyWakeGate()
        assertTrue("第一下应唤醒", gate.press())
        assertTrue("淡出中", gate.leaving)
        assertFalse("淡出中的按压不再触发下一次唤醒", gate.press())
        assertTrue(gate.leaving)
        gate.finish()
        assertFalse(gate.leaving)
        assertTrue("淡出结束后下一组触摸可再次唤醒", gate.press())
        assertEquals(300L, StandbyWakeGate.FADE_MS)
    }
}
