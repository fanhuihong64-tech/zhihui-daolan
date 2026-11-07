package com.zhijing.terminal

import com.zhijing.terminal.kiosk.CrashLoopGuard
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CrashLoopGuardTest {
    @Test
    fun `60 秒内前两次崩溃自动重启，第三次不再重启`() {
        val first = CrashLoopGuard.record(emptyList(), 1_000)
        assertTrue(first.restart)
        val second = CrashLoopGuard.record(first.history, 20_000)
        assertTrue(second.restart)
        val third = CrashLoopGuard.record(second.history, 40_000)
        assertFalse(third.restart)
    }

    @Test
    fun `窗口外的旧记录被丢弃`() {
        val d = CrashLoopGuard.record(listOf(1_000, 2_000), 100_000)
        assertTrue(d.restart)
        assertEquals(listOf(100_000L), d.history)
    }
}
