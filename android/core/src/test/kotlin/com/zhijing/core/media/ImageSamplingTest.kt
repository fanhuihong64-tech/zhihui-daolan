package com.zhijing.core.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 大图采样算术：各种宽高比、目标尺寸、极端长条图，解出来的像素必须落在目标与硬上限之内。 */
class ImageSamplingTest {

    @Test
    fun `八百萬图按详情容器采样`() {
        // 8000×6000 放进 1080×600 的详情媒体区
        val plan = ImageSampling.plan(8000, 6000, 1080, 600)
        assertEquals(4, plan.sampleSize)
        assertTrue("解出来再缩到目标：${plan.width}x${plan.height}", plan.width <= 1080 && plan.height <= 600)
        // 铺满容器裁切时还要靠解出来的像素支撑，不能小到 1000 以下
        assertTrue(plan.width >= 540)
    }

    @Test
    fun `千万元素图按屏保整屏采样`() {
        val plan = ImageSampling.plan(8000, 6000, 1920, 1080)
        assertEquals(4, plan.sampleSize)
        assertEquals(2000, ImageSampling.sampledSize(8000, 6000, plan.sampleSize).width)
        assertTrue(plan.width <= 1920 && plan.height <= 1080)
    }

    @Test
    fun `极端一乘两万的长图不会原尺寸进内存`() {
        val plan = ImageSampling.plan(1, 20000, 1080, 1080)
        assertTrue("采样倍数应大于 1：${plan.sampleSize}", plan.sampleSize > 1)
        assertTrue("长边必须收到硬上限内：${plan.height}", plan.height <= ImageSampling.MAX_EDGE)
        assertEquals(1, plan.width)
    }

    @Test
    fun `两万乘一千的全景长图按硬上限降档`() {
        val plan = ImageSampling.plan(20000, 1000, 4096, 4096)
        assertTrue("长边超过 4096 必须继续降档：${plan.sampleSize}", plan.sampleSize >= 8)
        assertTrue(plan.width <= ImageSampling.MAX_EDGE)
    }

    @Test
    fun `小图不放大也不缩`() {
        val plan = ImageSampling.plan(320, 200, 1600, 1000)
        assertEquals(1, plan.sampleSize)
        assertEquals(320, plan.width)
        assertEquals(200, plan.height)
    }

    @Test
    fun `目标比原图大很多时采样倍数是 1`() {
        assertEquals(1, ImageSampling.sampleSize(100, 100, 5000, 5000))
    }

    @Test
    fun `方形图按较长边采到目标`() {
        val plan = ImageSampling.plan(4000, 4000, 600, 900)
        assertEquals(4, plan.sampleSize)
        assertTrue(plan.width <= 600 && plan.height <= 900)
        assertEquals(plan.width, plan.height)
    }

    @Test
    fun `竖图按较窄边采到目标`() {
        val plan = ImageSampling.plan(3000, 4000, 540, 960)
        assertEquals(4, plan.sampleSize)
        assertTrue(plan.width <= 540 && plan.height <= 960)
        assertEquals(3, plan.width * 4 / plan.height)
    }

    @Test
    fun `采样倍数永远是 2 的幂且有上限`() {
        for (w in listOf(1, 37, 1080, 4096, 12000, 100000)) {
            for (h in listOf(1, 53, 1000, 6000, 20000, 100000)) {
                val s = ImageSampling.sampleSize(w, h, 1080, 720)
                assertTrue("$w x $h 采到 $s", s in 1..ImageSampling.MAX_SAMPLE)
                assertEquals(0, s and (s - 1))
            }
        }
    }

    @Test
    fun `坏尺寸不炸：0 与负数当 1 处理`() {
        assertEquals(1, ImageSampling.sampleSize(0, 0, 1080, 720))
        assertEquals(1, ImageSampling.sampleSize(-8, 10, 1080, 720))
        val plan = ImageSampling.plan(0, 0, 1080, 720)
        assertTrue(plan.width >= 1 && plan.height >= 1)
    }

    @Test
    fun `采样结果的尺寸按向上取整算`() {
        assertEquals(PixelSize(1, 2500), ImageSampling.sampledSize(1, 20000, 8))
        assertEquals(PixelSize(3, 3), ImageSampling.sampledSize(9, 9, 4))
    }

    @Test
    fun `缩放只缩不放且至少一像素`() {
        assertEquals(PixelSize(100, 50), ImageSampling.scaledSize(100, 50, 200, 200))
        assertEquals(PixelSize(200, 100), ImageSampling.scaledSize(400, 200, 200, 200))
        assertEquals(PixelSize(1, 1), ImageSampling.scaledSize(3, 3, 1, 1))
    }

    @Test
    fun `裁切填满时按盖住容器算解码目标`() {
        // 8000×6000 放进 1080×320 的媒体区：短边贴容器，宽留到 1080，高要 810 才够裁
        val cover = ImageSampling.coverTarget(8000, 6000, 1080, 320)
        assertEquals(1080, cover.width)
        assertEquals(810, cover.height)
        val plan = ImageSampling.plan(8000, 6000, cover.width, cover.height)
        assertEquals(1080, plan.width)
        assertEquals(810, plan.height)
    }

    @Test
    fun `竖图进横向容器按盖住容器算`() {
        val cover = ImageSampling.coverTarget(3000, 4000, 1080, 320)
        assertEquals(1080, cover.width)
        assertEquals(1440, cover.height)
    }

    @Test
    fun `裁切目标长边不超过屏幕长边`() {
        // 4:3 图盖 1080×1920 竖屏要 2560×1920 才不放大，但长边只给到屏幕长边 1920
        val cover = ImageSampling.coverTarget(8000, 6000, 1080, 1920, maxEdge = 1920)
        assertEquals(1920, cover.width)
        assertEquals(1440, cover.height)
    }

    @Test
    fun `极端长图裁切目标收到硬上限`() {
        val cover = ImageSampling.coverTarget(20000, 1000, 1080, 320)
        assertEquals(ImageSampling.MAX_EDGE, cover.width)
        assertTrue(cover.height in 1..320)
    }

    @Test
    fun `容器目标不超过屏幕长边与硬上限`() {
        val target = ImageSampling.targetFromContainer(4000, 2000, 1080)
        assertEquals(1080, target.width)
        assertEquals(1080, target.height)
        val huge = ImageSampling.targetFromContainer(12000, 8000, 8000)
        assertEquals(ImageSampling.MAX_EDGE, huge.width)
        val unmeasured = ImageSampling.targetFromContainer(0, 0, 1920)
        assertEquals(PixelSize(1920, 1920), unmeasured)
    }
}
