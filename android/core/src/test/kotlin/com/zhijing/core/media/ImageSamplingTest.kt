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
    fun `全景长图只解看得见的那一块`() {
        // 20000×1000 进 984×320 的详情媒体区：按容器比例取中间 3075×1000
        val plan = ImageSampling.cropPlan(20000, 1000, 984, 320)
        assertEquals(SourceRect(left = 8462, top = 0, width = 3075, height = 1000), plan.rect)
        assertEquals(2, plan.sampleSize)
        assertEquals(984, plan.width)
        assertEquals(320, plan.height)
    }

    @Test
    fun `八千万素照片进竖屏屏保只解中间一条`() {
        // 8000×6000 盖 1080×1920 竖屏：按容器比例取中间 3375×6000
        val plan = ImageSampling.cropPlan(8000, 6000, 1080, 1920)
        assertEquals(3375, plan.rect.width)
        assertEquals(6000, plan.rect.height)
        assertEquals(2312, plan.rect.left)
        assertEquals(2, plan.sampleSize)
        assertEquals(1080, plan.width)
        assertEquals(1920, plan.height)
    }

    @Test
    fun `横图进横向媒体区按容器比例取中间横条`() {
        val plan = ImageSampling.cropPlan(8000, 6000, 1080, 320)
        assertEquals(8000, plan.rect.width)
        assertEquals(2370, plan.rect.height)
        assertEquals(1815, plan.rect.top)
        assertEquals(4, plan.sampleSize)
        assertEquals(1080, plan.width)
        assertEquals(320, plan.height)
    }

    @Test
    fun `全景盖竖屏时源区域本来就比容器窄，不放大`() {
        val plan = ImageSampling.cropPlan(20000, 1000, 1080, 1920)
        // 1000 × 1080/1920 = 562.5，取整差 1px 都算对
        assertTrue("源区域宽 ${plan.rect.width}", plan.rect.width in 562..563)
        assertEquals(1000, plan.rect.height)
        assertEquals(1, plan.sampleSize)
        // 源区域比容器窄：原样给，不放大
        assertEquals(plan.rect.width, plan.width)
        assertEquals(1000, plan.height)
    }

    @Test
    fun `极小图裁切后不放大`() {
        val plan = ImageSampling.cropPlan(100, 100, 984, 320)
        assertEquals(100, plan.rect.width)
        assertEquals(33, plan.rect.height)
        assertEquals(100, plan.width)
        assertEquals(33, plan.height)
    }

    @Test
    fun `一像素宽的长条图不炸`() {
        val plan = ImageSampling.cropPlan(1, 20000, 984, 320)
        assertEquals(1, plan.rect.width)
        assertEquals(1, plan.rect.height)
        assertEquals(1, plan.width)
        assertEquals(1, plan.height)
    }

    @Test
    fun `裁切计划的长边不超过屏幕长边与硬上限`() {
        val plan = ImageSampling.cropPlan(20000, 8000, 4000, 4000, maxEdge = 2560)
        assertEquals(2560, plan.width)
        assertEquals(2560, plan.height)
        assertTrue(plan.width <= ImageSampling.MAX_EDGE && plan.height <= ImageSampling.MAX_EDGE)
    }

    @Test
    fun `裁切区域永远落在原图里`() {
        for (src in listOf(1 to 1, 3 to 7, 100 to 100, 8000 to 6000, 20000 to 1000)) {
            for (box in listOf(1 to 1, 320 to 984, 1080 to 1920, 1920 to 1080)) {
                val plan = ImageSampling.cropPlan(src.first, src.second, box.first, box.second)
                val r = plan.rect
                assertTrue("$src/$box", r.left >= 0 && r.top >= 0)
                assertTrue("$src/$box", r.right <= src.first && r.bottom <= src.second)
                assertTrue("$src/$box", r.width >= 1 && r.height >= 1)
            }
        }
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
