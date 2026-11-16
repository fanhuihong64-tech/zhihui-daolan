package com.zhijing.terminal.media

import androidx.test.ext.junit.runners.AndroidJUnit4
import com.zhijing.core.media.VideoTrouble
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * 视频失败兜底（用假播放器回调）：出错 / 卡住只跳一次、有下一项才跳、没有就停海报。
 * 同一套规则详情轮播与屏保都在用（[VideoFailureGuard]）。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [35])
class VideoFailureGuardTest {

    private class Recorder {
        var next = 0
        var poster = 0

        fun guard(autoAdvance: Boolean, hasNext: Boolean) = VideoFailureGuard(
            autoAdvance = autoAdvance,
            hasNext = hasNext,
            onNext = { next++ },
            onPoster = { poster++ },
        )
    }

    @Test
    fun `自动轮播出错跳下一项`() {
        val r = Recorder()
        r.guard(autoAdvance = true, hasNext = true).trouble(VideoTrouble.DECODE_ERROR, "bad.mp4")
        assertEquals(1, r.next)
        assertEquals(0, r.poster)
    }

    @Test
    fun `同一条视频只跳一次，不连环跳`() {
        val r = Recorder()
        val guard = r.guard(autoAdvance = true, hasNext = true)
        guard.trouble(VideoTrouble.DECODE_ERROR)
        guard.trouble(VideoTrouble.STALL)
        guard.trouble(VideoTrouble.DECODE_ERROR)
        assertEquals(1, r.next)
    }

    @Test
    fun `没有下一项停在海报`() {
        val r = Recorder()
        val guard = r.guard(autoAdvance = true, hasNext = false)
        guard.trouble(VideoTrouble.DECODE_ERROR)
        assertEquals(0, r.next)
        assertEquals(1, r.poster)
        assertTrue(guard.failed)
    }

    @Test
    fun `手动翻页模式停在海报`() {
        val r = Recorder()
        r.guard(autoAdvance = false, hasNext = true).trouble(VideoTrouble.STALL)
        assertEquals(0, r.next)
        assertEquals(1, r.poster)
    }

    @Test
    fun `换下一项重置后还能再兜一次`() {
        val r = Recorder()
        val guard = r.guard(autoAdvance = true, hasNext = true)
        guard.trouble(VideoTrouble.DECODE_ERROR)
        guard.reset()
        assertFalse(guard.failed)
        guard.trouble(VideoTrouble.DECODE_ERROR)
        assertEquals(2, r.next)
    }

    @Test
    fun `卡住与解不了走同一套规则`() {
        val r = Recorder()
        r.guard(autoAdvance = true, hasNext = true).trouble(VideoTrouble.STALL, "stuck.mp4")
        assertEquals(1, r.next)
    }
}
