package com.zhijing.core.activation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ActivationCodesTest {
    @Test
    fun `容忍小写 空格与各种连字符`() {
        assertEquals(CodeCheck.Complete("ABCD2345EFGH"), ActivationCodes.check(" abcd-2345 efgh "))
        assertEquals(CodeCheck.Complete("ABCD2345EFGH"), ActivationCodes.check("abcd－2345—efgh"))
        assertEquals("ABCD-2345-EFGH", ActivationCodes.format("abcd2345efgh"))
        assertEquals(CodeCheck.Complete("ABC7KM"), ActivationCodes.check("abc-7km"))
        assertEquals("ABC-7KM", ActivationCodes.format("abc7km"))
    }

    @Test
    fun `0 O 1 I 明确提示而不是静默改字`() {
        val check = ActivationCodes.check("ABCD-2345-EFG0")
        assertTrue(check is CodeCheck.Confusable)
        assertEquals(setOf('0'), (check as CodeCheck.Confusable).chars)
        assertTrue(ActivationCodes.check("oooo-1111-iiii") is CodeCheck.Confusable)
        assertTrue(ActivationCodes.check("ABCD-2345-EF#H") is CodeCheck.Invalid)
    }

    @Test
    fun `6 位与 12 位都算完整，7 到 11 位是继续输的过渡态`() {
        assertEquals(CodeCheck.Empty, ActivationCodes.check(" - "))
        assertEquals(CodeCheck.Partial("ABCD2"), ActivationCodes.check("abcd-2"))
        assertEquals(CodeCheck.Complete("ABCD23"), ActivationCodes.check("abcd-23"))
        assertEquals(CodeCheck.Partial("ABCD234"), ActivationCodes.check("abcd-234"))
        assertEquals(CodeCheck.Partial("ABCD23EFGH"), ActivationCodes.check("abcd-23-efgh"))
        assertEquals(CodeCheck.Complete("ABCD2345EFGH"), ActivationCodes.check("abcd-2345-efgh"))
        assertTrue(ActivationCodes.check("ABCD2345EFGHJ") is CodeCheck.TooLong)
        assertEquals("ABC-D23", ActivationCodes.format("abcd23"))
        assertEquals("ABCD-2345-EFGH", ActivationCodes.format("abcd2345efgh"))
    }

    @Test
    fun `输错 5 次进入 10 分钟冷却`() {
        val limiter = AttemptLimiter(5, 600_000)
        repeat(4) { limiter.fail(1_000L + it) }
        assertNull(limiter.cooldownUntil(2_000))
        assertEquals(1, limiter.remaining(2_000))
        limiter.fail(2_000)
        assertEquals(601_000L, limiter.cooldownUntil(2_000))
        // 第一次失败滑出窗口后冷却解除
        assertNull(limiter.cooldownUntil(601_001))
    }

    @Test
    fun `服务端给的冷却更权威`() {
        val limiter = AttemptLimiter(5, 600_000)
        limiter.coolUntil(90_000)
        assertEquals(90_000L, limiter.cooldownUntil(1_000))
        assertNull(limiter.cooldownUntil(90_000))
    }
}
