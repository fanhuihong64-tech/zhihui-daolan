package com.zhijing.terminal.device

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.PowerManager
import android.os.StatFs
import android.os.SystemClock
import androidx.core.content.ContextCompat
import com.zhijing.core.gateway.Telemetry
import com.zhijing.core.generated.protocol.DeviceCapabilities
import com.zhijing.core.generated.protocol.DeviceHeartbeatPayload
import com.zhijing.core.generated.protocol.DeviceNetwork
import com.zhijing.core.generated.protocol.DeviceNetworkType
import com.zhijing.hal.DisplayAudioController
import com.zhijing.hal.NetworkStatus
import com.zhijing.hal.Transport
import com.zhijing.terminal.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.roundToLong

/**
 * 心跳里的健康指标（docs/M1-实施计划.md §3.5、§3.7）：存储、内存、温度、音量、亮度、亮屏、网络、时钟偏差、开机时长。
 * 重启次数由服务端按 uptime 回绕计算（规则「1 小时内重启 ≥ 3 次」），终端如实上报 uptime；CPU 占用在 Android 8+ 读不到，报 null。
 */
class AndroidTelemetry(
    private val context: Context,
    private val displayAudio: DisplayAudioController,
    private val network: () -> NetworkStatus,
    private val contentVersion: () -> String? = { null },
    /** 设备能力（[com.zhijing.terminal.assist.CapabilityMonitor]）；还没测完为 null，不带 */
    private val capabilities: () -> DeviceCapabilities? = { null },
) : Telemetry {
    override suspend fun heartbeat(seq: Long, clockSkewMs: Long?): DeviceHeartbeatPayload = withContext(Dispatchers.IO) {
        val stat = runCatching { StatFs(context.filesDir.path) }.getOrNull()
        val mem = ActivityManager.MemoryInfo().also { context.getSystemService(ActivityManager::class.java).getMemoryInfo(it) }
        val net = network()
        val interactive = context.getSystemService(PowerManager::class.java).isInteractive
        DeviceHeartbeatPayload(
            seq = seq,
            uptimeSeconds = SystemClock.elapsedRealtime() / 1000,
            network = DeviceNetwork(type = net.transport.toProtocol(), signal = null, ip = net.ipv4),
            storageTotalMb = stat?.let { it.totalBytes / MB },
            storageFreeMb = stat?.let { it.availableBytes / MB },
            memoryTotalMb = mem.totalMem / MB,
            memoryFreeMb = mem.availMem / MB,
            cpuPercent = null,
            temperatureC = temperatureC(),
            volume = (displayAudio.volume() * 100).roundToLong(),
            brightness = (ScreenControl.windowBrightness.value ?: displayAudio.brightness())?.let { (it * 100).roundToLong() },
            screenOn = interactive && !ScreenControl.screenOff.value,
            appVersion = BuildConfig.VERSION_NAME,
            contentVersion = runCatching { contentVersion() }.getOrNull()?.take(64),
            clockSkewMs = clockSkewMs,
            capabilities = capabilities(),
        )
    }

    /** 主板温度：取 thermal_zone 里最高的合理读数；读不到再看电池温度；都没有为 null。 */
    private fun temperatureC(): Double? {
        val zones = File("/sys/class/thermal").listFiles { f -> f.name.startsWith("thermal_zone") }.orEmpty()
        val readings = zones.mapNotNull { z ->
            runCatching { File(z, "temp").readText().trim().toDouble() }.getOrNull()
                ?.let { if (it > 1000) it / 1000 else it }
                ?.takeIf { it in 1.0..150.0 }
        }
        readings.maxOrNull()?.let { return it }
        val battery = ContextCompat.registerReceiver(
            context,
            null,
            IntentFilter(Intent.ACTION_BATTERY_CHANGED),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        val tenths = battery?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE) ?: Int.MIN_VALUE
        return if (tenths == Int.MIN_VALUE || tenths <= 0) null else tenths / 10.0
    }

    private fun Transport.toProtocol(): DeviceNetworkType = when (this) {
        Transport.WIFI -> DeviceNetworkType.WIFI
        Transport.ETHERNET -> DeviceNetworkType.ETHERNET
        Transport.CELLULAR -> DeviceNetworkType.CELLULAR
        Transport.NONE, Transport.OTHER -> DeviceNetworkType.UNKNOWN
    }

    private companion object {
        const val MB = 1024L * 1024L
    }
}
