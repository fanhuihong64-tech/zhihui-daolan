package com.zhijing.terminal.media

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import com.zhijing.core.media.MediaLimits
import com.zhijing.core.media.SingleVideoSlot
import com.zhijing.core.media.VideoFallback
import com.zhijing.core.media.VideoFailurePolicy
import com.zhijing.core.media.VideoTrouble
import timber.log.Timber

/**
 * 全 App 的视频播放器工厂：缓冲按弱盒子定上限、硬解失败自动回落软解、同一时刻只留一路在解。
 * 详情轮播与屏保都从这里建播放器，参数只此一份（见 [MediaLimits]）。
 */
object VideoKit {
    private val slot = SingleVideoSlot<ExoPlayer>()

    /** 当前在解的那一路（巡检与单测可读） */
    val active: ExoPlayer? get() = slot.held

    // LoadControl / RenderersFactory 是 Media3 的「不稳定 API」，只在这一处用
    @OptIn(UnstableApi::class)
    fun create(context: Context): ExoPlayer {
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                MediaLimits.VIDEO_MIN_BUFFER_MS,
                MediaLimits.VIDEO_MAX_BUFFER_MS,
                MediaLimits.VIDEO_FOR_PLAYBACK_MS,
                MediaLimits.VIDEO_FOR_PLAYBACK_AFTER_REBUFFER_MS,
            )
            .setTargetBufferBytes(MediaLimits.VIDEO_TARGET_BUFFER_BYTES)
            .setBackBuffer(MediaLimits.VIDEO_BACK_BUFFER_MS, false)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()
        val renderers = DefaultRenderersFactory(context.applicationContext).setEnableDecoderFallback(true)
        val player = ExoPlayer.Builder(context.applicationContext, renderers)
            .setLoadControl(loadControl)
            .build()
        // 正常不会有两个（屏保与详情不同时在屏幕上）；真撞上就把旧的收掉，保证只有一路硬解
        slot.acquire(player)?.let { previous ->
            Timber.w("video slot takeover: stopping previous player")
            runCatching {
                previous.stop()
                previous.release()
            }
        }
        return player
    }

    /** 停播并归还播放位；重复调用无副作用 */
    fun release(player: ExoPlayer) {
        slot.release(player)
        runCatching { player.release() }
    }
}

/**
 * 一条视频的失败兜底：解不了、卡住时记一条日志，自动轮播且还有下一项就往下走，否则停在海报上。
 * 同一条只处理第一次（避免错误连环上报把轮播一路带到底）。
 */
class VideoFailureGuard(
    private val autoAdvance: Boolean,
    private val hasNext: Boolean,
    private val onNext: () -> Unit,
    private val onPoster: () -> Unit,
) {
    private var settled = false
    var failed: Boolean = false
        private set

    fun trouble(kind: VideoTrouble, detail: String = "") {
        Timber.w("video %s: %s", kind.name, detail)
        failed = true
        if (settled) return
        settled = true
        when (VideoFailurePolicy.decide(hasNext = hasNext, autoAdvance = autoAdvance)) {
            VideoFallback.NEXT_ITEM -> onNext()
            VideoFallback.POSTER -> onPoster()
        }
    }

    /** 换下一项 / 换片源时重新开始计数 */
    fun reset() {
        settled = false
        failed = false
    }
}
