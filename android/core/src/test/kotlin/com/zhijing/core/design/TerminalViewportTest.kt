package com.zhijing.core.design

import org.junit.Assert.assertEquals
import org.junit.Test

class TerminalViewportTest {
    private val eps = 0.0005f

    @Test
    fun `基准屏 uiScale 为 1`() {
        assertEquals(1f, TerminalViewport.uiScale(1920, 1080, 160), eps)
        assertEquals(1f, TerminalViewport.uiScale(1080, 1920, 160), eps)
        // 4K 电视通常报 320 dpi，短边同样是 1080 dp
        assertEquals(1f, TerminalViewport.uiScale(3840, 2160, 320), eps)
    }

    @Test
    fun `短边 dp 按 160 dpi 折算`() {
        assertEquals(1080f, TerminalViewport.shortSideDp(1920, 1080, 160), eps)
        assertEquals(1080f, TerminalViewport.shortSideDp(3840, 2160, 320), eps)
        assertEquals(720f, TerminalViewport.shortSideDp(1080, 1920, 240), eps)
        assertEquals(600f, TerminalViewport.shortSideDp(1024, 600, 160), eps)
    }

    @Test
    fun `七寸平板和小屏按比例缩小但不低于 0_75`() {
        // 1024×600 @160：短边 600 dp
        assertEquals(0.75f, TerminalViewport.uiScale(1024, 600, 160), eps)
        // 800×1280 @213：短边约 601 dp
        assertEquals(0.75f, TerminalViewport.uiScale(800, 1280, 213), eps)
        // 1080×1920 @240：短边 720 dp，理论 0.667，钳到下限
        assertEquals(0.75f, TerminalViewport.uiScale(1080, 1920, 240), eps)
    }

    @Test
    fun `竖屏灯箱和 1440p 屏按比例放大`() {
        // 1080×1920 @160：短边 1080 dp，不是 720p
        assertEquals(1f, TerminalViewport.uiScale(1080, 1920, 160), eps)
        // 2560×1440 @160：短边 1440 dp → 1.333
        assertEquals(1.3333f, TerminalViewport.uiScale(2560, 1440, 160), eps)
        // 3840×2160 @240：短边 1440 dp → 1.333
        assertEquals(1.3333f, TerminalViewport.uiScale(3840, 2160, 240), eps)
    }

    @Test
    fun `极端小屏和超大屏钳在 0_75 到 1_6`() {
        assertEquals(0.75f, TerminalViewport.uiScale(800, 480, 320), eps)
        assertEquals(0.75f, TerminalViewport.uiScale(320, 240, 160), eps)
        // 4K 屏报 160 dpi（物理短边 2160dp）：理论上 2.0，钳到 1.6
        assertEquals(1.6f, TerminalViewport.uiScale(3840, 2160, 160), eps)
        // 8K 屏报 160 dpi：理论 4.0，钳到 1.6
        assertEquals(1.6f, TerminalViewport.uiScale(7680, 4320, 160), eps)
    }

    @Test
    fun `非法输入直接拒绝`() {
        listOf(
            { TerminalViewport.uiScale(0, 1080, 160) },
            { TerminalViewport.uiScale(1920, -1, 160) },
            { TerminalViewport.uiScale(1920, 1080, 0) },
            { TerminalViewport.uiScale(0f) },
        ).forEach { call ->
            runCatching(call).also { assert(it.isFailure) { "应拒绝非法输入" } }
        }
    }

    @Test
    fun `系统字体缩放钳在 0_9 到 1_3`() {
        assertEquals(1f, TerminalViewport.clampSystemFontScale(1f), eps)
        assertEquals(0.9f, TerminalViewport.clampSystemFontScale(0.5f), eps)
        assertEquals(1.3f, TerminalViewport.clampSystemFontScale(2f), eps)
        assertEquals(1.1f, TerminalViewport.clampSystemFontScale(1.1f), eps)
    }

    @Test
    fun `字号按基准 sp 乘 uiScale 并有上下限`() {
        assertEquals(30f, TerminalTextBounds.scaledSp(30f, 1f), eps)
        assertEquals(22.5f, TerminalTextBounds.scaledSp(30f, 0.75f), eps)
        assertEquals(14f, TerminalTextBounds.scaledSp(10f, 1f), eps)
        assertEquals(160f, TerminalTextBounds.scaledSp(120f, 1.6f), eps)
        // hero 120 × 1.6 = 192，钳到 160
        assertEquals(160f, TerminalTextBounds.scaledSp(120f, 1.6f), eps)
    }

    @Test
    fun `基准屏字号不变`() {
        val scale = TerminalViewport.uiScale(1920, 1080, 160)
        assertEquals(1f, scale, eps)
        listOf(22f, 24f, 30f, 32f, 52f, 72f, 120f).forEach { base ->
            assertEquals(base, TerminalTextBounds.scaledSp(base, scale), eps)
        }
    }
}
