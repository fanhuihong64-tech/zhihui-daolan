package com.zhijing.terminal

import com.zhijing.core.generated.protocol.AssistReason
import com.zhijing.core.generated.protocol.AssistTier
import com.zhijing.terminal.assist.AssistStrings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class AssistStringsTest {
    @Test
    fun everyLanguageCoversEveryReasonAndTier() {
        for (s in AssistStrings.ALL) {
            assertEquals(AssistReason.entries.toSet(), s.reasons.keys)
            assertEquals(AssistTier.entries.toSet(), s.tierLine.keys)
            assertTrue(s.notified.isNotBlank() && s.queued.isNotBlank() && s.button.isNotBlank())
        }
        assertSame(AssistStrings.EN, AssistStrings.of("en-US"))
        assertSame(AssistStrings.ZH, AssistStrings.of("zh-Hant"))
        assertSame(AssistStrings.ZH, AssistStrings.of("fr"))
    }
}
