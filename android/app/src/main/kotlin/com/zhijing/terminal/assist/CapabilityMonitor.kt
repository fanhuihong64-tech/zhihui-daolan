package com.zhijing.terminal.assist

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.camera2.CameraManager
import android.hardware.usb.UsbManager
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.zhijing.core.assist.CapabilityDetector
import com.zhijing.core.generated.protocol.DeviceCapabilities
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import timber.log.Timber
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 设备能力监测：启动时测一次；USB 插拔（系统广播）、音频设备增减、摄像头可用性变化时延迟 [SETTLE_MS] 再测
 * （USB 摄像头插上后 Camera2 / 音频要过一会儿才枚举出来，连发的事件合并成一次）。
 * 结果放 [current]，心跳与注册带上；变化时写日志。
 */
class CapabilityMonitor(
    private val context: Context,
    private val scope: CoroutineScope,
    private val probe: AndroidCapabilityProbe = AndroidCapabilityProbe(context),
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val _current = MutableStateFlow<DeviceCapabilities?>(null)
    val current: StateFlow<DeviceCapabilities?> = _current.asStateFlow()

    private val started = AtomicBoolean(false)
    private val main = Handler(Looper.getMainLooper())

    @Volatile
    private var pending: Job? = null

    private val usbReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = detectSoon()
    }

    private val audioCallback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) = detectSoon()
        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) = detectSoon()
    }

    private val cameraCallback = object : CameraManager.AvailabilityCallback() {
        override fun onCameraAvailable(cameraId: String) = detectSoon()
        override fun onCameraUnavailable(cameraId: String) = Unit // 被占用也会回调，不当作拔出
    }

    fun start() {
        if (!started.compareAndSet(false, true)) return
        runCatching {
            val filter = IntentFilter().apply {
                addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
                addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
            }
            ContextCompat.registerReceiver(context, usbReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        }.onFailure { Timber.tag(TAG).w("USB 插拔广播注册失败：${it.javaClass.simpleName}") }
        runCatching { context.getSystemService(AudioManager::class.java)?.registerAudioDeviceCallback(audioCallback, main) }
        runCatching { context.getSystemService(CameraManager::class.java)?.registerAvailabilityCallback(cameraCallback, main) }
        detectSoon(0)
    }

    fun stop() {
        if (!started.compareAndSet(true, false)) return
        runCatching { context.unregisterReceiver(usbReceiver) }
        runCatching { context.getSystemService(AudioManager::class.java)?.unregisterAudioDeviceCallback(audioCallback) }
        runCatching { context.getSystemService(CameraManager::class.java)?.unregisterAvailabilityCallback(cameraCallback) }
        pending?.cancel()
    }

    /** 立即重测（维护页或测试用） */
    suspend fun detectNow(): DeviceCapabilities {
        val obs = withContext(Dispatchers.IO) { probe.observe() }
        val next = CapabilityDetector.detect(obs, clock())
        val prev = _current.value
        if (CapabilityDetector.changed(prev, next)) {
            Timber.tag(TAG).i("设备能力：摄像头 ${next.camera}×${next.cameraCount}，麦克风 ${next.microphone}，扬声器 ${next.speaker}，档位 ${next.tier}，板卡 ${next.board.key ?: next.board.soc ?: "未知"}")
        }
        _current.value = next
        return next
    }

    private fun detectSoon(delayMs: Long = SETTLE_MS) {
        pending?.cancel()
        pending = scope.launch {
            delay(delayMs)
            runCatching { detectNow() }.onFailure { Timber.tag(TAG).w("设备能力检测失败：${it.javaClass.simpleName}") }
        }
    }

    companion object {
        const val SETTLE_MS = 1_500L
        private const val TAG = "Capability"
    }
}
