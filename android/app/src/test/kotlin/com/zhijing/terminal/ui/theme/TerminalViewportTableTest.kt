package com.zhijing.terminal.ui.theme

import com.zhijing.core.design.TerminalLayout
import com.zhijing.core.design.TerminalScale
import com.zhijing.core.design.TerminalTextBounds
import com.zhijing.core.design.TerminalViewport
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * 多分辨率表格测试：不启动 Android/Robolectric，纯 JVM 跑。
 * 覆盖设计基准屏、1080p/4K 电视、7 寸平板、竖屏灯箱、超宽条形屏与极端小/大屏。
 */
class TerminalViewportTableTest {
    private val eps = 0.0005f

    private data class Case(
        val name: String,
        val widthPx: Int,
        val heightPx: Int,
        val densityDpi: Int,
        val layout: TerminalLayout,
        val uiScale: Float,
    )

    private val cases = listOf(
        Case("1080p 电视（基准横屏）", 1920, 1080, 160, TerminalLayout.LANDSCAPE, 1f),
        Case("1080p 竖屏灯箱（基准竖屏）", 1080, 1920, 160, TerminalLayout.PORTRAIT, 1f),
        Case("4K 电视 @320", 3840, 2160, 320, TerminalLayout.LANDSCAPE, 1f),
        Case("1080p 竖屏灯箱 @240", 1080, 1920, 240, TerminalLayout.PORTRAIT, 0.75f),
        Case("7 寸平板 1024×600 @160", 1024, 600, 160, TerminalLayout.LANDSCAPE, 0.75f),
        Case("8 寸平板 800×1280 @213", 800, 1280, 213, TerminalLayout.PORTRAIT, 0.75f),
        Case("超宽条形屏 3840×1080 @160", 3840, 1080, 160, TerminalLayout.ULTRA_WIDE, 1f),
        Case("超高竖屏 1080×2560 @160", 1080, 2560, 160, TerminalLayout.COMPACT_PORTRAIT, 1f),
        Case("方屏 1200×1080 @160", 1200, 1080, 160, TerminalLayout.SQUARE, 1f),
        Case("4:3 屏 1024×768 @160", 1024, 768, 160, TerminalLayout.COMPACT_LANDSCAPE, 0.75f),
        Case("1440p 屏 2560×1440 @160", 2560, 1440, 160, TerminalLayout.LANDSCAPE, 1.3333f),
        Case("4K 屏报 160 dpi（超大）", 3840, 2160, 160, TerminalLayout.LANDSCAPE, 1.6f),
    )

    @Test
    fun `给定宽高和 dpi 得到断点与 uiScale`() {
        cases.forEach { c ->
            assertEquals("${c.name} 断点", c.layout, TerminalScale.layoutFor(c.widthPx, c.heightPx))
            assertEquals(
                "${c.name} uiScale",
                c.uiScale,
                TerminalViewport.uiScale(c.widthPx, c.heightPx, c.densityDpi),
                eps,
            )
        }
    }

    @Test
    fun `基准屏 uiScale 为 1 且字号阶梯不变`() {
        val scale = TerminalViewport.uiScale(1920, 1080, 160)
        assertEquals(1f, scale, eps)
        listOf(22f, 24f, 30f, 32f, 52f, 72f, 120f).forEach { base ->
            assertEquals(base, TerminalTextBounds.scaledSp(base, scale), eps)
        }
        // 与 TerminalType 的基准字号一致
        assertEquals(30f, TerminalType.body.fontSize.value, eps)
        assertEquals(52f, TerminalType.title.fontSize.value, eps)
    }

    /**
     * 亮度归一（旧行为）已在主题里按短边像素重设密度，1 sp 的物理像素 = 短边像素 / 1080 × uiScale（字号系数取 1）。
     * 这里锁住四种目标屏：小屏不能被 uiScale 二次缩小，基准屏必须与旧版一致。
     */
    @Test
    fun `小屏不再被 uiScale 二次缩小且基准屏不变`() {
        data class Screen(
            val name: String,
            val widthPx: Int,
            val heightPx: Int,
            val densityDpi: Int,
            val oldPxPerSp: Float,
            val rawUiScale: Float,
            val finalPxPerSp: Float,
        )

        val screens = listOf(
            Screen("1080p@160", 1920, 1080, 160, 1f, 1f, 1f),
            Screen("1080p@320", 1920, 1080, 320, 1f, 0.75f, 1f),
            Screen("720p@240", 1280, 720, 240, 2f / 3f, 0.75f, 2f / 3f),
            Screen("4K@320", 3840, 2160, 320, 2f, 1f, 2f),
            Screen("4K@160（大屏放大保留）", 3840, 2160, 160, 2f, 1.6f, 3.2f),
        )

        screens.forEach { s ->
            val density = TerminalScale.density(s.widthPx, s.heightPx)
            val raw = TerminalViewport.uiScale(s.widthPx, s.heightPx, s.densityDpi)
            assertEquals("${s.name} 原始 uiScale", s.rawUiScale, raw, eps)
            assertEquals("${s.name} 旧版每 sp 像素", s.oldPxPerSp, density, eps)
            assertEquals(
                "${s.name} 最终每 sp 像素",
                s.finalPxPerSp,
                density * TerminalViewport.effectiveUiScale(raw),
                eps,
            )
        }
    }

    @Test
    fun `系统字体缩放被钳制`() {
        assertEquals(0.9f, TerminalViewport.clampSystemFontScale(0.7f), eps)
        assertEquals(1f, TerminalViewport.clampSystemFontScale(1f), eps)
        assertEquals(1.3f, TerminalViewport.clampSystemFontScale(1.5f), eps)
    }
}
