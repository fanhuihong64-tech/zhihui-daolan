package com.zhijing.core.design

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TerminalScaleTest {
    private val eps = 0.0005f

    @Test
    fun `density 按短边 1080 归一，横竖一致`() {
        assertEquals(1f, TerminalScale.density(1080, 1920), eps)
        assertEquals(1f, TerminalScale.density(1920, 1080), eps)
        assertEquals(2f, TerminalScale.density(2160, 3840), eps)
        assertEquals(0.6667f, TerminalScale.density(1280, 720), eps)
    }

    @Test
    fun `字号系数命中表格各档`() {
        TerminalScale.FONT_COEFFICIENT_BY_DIAGONAL.forEach { (inch, k) ->
            assertEquals("$inch 寸", k, TerminalScale.fontCoefficient(inch), eps)
        }
    }

    @Test
    fun `字号系数在档间线性插值`() {
        assertEquals(0.96f, TerminalScale.fontCoefficient(60f), eps)
        assertEquals(1.075f, TerminalScale.fontCoefficient(37.5f), eps)
    }

    @Test
    fun `未知尺寸取基准 1，超范围钳制在 0_85 到 1_25`() {
        assertEquals(1f, TerminalScale.fontCoefficient(null), eps)
        assertEquals(1f, TerminalScale.fontCoefficient(0f), eps)
        assertEquals(0.85f, TerminalScale.fontCoefficient(110f), eps)
        assertEquals(1.25f, TerminalScale.fontCoefficient(15f), eps)
        val small = TerminalScale.fontCoefficient(27f)
        assertTrue("27 寸应大于 32 寸的 1.15，实际 $small", small > 1.15f && small <= 1.25f)
    }

    @Test
    fun `后台手动覆盖同样受钳制`() {
        assertEquals(1.1f, TerminalScale.fontCoefficient(55f, override = 1.1f), eps)
        assertEquals(1.25f, TerminalScale.fontCoefficient(55f, override = 2f), eps)
        assertEquals(0.85f, TerminalScale.fontCoefficient(55f, override = 0.5f), eps)
    }

    @Test
    fun `布局按宽高比划分`() {
        assertEquals(TerminalLayout.TALL_PORTRAIT, TerminalScale.layoutFor(1080, 2560))
        assertEquals(TerminalLayout.PORTRAIT, TerminalScale.layoutFor(1080, 1920))
        assertEquals(TerminalLayout.PORTRAIT, TerminalScale.layoutFor(2160, 3840))
        assertEquals(TerminalLayout.SQUARE, TerminalScale.layoutFor(1200, 1080))
        // 4:3 = 1.33，按 §2.3 的数值划在横屏（文档示例把 4:3 写进方屏，与数值不符，以数值为准）
        assertEquals(TerminalLayout.LANDSCAPE, TerminalScale.layoutFor(1024, 768))
        assertEquals(TerminalLayout.SQUARE, TerminalScale.layoutFor(1080, 1080))
        assertEquals(TerminalLayout.LANDSCAPE, TerminalScale.layoutFor(1920, 1080))
        assertEquals(TerminalLayout.ULTRA_WIDE, TerminalScale.layoutFor(3840, 1080))
        assertTrue(TerminalScale.layoutFor(1080, 1920).isPortraitFamily)
    }
}
