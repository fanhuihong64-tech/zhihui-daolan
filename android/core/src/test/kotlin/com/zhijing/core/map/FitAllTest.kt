package com.zhijing.core.map

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 默认取景（T35 返工）：所有点位 + 印刷字缓冲区整段进控件安全区；放不下允许比铺满更小。
 * 与后台无关，纯几何。
 */
class FitAllTest {
    private val basemapW = 1600.0
    private val basemapH = 900.0
    private val viewW = 1080.0
    private val viewH = 1920.0
    private val insets = ViewInsets(top = 40.0, right = 184.0, bottom = 40.0, left = 160.0)

    private fun fit(points: List<ViewPoint>, insets: ViewInsets = this.insets) = MapViewport.fitAll(
        FitAllInput(
            basemapWidth = basemapW,
            basemapHeight = basemapH,
            viewWidth = viewW,
            viewHeight = viewH,
            points = points,
            insets = insets,
        ),
    )

    private fun assertBuffersInside(result: ViewportResult, points: List<ViewPoint>, insets: ViewInsets) {
        val eps = 0.5
        for (p in points) {
            for ((x, y) in listOf(
                p.x - PRINT_LABEL_BUFFER_X to p.y - PRINT_LABEL_BUFFER_ABOVE,
                p.x + PRINT_LABEL_BUFFER_X to p.y - PRINT_LABEL_BUFFER_ABOVE,
                p.x - PRINT_LABEL_BUFFER_X to p.y + PRINT_LABEL_BUFFER_BELOW,
                p.x + PRINT_LABEL_BUFFER_X to p.y + PRINT_LABEL_BUFFER_BELOW,
            )) {
                val sx = (x - result.cx) * result.scale + viewW / 2
                val sy = (y - result.cy) * result.scale + viewH / 2
                assertTrue("x=$sx 越左界", sx >= insets.left - eps)
                assertTrue("x=$sx 越右界", sx <= viewW - insets.right + eps)
                assertTrue("y=$sy 越上界", sy >= insets.top - eps)
                assertTrue("y=$sy 越下界", sy <= viewH - insets.bottom + eps)
            }
        }
    }

    @Test
    fun allPointBuffersInsideSafeArea() {
        val points = listOf(ViewPoint(298.0, 638.0), ViewPoint(819.0, 299.0), ViewPoint(1259.0, 558.0))
        val r = fit(points)
        assertEquals(ViewportReason.FIT, r.reason)
        assertBuffersInside(r, points, insets)
    }

    @Test
    fun shrinksBelowFillWhenPointsWide() {
        val points = listOf(ViewPoint(298.0, 638.0), ViewPoint(819.0, 299.0), ViewPoint(1259.0, 558.0))
        val r = fit(points)
        // 铺满屏幕的下限：竖屏装下一张 16:9 底图要按宽度铺满
        val cover = maxOf(viewW / basemapW, viewH / basemapH)
        assertTrue("点位太宽时应比铺满更小：scale=${r.scale}, cover=$cover", r.scale < cover)
        // 但仍不小于整图可见的比例太多（否则地图小得没意义）
        val contain = minOf(viewW / basemapW, viewH / basemapH)
        assertTrue(r.scale >= contain * 0.5)
    }

    @Test
    fun singlePointStillFitsWithBuffer() {
        val points = listOf(ViewPoint(800.0, 450.0))
        val r = fit(points)
        assertBuffersInside(r, points, insets)
        // 单点不会放大到超过最大清晰缩放
        assertTrue(r.scale <= r.maxScale + 1e-9)
    }

    @Test
    fun wideControlsNarrowTheUsableArea() {
        val points = listOf(ViewPoint(800.0, 450.0), ViewPoint(1500.0, 800.0))
        val narrow = fit(points, ViewInsets(top = 40.0, right = 500.0, bottom = 40.0, left = 400.0))
        assertBuffersInside(narrow, points, ViewInsets(top = 40.0, right = 500.0, bottom = 40.0, left = 400.0))
        val open = fit(points, ViewInsets.NONE)
        assertTrue("控件边距越大，取景应越小", narrow.scale <= open.scale + 1e-9)
    }

    @Test
    fun noPointsFallsBackToOverview() {
        val r = fit(emptyList())
        assertEquals(ViewportReason.FIT, r.reason)
        assertEquals(basemapW / 2, r.cx, 1e-6)
        assertEquals(basemapH / 2, r.cy, 1e-6)
    }
}
