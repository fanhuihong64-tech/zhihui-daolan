package com.zhijing.terminal.guide

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File

/** 讲解播放状态。[key] = 「点位|实际语种」，详情页据此判断播放条是不是在放这一条 */
data class NarrationState(
    val key: String? = null,
    val playing: Boolean = false,
    val positionMs: Long = 0,
    val durationMs: Long = 0,
    val speed: Float = 1f,
    val ended: Boolean = false,
)

/** 讲解播放器（离线：只放内容包里的本地文件）。界面只认这个接口，截图测试换成固定状态的实现。 */
interface NarrationPlayback {
    val state: StateFlow<NarrationState>
    fun play(file: File, key: String, durationHintMs: Long? = null)
    fun toggle()
    fun seekTo(ms: Long)
    fun setSpeed(speed: Float)
    fun stop()
    fun release()

    companion object {
        /** 倍速档（点一下换下一档） */
        val SPEEDS = listOf(1f, 1.25f, 1.5f, 0.75f)

        fun nextSpeed(current: Float): Float = SPEEDS[(SPEEDS.indexOfFirst { it == current } + 1).mod(SPEEDS.size)]

        /** 换语言时：在放（或暂停在）这个点位的讲解，就换成新语种的音轨；返回要放的新 key，不用换时 null */
        fun switchedKey(state: NarrationState, poiId: String, newKey: String?): String? {
            val current = state.key ?: return null
            if (!current.startsWith("$poiId|") || newKey == null || newKey == current) return null
            return newKey
        }
    }
}

val LocalNarration = staticCompositionLocalOf<NarrationPlayback?> { null }

/**
 * Media3 ExoPlayer 实现（M3 实施计划 §1「多语言音频播放」）：语音内容类型、不抢音频焦点（展厅里没有别的应用要让），
 * 每 250 ms 刷新一次进度（只在播放时）。必须在主线程调用。
 */
class ExoNarration(context: Context) : NarrationPlayback {
    private val _state = MutableStateFlow(NarrationState())
    override val state: StateFlow<NarrationState> = _state.asStateFlow()
    private val handler = Handler(Looper.getMainLooper())
    private val player: ExoPlayer = ExoPlayer.Builder(context.applicationContext)
        .setAudioAttributes(
            AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build(),
            false,
        )
        .build()
    private val tick = object : Runnable {
        override fun run() {
            publish()
            if (player.isPlaying) handler.postDelayed(this, 250)
        }
    }

    init {
        player.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                publish()
                if (isPlaying) handler.post(tick)
            }

            override fun onPlaybackStateChanged(playbackState: Int) = publish()
        })
    }

    private fun publish() {
        val duration = player.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: _state.value.durationMs
        _state.value = _state.value.copy(
            playing = player.isPlaying,
            positionMs = player.currentPosition.coerceAtLeast(0),
            durationMs = duration,
            speed = player.playbackParameters.speed,
            ended = player.playbackState == Player.STATE_ENDED,
        )
    }

    override fun play(file: File, key: String, durationHintMs: Long?) {
        _state.value = NarrationState(key = key, durationMs = durationHintMs ?: 0, speed = _state.value.speed)
        player.setMediaItem(MediaItem.fromUri(android.net.Uri.fromFile(file)))
        player.playbackParameters = PlaybackParameters(_state.value.speed)
        player.prepare()
        player.play()
    }

    override fun toggle() {
        when {
            player.isPlaying -> player.pause()
            player.playbackState == Player.STATE_ENDED -> {
                player.seekTo(0)
                player.play()
            }
            else -> player.play()
        }
    }

    override fun seekTo(ms: Long) {
        player.seekTo(ms.coerceAtLeast(0))
        publish()
    }

    override fun setSpeed(speed: Float) {
        player.playbackParameters = PlaybackParameters(speed)
        _state.value = _state.value.copy(speed = speed)
    }

    override fun stop() {
        player.stop()
        player.clearMediaItems()
        handler.removeCallbacks(tick)
        _state.value = NarrationState(speed = _state.value.speed)
    }

    override fun release() {
        handler.removeCallbacks(tick)
        player.release()
    }
}

/** 截图与单测用：固定状态，调用只改状态不出声 */
class StaticNarration(initial: NarrationState = NarrationState()) : NarrationPlayback {
    private val _state = MutableStateFlow(initial)
    override val state: StateFlow<NarrationState> = _state.asStateFlow()
    val calls = mutableListOf<String>()

    override fun play(file: File, key: String, durationHintMs: Long?) {
        calls += "play $key"
        _state.value = NarrationState(key = key, playing = true, durationMs = durationHintMs ?: 0, speed = _state.value.speed)
    }

    override fun toggle() {
        calls += "toggle"
        _state.value = _state.value.copy(playing = !_state.value.playing)
    }

    override fun seekTo(ms: Long) {
        calls += "seek $ms"
        _state.value = _state.value.copy(positionMs = ms)
    }

    override fun setSpeed(speed: Float) {
        calls += "speed $speed"
        _state.value = _state.value.copy(speed = speed)
    }

    override fun stop() {
        calls += "stop"
        _state.value = NarrationState(speed = _state.value.speed)
    }

    override fun release() = Unit
}
