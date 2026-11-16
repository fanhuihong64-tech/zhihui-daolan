package com.zhijing.core.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** 视频兜底规则、卡住看门狗、全局唯一播放位。 */
class VideoTuningTest {

    @Test
    fun `自动轮播有下一项就跳下一项`() {
        assertEquals(VideoFallback.NEXT_ITEM, VideoFailurePolicy.decide(hasNext = true, autoAdvance = true))
    }

    @Test
    fun `只剩这一项就停在海报`() {
        assertEquals(VideoFallback.POSTER, VideoFailurePolicy.decide(hasNext = false, autoAdvance = true))
    }

    @Test
    fun `手动翻页模式不替游客翻页`() {
        assertEquals(VideoFallback.POSTER, VideoFailurePolicy.decide(hasNext = true, autoAdvance = false))
    }

    @Test
    fun `看门狗在位置变化时不判定卡住`() {
        val w = StallWatchdog(timeoutMs = 5_000)
        w.reset(0)
        assertFalse(w.tick(0, 1_000))
        assertFalse(w.tick(1_000, 2_000))
        assertFalse(w.tick(2_000, 9_000))
    }

    @Test
    fun `看门狗超时未动判定卡住`() {
        val w = StallWatchdog(timeoutMs = 5_000)
        w.reset(0)
        assertFalse(w.tick(1_000, 1_000))
        assertFalse(w.tick(1_000, 5_900))
        assertTrue(w.tick(1_000, 6_100))
    }

    @Test
    fun `看门狗换项重置后重新计时`() {
        val w = StallWatchdog(timeoutMs = 3_000)
        w.reset(0)
        w.tick(1_000, 1_000)
        assertTrue(w.tick(1_000, 4_500))
        w.reset(5_000)
        assertFalse(w.tick(0, 6_000))
    }

    @Test
    fun `播放位同时只有一个`() {
        val slot = SingleVideoSlot<String>()
        assertNull(slot.acquire("detail"))
        assertSame("detail", slot.held)
        // 第二个来抢：旧的被挤掉，返回给调用方去停
        assertEquals("detail", slot.acquire("standby"))
        assertSame("standby", slot.held)
        // 旧的回来归还不会顶掉新的
        assertFalse(slot.release("detail"))
        assertSame("standby", slot.held)
        assertTrue(slot.release("standby"))
        assertNull(slot.held)
    }

    @Test
    fun `同一个人重复申请不算挤掉`() {
        val slot = SingleVideoSlot<String>()
        slot.acquire("a")
        assertNull(slot.acquire("a"))
        assertSame("a", slot.held)
    }

    @Test
    fun `图片缓存按堆上限八分之一算并夹住上下限`() {
        assertEquals(MediaLimits.IMAGE_CACHE_MIN_BYTES, MediaLimits.imageCacheBytes(4L * 1024 * 1024))
        assertEquals(16 * 1024 * 1024, MediaLimits.imageCacheBytes(128L * 1024 * 1024))
        assertEquals(MediaLimits.IMAGE_CACHE_MAX_BYTES, MediaLimits.imageCacheBytes(4L * 1024 * 1024 * 1024))
    }

    @Test
    fun `缓冲上限按弱盒子定`() {
        assertTrue(MediaLimits.VIDEO_MIN_BUFFER_MS < MediaLimits.VIDEO_MAX_BUFFER_MS)
        assertTrue(MediaLimits.VIDEO_TARGET_BUFFER_BYTES <= 32 * 1024 * 1024)
        assertEquals(1, MediaLimits.MAX_VIDEO_PLAYERS)
        assertTrue(MediaLimits.STALL_TIMEOUT_MS in 5_000..30_000)
    }
}
