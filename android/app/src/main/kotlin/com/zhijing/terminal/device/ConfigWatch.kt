package com.zhijing.terminal.device

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.zhijing.hal.DisplayAudioController

/** 本地配置变化的判定（纯逻辑，单测覆盖）：与上次上报值不同才算变；读不到（null）的一侧不参与判定 */
object ConfigChange {
    /** 浮点容差：音量 / 亮度都是 0..1 的比例，系统步进远大于这个值 */
    const val EPSILON = 0.001f

    fun changed(last: Float?, now: Float?, epsilon: Float = EPSILON): Boolean {
        if (last == null || now == null) return false
        return kotlin.math.abs(now - last) > epsilon
    }

    /**
     * 一次检查要不要上报（返工 R8）：[last] 为 null 表示还没有上报过基线——必报一次，哪怕这次
     * 读到的值也是 null。否则首次读不到值会让基线永远是 null、之后 [changed] 对 null 一侧恒判
     * 「没变」，服务端一直缺这台机器的对账起点。有基线后回到 [changed] 口径（这次读不到不误报）。
     */
    fun shouldReport(last: Float?, now: Float?, epsilon: Float = EPSILON): Boolean {
        if (last == null) return true
        return changed(last, now, epsilon)
    }
}

/**
 * 本地配置变更监听（第七件·11）：物理音量键、系统设置、时段音量都会改系统媒体音量 / 系统亮度，
 * 变化最终落到两个信号源上（返工 R8，两路都盯）：
 * - Settings.System 的 ContentObserver（亮度、部分机型的音量写这里）；
 * - AudioManager 的音量广播（音量流变化 / 静音切换只发广播、不一定写 Settings.System）。
 * 任一路触发就重读实际值，与上次上报值不同才回调（调用方随即补发心跳对账）；启动时先做一次
 * 检查建立基线——首次读到 null 也报（[ConfigChange.shouldReport]），免得服务端一直没基线。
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

    private val volumeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = check()
    }

    fun start() {
        context.contentResolver.registerContentObserver(Settings.System.CONTENT_URI, true, observer)
        runCatching {
            val filter = IntentFilter().apply {
                // 这两个广播动作在公开 SDK 里没有常量（AudioManager 里是隐藏 API），只能写字符串原值
                addAction("android.media.VOLUME_CHANGED_ACTION")
                addAction("android.media.STREAM_MUTE_CHANGED_ACTION")
            }
            ContextCompat.registerReceiver(context, volumeReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        }
        // 首报基线：last 还是 null，shouldReport 恒真，这次检查必回调一次（读到 null 也报）
        check()
    }

    fun stop() {
        runCatching { context.contentResolver.unregisterContentObserver(observer) }
        runCatching { context.unregisterReceiver(volumeReceiver) }
    }

    /** 当前亮度：导览窗口亮度优先（窗口亮度生效时系统值不是实际值），没设窗口亮度时读系统值 */
    private fun currentBrightness(): Float? = ScreenControl.windowBrightness.value ?: displayAudio.brightness()

    private fun check() {
        val volume = displayAudio.volume()
        val brightness = currentBrightness()
        if (ConfigChange.shouldReport(lastVolume, volume) || ConfigChange.shouldReport(lastBrightness, brightness)) {
            // 只用读到的值刷新基线：这次没读到的（null）保持原基线，别把好基线冲掉、
            // 也别让「读不到」冒充基线（下次检查会按 shouldReport 再报，直到读到真值）
            if (volume != null) lastVolume = volume
            if (brightness != null) lastBrightness = brightness
            onChanged()
        }
    }
}
