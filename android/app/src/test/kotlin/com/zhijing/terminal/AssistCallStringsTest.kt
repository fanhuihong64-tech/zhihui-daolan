package com.zhijing.terminal

import com.zhijing.core.assist.call.CallEndReason
import com.zhijing.core.assist.call.CallPhase
import com.zhijing.terminal.assist.call.CallStrings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class AssistCallStringsTest {
    @Test
    fun everyLanguageHasEveryLineAndNoEmoji() {
        for (s in CallStrings.ALL) {
            val lines = listOf(s.ringing, s.connecting, s.inCall, s.voiceOnly, s.ended, s.failed, s.hangup, s.adminVideo)
            assertTrue(lines.all { it.isNotBlank() })
            // 界面规范：不用 emoji（补充平面字符）
            assertFalse(lines.any { line -> line.codePoints().anyMatch { it >= 0x1F000 } })
        }
        assertSame(CallStrings.KO, CallStrings.of("ko-KR"))
        assertSame(CallStrings.ZH, CallStrings.of("fr"))
    }

    @Test
    fun statusFollowsPhase() {
        val s = CallStrings.ZH
        assertEquals("管理员正在接通", s.status(CallPhase.RINGING, null))
        assertEquals("通话中 · 正在连接", s.status(CallPhase.ANSWERED, null))
        assertEquals("通话中", s.status(CallPhase.ACTIVE, null))
        assertEquals("通话已结束", s.status(CallPhase.ENDED, CallEndReason.REMOTE))
        assertEquals(s.failed, s.status(CallPhase.ENDED, CallEndReason.NETWORK))
        assertEquals("", s.status(CallPhase.IDLE, null))
    }
}
