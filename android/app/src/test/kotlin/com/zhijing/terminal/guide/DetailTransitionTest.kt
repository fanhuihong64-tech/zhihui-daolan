package com.zhijing.terminal.guide

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 点位详情展开过渡的定版数字（第七件·4）：250–300 ms、减动效归 0、方形小地图竖 240 / 横 280 */
class DetailTransitionTest {
    @Test
    fun `时长在 250 到 300 之间`() {
        assertTrue(DetailTransition.DURATION_MS in 250..300)
        assertEquals(DetailTransition.DURATION_MS, DetailTransition.durationMs(reducedMotion = false))
    }

    @Test
    fun `减弱动效时时长归零`() {
        assertEquals(0, DetailTransition.durationMs(reducedMotion = true))
    }

    @Test
    fun `小地图边长竖屏 240 横屏 280`() {
        assertEquals(240, DetailTransition.thumbSizeDp(landscape = false))
        assertEquals(280, DetailTransition.thumbSizeDp(landscape = true))
    }
}
