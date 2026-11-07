package com.zhijing.terminal.provisioning

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.net.wifi.WifiConfiguration
import android.net.wifi.WifiManager
import android.net.wifi.WifiNetworkSuggestion
import android.os.Build
import androidx.core.content.ContextCompat
import com.zhijing.core.server.WifiCredentials
import com.zhijing.core.server.WifiSecurity
import com.zhijing.terminal.kiosk.KioskPolicy

/** 扫描到的 Wi‑Fi */
data class WifiNetwork(val ssid: String, val level: Int, val secured: Boolean)

sealed interface WifiConnectResult {
    /** 已交给系统连接（Device Owner 或 Android 9 直接配置），连上后网络回调会自动进入下一步 */
    data object Connecting : WifiConnectResult

    /** Android 10+ 普通安装：只能提交「网络建议」，系统在通知栏询问是否允许 */
    data object NeedsApproval : WifiConnectResult

    data class Failed(val reason: String) : WifiConnectResult
}

/**
 * Wi‑Fi 直连。限制写清楚：
 * - Android 9（API 28）：普通应用可用 addNetwork 直接配置并连接。
 * - Android 10+：普通应用的 addNetwork 一律失败，只能用 WifiNetworkSuggestion（系统通知里由人确认，确认前不连）或打开系统 Wi‑Fi 面板；
 *   Device Owner 不受此限，仍可 addNetwork 直接连接 —— 这是终端的正式装机方式。
 * - 扫描列表需要定位权限（10–12）或附近 Wi‑Fi 设备权限（13+），Device Owner 下自动授予。
 */
class WifiConnector(private val context: Context) {
    private val wifi: WifiManager = context.applicationContext.getSystemService(WifiManager::class.java)

    val canConfigureDirectly: Boolean
        get() = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || KioskPolicy.isDeviceOwner(context)

    fun scanPermissionGranted(): Boolean {
        val fine = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val nearby = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.NEARBY_WIFI_DEVICES) == PackageManager.PERMISSION_GRANTED
        return fine || nearby
    }

    /** 触发一次扫描（系统节流时沿用上次结果） */
    @Suppress("DEPRECATION")
    fun requestScan() {
        runCatching { wifi.startScan() }
    }

    @SuppressLint("MissingPermission")
    fun results(): List<WifiNetwork> {
        if (!scanPermissionGranted()) return emptyList()
        val raw = runCatching { wifi.scanResults }.getOrNull().orEmpty()
        return raw.mapNotNull { r ->
            @Suppress("DEPRECATION")
            val ssid = r.SSID?.trim().orEmpty()
            if (ssid.isEmpty()) return@mapNotNull null
            val caps = r.capabilities.orEmpty()
            WifiNetwork(ssid, levelOf(r.level), caps.contains("WPA") || caps.contains("SAE") || caps.contains("WEP") || caps.contains("PSK"))
        }.groupBy { it.ssid }.map { (_, same) -> same.maxBy { it.level } }.sortedByDescending { it.level }
    }

    private fun levelOf(rssi: Int): Int = when {
        rssi >= -55 -> 4
        rssi >= -66 -> 3
        rssi >= -77 -> 2
        rssi >= -88 -> 1
        else -> 0
    }

    fun connect(creds: WifiCredentials): WifiConnectResult =
        if (canConfigureDirectly) connectDirect(creds) else suggest(creds)

    @Suppress("DEPRECATION")
    @SuppressLint("MissingPermission")
    private fun connectDirect(creds: WifiCredentials): WifiConnectResult = runCatching {
        if (!wifi.isWifiEnabled) wifi.setWifiEnabled(true)
        val config = WifiConfiguration().apply {
            SSID = "\"${creds.ssid}\""
            hiddenSSID = creds.hidden
            when (creds.security) {
                WifiSecurity.OPEN -> allowedKeyManagement.set(WifiConfiguration.KeyMgmt.NONE)
                WifiSecurity.WPA2 -> preSharedKey = "\"${creds.password}\""
                WifiSecurity.WPA3 -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) setSecurityParams(WifiConfiguration.SECURITY_TYPE_SAE)
                    preSharedKey = "\"${creds.password}\""
                }
            }
        }
        val id = wifi.addNetwork(config)
        if (id == -1) return@runCatching WifiConnectResult.Failed("系统拒绝添加这个 Wi‑Fi")
        wifi.disconnect()
        if (wifi.enableNetwork(id, true)) WifiConnectResult.Connecting else WifiConnectResult.Failed("系统没有开始连接")
    }.getOrElse { WifiConnectResult.Failed("配置 Wi‑Fi 失败：${it.javaClass.simpleName}") }

    private fun suggest(creds: WifiCredentials): WifiConnectResult {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return WifiConnectResult.Failed("系统版本不支持网络建议")
        return runCatching {
            val builder = WifiNetworkSuggestion.Builder().setSsid(creds.ssid).setIsHiddenSsid(creds.hidden)
            when (creds.security) {
                WifiSecurity.OPEN -> Unit
                WifiSecurity.WPA2 -> builder.setWpa2Passphrase(creds.password)
                WifiSecurity.WPA3 -> builder.setWpa3Passphrase(creds.password)
            }
            val status = wifi.addNetworkSuggestions(listOf(builder.build()))
            if (status == WifiManager.STATUS_NETWORK_SUGGESTIONS_SUCCESS || status == WifiManager.STATUS_NETWORK_SUGGESTIONS_ERROR_ADD_DUPLICATE) {
                WifiConnectResult.NeedsApproval
            } else {
                WifiConnectResult.Failed("系统拒绝了网络建议（代码 $status）")
            }
        }.getOrElse { WifiConnectResult.Failed("提交网络建议失败：${it.javaClass.simpleName}") }
    }
}
