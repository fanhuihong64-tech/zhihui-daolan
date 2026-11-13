package com.zhijing.terminal.log

import com.zhijing.core.log.LogRetention
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

class TerminalLogsTest {
    private val zone: ZoneId = ZoneId.of("Asia/Shanghai")

    @Test
    fun `每日清理等下次零点后一分钟`() {
        val now = ZonedDateTime.of(2026, 11, 13, 23, 30, 0, 0, zone)
        assertEquals(31 * 60_000L, TerminalLogs.untilNextDay(now))
    }

    @Test
    fun `零点前一刻等到零点后一分钟`() {
        val now = ZonedDateTime.of(2026, 11, 13, 23, 59, 59, 500_000_000, zone)
        assertEquals(60_500L, TerminalLogs.untilNextDay(now))
    }

    @Test
    fun `下发值越界夹到范围内 null 保持当前值`() {
        try {
            val tight = TerminalLogs.applyRemote(maxDays = 0, maxBytes = 1)
            assertEquals(LogRetention.MIN_DAYS, tight.maxDays)
            assertEquals(LogRetention.MIN_BYTES, tight.maxBytes)
            // 只下发天数时，大小保持当前值
            assertEquals(LogRetention.MIN_BYTES, TerminalLogs.applyRemote(maxDays = LogRetention.DEFAULT_DAYS).maxBytes)

            val loose = TerminalLogs.applyRemote(maxDays = 1_000, maxBytes = Long.MAX_VALUE)
            assertEquals(LogRetention.MAX_DAYS, loose.maxDays)
            assertEquals(LogRetention.MAX_BYTES, loose.maxBytes)
        } finally {
            TerminalLogs.applyRemote(LogRetention.DEFAULT_DAYS, LogRetention.DEFAULT_BYTES)
        }
        assertEquals(LogRetention.DEFAULT, TerminalLogs.retention)
    }
}
