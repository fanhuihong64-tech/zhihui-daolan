package com.zhijing.terminal.lab.scroll

import androidx.compose.ui.geometry.Offset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/**
 * 样板动效的几何不变量：每段时长、笔锋粗细曲线、印章回弹、纸与地图的取景。
 * 这些都是纯函数，不需要 Robolectric。
 */
class ScrollMapGeometryTest {
    @Test
    fun everyStageStaysUnderNineHundredMs() {
        for (stage in ScrollMapStage.entries) {
            val ms = ScrollMapTimeline.stageMs(stage)
            assertTrue("${stage.name} 一段 $ms ms，超过 900ms", ms <= 900)
        }
    }

    @Test
    fun oneBoardAndOneStrokeBiteStayUnderNineHundredMs() {
        val boardMs = ScrollMapTimeline.stageMs(ScrollMapStage.BOARDS) * ScrollMapTimeline.BOARD_RISE
        val legMs = ScrollMapTimeline.stageMs(ScrollMapStage.BRUSH) * ScrollMapTimeline.BRUSH_LEG
        assertTrue("一块牌 $boardMs ms", boardMs <= 900)
        assertTrue("一段笔 $legMs ms", legMs <= 900)
    }

    @Test
    fun lastBoardAndLastStrokeReachTheEnd() {
        val boards = ScrollMapTimeline.DEFAULT_BOARDS
        val legs = ScrollMapTimeline.DEFAULT_LEGS
        assertEquals(1f, ScrollMapTimeline.board(1f, boards - 1, boards), 0.0001f)
        assertEquals(1f, ScrollMapTimeline.brushLeg(1f, legs - 1, legs), 0.0001f)
        assertEquals(0f, ScrollMapTimeline.board(0f, boards - 1, boards), 0.0001f)
    }

    @Test
    fun reducedMotionAndLowTierShortenTheClock() {
        assertEquals(0, ScrollMapTimeline.durationMs(reducedMotion = true, lowTier = false))
        assertEquals(300, ScrollMapTimeline.durationMs(reducedMotion = false, lowTier = true))
        assertEquals(2_400, ScrollMapTimeline.durationMs(reducedMotion = false, lowTier = false))
    }

    @Test
    fun unrollIsOnlyHalfOpenAtFifteenPercent() {
        val atFifteen = ScrollMapTimeline.unroll(ScrollMapTimeline.local(0.15f, ScrollMapStage.UNROLL))
        val atThirty = ScrollMapTimeline.unroll(ScrollMapTimeline.local(0.30f, ScrollMapStage.UNROLL))
        assertTrue("0.15 时应只摊开三分之一左右：$atFifteen", atFifteen in 0.2f..0.5f)
        assertTrue("0.30 时应基本摊开：$atThirty", atThirty > 0.95f)
    }

    @Test
    fun writtenGrowsMonotonically() {
        var last = -1f
        for (i in 0..100) {
            val value = ScrollMapTimeline.written(i / 100f)
            assertTrue("笔路倒退：$value < $last", value >= last - 1e-5f)
            last = value
        }
        assertEquals(0f, ScrollMapTimeline.written(0f), 0.0001f)
        assertEquals(1f, ScrollMapTimeline.written(1f), 0.0001f)
    }

    @Test
    fun brushStartsHeavyBodyEvenEndsLight() {
        val start = BrushInk.widthFactor(0f)
        val body = BrushInk.widthFactor(0.4f)
        val end = BrushInk.widthFactor(1f)
        assertTrue("起笔应最重：$start / $body", start > body)
        assertTrue("收笔应最轻：$body / $end", body > end)
        assertTrue("收笔要细：$end", end < 0.12f)
        assertTrue("行笔基本匀：${BrushInk.widthFactor(0.2f)} / ${BrushInk.widthFactor(0.7f)}", abs(BrushInk.widthFactor(0.2f) - BrushInk.widthFactor(0.7f)) < 0.08f)
    }

    @Test
    fun smoothedBrushKeepsRouteEndsAndHalfLength() {
        val route = listOf(Offset(0f, 0f), Offset(10f, 10f), Offset(30f, 0f), Offset(40f, 20f))
        val smooth = BrushInk.smooth(route)
        assertEquals(route.first(), smooth.first())
        assertEquals(route.last(), smooth.last())
        val total = BrushInk.cumulative(smooth).last()
        assertTrue("笔路长度应为正：$total", total > 0f)
        val half = BrushInk.cut(smooth, 0.5f)
        assertTrue(half.size in 2 until smooth.size)
        assertEquals(total * 0.5f, BrushInk.cumulative(half).last(), total * 0.04f)
    }

    @Test
    fun sealPressesThenSettlesWithoutFlicker() {
        assertEquals(0.94f, CinnabarSeal.scaleAt(0f), 0.001f)
        assertEquals(1.06f, CinnabarSeal.scaleAt(CinnabarSeal.PRESS), 0.001f)
        assertEquals(1f, CinnabarSeal.scaleAt(1f), 0.001f)
        var last = -1f
        for (i in 0..100) {
            val alpha = CinnabarSeal.alphaAt(i / 100f)
            assertTrue("印章透明度应只升不降：$alpha < $last", alpha >= last)
            last = alpha
        }
    }

    @Test
    fun frameKeepsMapAspectAndLivesInsidePaper() {
        val frame = ScrollMapFrame.fit(1080f, 1920f, 16f / 9f, 40f)
        assertEquals(16f / 9f, frame.map.width / frame.map.height, 0.001f)
        assertTrue(frame.paper.contains(frame.map.topLeft))
        assertTrue(frame.paper.contains(frame.map.bottomRight))
        assertTrue(frame.paper.left >= 0f && frame.paper.right <= 1080f)
        assertTrue(frame.paper.top >= 0f && frame.paper.bottom <= 1920f)
    }

    @Test
    fun sealStaysOnThePaper() {
        val frame = ScrollMapFrame.fit(1080f, 1920f, 16f / 9f, 40f)
        val scene = ScrollMapScene(
            spaceName = "测试",
            aspect = 16f / 9f,
            points = listOf(
                ScrollMapPoint("a", "GATE A", "G", 0.1f, 0.8f),
                ScrollMapPoint("b", "VIEW C", "V", 0.9f, 0.2f),
            ),
            route = listOf(Offset(0.1f, 0.8f), Offset(0.9f, 0.2f)),
            destinationId = "b",
        )
        val center = sealCenter(frame, scene.destination, 100f)
        assertTrue("印章掉出纸面：$center / ${frame.paper}", frame.paper.contains(center))
        assertEquals(scene.route.first(), ScrollMapScene.nearestOnRoute(scene.points[0], scene.route))
    }
}
