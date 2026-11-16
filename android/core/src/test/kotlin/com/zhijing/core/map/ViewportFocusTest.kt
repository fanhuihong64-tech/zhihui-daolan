package com.zhijing.core.map

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 选中点位在**可见区**居中（不是整屏正中）：
 * 竖屏扣掉下方详情、横屏扣掉右侧 840 栏；「您在这里」能一起放下时两点都进可见区；
 * 点位贴底图边缘时允许相机越界（引擎用底图边缘色填，不出黑边）。
 */
class ViewportFocusTest {
    private val portraitW = 1080.0
    private val portraitH = 1920.0
    private val landscapeW = 2520.0
    private val landscapeH = 1080.0
    private val panel = 840.0

    @Test
    fun portraitCentersInFullView() {
        val view = ViewportFocus.cameraFor(portraitW, portraitH, 1.0, 300.0, 400.0)
        val p = ViewportFocus.screenOf(view, portraitW, portraitH, ViewPoint(300.0, 400.0))
        assertEquals(portraitW / 2, p.x, 1e-6)
        assertEquals(portraitH / 2, p.y, 1e-6)
    }

    @Test
    fun landscapeCentersInVisibleAreaRightOfPanel() {
        val insets = ViewInsets(right = panel)
        val view = ViewportFocus.cameraFor(landscapeW, landscapeH, 1.0, 1000.0, 500.0, insets)
        val p = ViewportFocus.screenOf(view, landscapeW, landscapeH, ViewPoint(1000.0, 500.0))
        // 可见区 = 0 .. 2520-840，中心 840
        assertEquals(840.0, p.x, 1e-6)
        assertEquals(landscapeH / 2, p.y, 1e-6)
        assertTrue(ViewportFocus.inside(landscapeW, landscapeH, insets, p))
    }

    @Test
    fun portraitBottomPanelInsetShiftsCenterUp() {
        val insets = ViewInsets(bottom = 640.0, right = 144.0)
        val view = ViewportFocus.cameraFor(portraitW, portraitH, 1.0, 500.0, 900.0, insets)
        val p = ViewportFocus.screenOf(view, portraitW, portraitH, ViewPoint(500.0, 900.0))
        assertEquals((portraitW - 144.0) / 2, p.x, 1e-6)
        assertEquals((portraitH - 640.0) / 2, p.y, 1e-6)
    }

    @Test
    fun hereIsKeptWhenItFitsAtCurrentScale() {
        val here = ViewPoint(600.0, 500.0)
        val view = ViewportFocus.cameraFor(
            portraitW,
            portraitH,
            1.0,
            x = 300.0,
            y = 500.0,
            keep = listOf(here),
        )
        val poi = ViewportFocus.screenOf(view, portraitW, portraitH, ViewPoint(300.0, 500.0))
        val h = ViewportFocus.screenOf(view, portraitW, portraitH, here)
        assertTrue(ViewportFocus.inside(portraitW, portraitH, ViewInsets.NONE, poi))
        assertTrue(ViewportFocus.inside(portraitW, portraitH, ViewInsets.NONE, h))
        // 目标点仍在正中（「您在这里」本来就在可见区里，不跟着挪中心）
        assertEquals(portraitW / 2, poi.x, 1e-6)
    }

    @Test
    fun hereFarButStillFitTogether() {
        val here = ViewPoint(1000.0, 500.0)
        val view = ViewportFocus.cameraFor(
            portraitW,
            portraitH,
            1.0,
            x = 200.0,
            y = 500.0,
            keep = listOf(here),
        )
        val poi = ViewportFocus.screenOf(view, portraitW, portraitH, ViewPoint(200.0, 500.0))
        val h = ViewportFocus.screenOf(view, portraitW, portraitH, here)
        assertTrue(ViewportFocus.inside(portraitW, portraitH, ViewInsets.NONE, poi, margin = 8.0))
        assertTrue(ViewportFocus.inside(portraitW, portraitH, ViewInsets.NONE, h, margin = 8.0))
    }

    @Test
    fun hereTooFarDoesNotZoomOutOrStealCenter() {
        val here = ViewPoint(3000.0, 500.0)
        val view = ViewportFocus.cameraFor(
            portraitW,
            portraitH,
            1.0,
            x = 200.0,
            y = 500.0,
            keep = listOf(here),
        )
        val poi = ViewportFocus.screenOf(view, portraitW, portraitH, ViewPoint(200.0, 500.0))
        assertEquals(portraitW / 2, poi.x, 1e-6)
        assertEquals(portraitH / 2, poi.y, 1e-6)
        val h = ViewportFocus.screenOf(view, portraitW, portraitH, here)
        assertFalse(ViewportFocus.inside(portraitW, portraitH, ViewInsets.NONE, h))
    }

    @Test
    fun edgePoiStaysCenteredWithBleed() {
        // 贴左缘的点位：不夹取相机，仍放在可见区正中；越界部分由引擎用底图边缘色填
        val view = ViewportFocus.cameraFor(portraitW, portraitH, 1.0, 0.0, 0.0)
        assertEquals(0.0, view.cx, 1e-6)
        assertEquals(0.0, view.cy, 1e-6)
        val p = ViewportFocus.screenOf(view, portraitW, portraitH, ViewPoint(0.0, 0.0))
        assertEquals(portraitW / 2, p.x, 1e-6)
        assertEquals(portraitH / 2, p.y, 1e-6)
    }
}
