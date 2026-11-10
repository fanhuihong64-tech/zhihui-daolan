package com.zhijing.terminal.device

import android.content.Context
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import com.zhijing.hal.DisplayAudioController

/** 本地配置变化的判定（纯逻辑，单测覆盖）：与上次上报值不同才算变；读不到（null）的一侧不参与判定 */
object ConfigChange {
    /** 浮点容差：音量 / 亮度都是 0..1 的比例，系统步进远大于这个值 */
    const val EPSILON = 0.001f

    fun changed(last: Float?, now: Float?, epsilon: Float = EPSILON): Boolean {
        if (last == null || now == null) return false
        return kotlin.math.abs(now - last) > epsilon
    }
}

/**
 * 本地配置变更监听（第七件·11）：物理音量键、系统设置、时段音量都会改系统媒体音量 / 系统亮度，
 * 它们最终都落到 Settings.System。盯住系统设置的变化，音量或亮度与上次上报值不同就回调一次
 * （调用方随即补发心跳，把实际值送上去对账）；别的值变了不理会。
 * 本机自己执行远程指令改的音量 / 亮度也会触发一次补发——无妨，服务端正好立刻拿到实际值。
 */
class ConfigWatch(
    private val context: Context,
    private val displayAudio: DisplayAudioController,
    private val onChanged: () -> Unit,
) {
    private var lastVolume: Float? = null
    private var lastBrightness: Float? = null

    private val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
        override fun onChange(selfChange: Boolean) = check()
    }

    fun start() {
        lastVolume = displayAudio.volume()
        lastBrightness = currentBrightness()
        context.contentResolver.registerContentObserver(Settings.System.CONTENT_URI, true, observer)
    }

    fun stop() {
        runCatching { context.contentResolver.unregisterContentObserver(observer) }
    }

    /** 当前亮度：导览窗口亮度优先（窗口亮度生效时系统值不是实际值），没设窗口亮度时读系统值 */
    private fun currentBrightness(): Float? = ScreenControl.windowBrightness.value ?: displayAudio.brightness()

    private fun check() {
        val volume = displayAudio.volume()
        val brightness = currentBrightness()
        if (ConfigChange.changed(lastVolume, volume) || ConfigChange.changed(lastBrightness, brightness)) {
            lastVolume = volume
            lastBrightness = brightness
            onChanged()
        }
    }
}
