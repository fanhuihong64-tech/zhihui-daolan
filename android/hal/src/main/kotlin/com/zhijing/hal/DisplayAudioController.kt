package com.zhijing.hal

import android.content.Context
import android.media.AudioManager
import android.provider.Settings
import kotlin.math.roundToInt

/**
 * 亮度与音量。时段计划（白天亮、夜间暗、音量随时段）由上层按定制配置调用。
 * 主板 SDK 能直接调背光的，由 hal 适配插件提供另一个实现替换默认实现。
 */
interface DisplayAudioController {
    /** 0..1；返回是否生效（普通应用没有 WRITE_SETTINGS 时调不了系统亮度）。 */
    fun setBrightness(fraction: Float): Boolean
    fun brightness(): Float?

    /** 媒体音量 0..1。 */
    fun setVolume(fraction: Float)
    fun volume(): Float
}

class DefaultDisplayAudioController(private val context: Context) : DisplayAudioController {
    private val audio = context.getSystemService(AudioManager::class.java)

    override fun setBrightness(fraction: Float): Boolean {
        if (!Settings.System.canWrite(context)) return false
        val value = (fraction.coerceIn(0f, 1f) * MAX_BRIGHTNESS).roundToInt()
        val resolver = context.contentResolver
        Settings.System.putInt(resolver, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
        return Settings.System.putInt(resolver, Settings.System.SCREEN_BRIGHTNESS, value)
    }

    override fun brightness(): Float? = runCatching {
        Settings.System.getInt(context.contentResolver, Settings.System.SCREEN_BRIGHTNESS) / MAX_BRIGHTNESS.toFloat()
    }.getOrNull()

    override fun setVolume(fraction: Float) {
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        audio.setStreamVolume(AudioManager.STREAM_MUSIC, (fraction.coerceIn(0f, 1f) * max).roundToInt(), 0)
    }

    override fun volume(): Float {
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        return audio.getStreamVolume(AudioManager.STREAM_MUSIC) / max.toFloat()
    }

    private companion object {
        const val MAX_BRIGHTNESS = 255
    }
}
