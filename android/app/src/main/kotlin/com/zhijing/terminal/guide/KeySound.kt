package com.zhijing.terminal.guide

import android.media.AudioManager
import android.media.ToneGenerator

/**
 * 按键音（终端体验设计 §10.5）：一个短促的提示音（40 ms），走媒体音量，所以跟着定制的时段音量变。
 * 不带音频资源；个别主板没有 ToneGenerator 时静默。
 */
class KeySound {
    private val tone: ToneGenerator? = runCatching { ToneGenerator(AudioManager.STREAM_MUSIC, VOLUME) }.getOrNull()

    fun click() {
        runCatching { tone?.startTone(ToneGenerator.TONE_PROP_BEEP, DURATION_MS) }
    }

    fun release() {
        runCatching { tone?.release() }
    }

    private companion object {
        /** ToneGenerator 自己的相对音量（0–100），再乘媒体音量；按键音要比讲解轻 */
        const val VOLUME = 35
        const val DURATION_MS = 40
    }
}
