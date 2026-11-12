package com.zhijing.terminal.ui.screens

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.zhijing.core.server.ServerHealthProbe
import com.zhijing.core.server.ServerHealthResult
import com.zhijing.core.server.ServerUrls
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.kiosk.MaintenancePin

/**
 * 服务器设置页的状态（PIN 闸、地址输入、测试 / 保存 / 恢复默认）。
 * [pinStore] 复用维护密码；没配置时首次进入现场设置 4–6 位（SHA-256 本地存储，不存原文）。
 * [applyAddress] 保存（宿主做：写覆盖地址；已激活设备清旧凭据回设备码页），null=成功。
 * [restoreDefaultAddress] 恢复默认（宿主做：先测构建默认地址再清覆盖地址），null=成功。
 * [onSaved] 保存成功后的收尾（关页；已激活设备由宿主清旧凭据回设备码页）。
 */
class ServerSettingsState(
    val pinStore: MaintenancePin,
    private val probe: ServerHealthProbe,
    private val applyAddress: suspend (String) -> String?,
    private val restoreDefaultAddress: suspend () -> String?,
    private val onSaved: () -> Unit,
) {
    var pin by mutableStateOf("")
        private set
    var unlocked by mutableStateOf(false)
        private set
    var wrongPin by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var status by mutableStateOf<Pair<String, LineTone>?>(null)
        private set

    val pinConfigured: Boolean get() = pinStore.isConfigured

    fun onDigit(d: Char) {
        if (pin.length < 6) pin += d
    }

    fun onDelete() {
        pin = pin.dropLast(1)
    }

    fun onUnlock() {
        if (pinStore.verify(pin)) unlocked = true else wrongPin = true
        pin = ""
    }

    fun close() {
        pin = ""
        wrongPin = false
        unlocked = false
        status = null
    }

    private fun badAddress() = "地址不对：填域名或 IP 就行，例如 zhijing.example.com 或 10.0.0.5"

    /** 测试连接：先整理地址，再请求 `<地址>/healthz`；不保存 */
    suspend fun test(address: String) {
        busy = true
        status = when (val url = ServerUrls.complete(address)) {
            null -> badAddress() to LineTone.DANGER
            else -> when (val r = probe.check(url)) {
                is ServerHealthResult.Fail -> r.reason to LineTone.DANGER
                ServerHealthResult.Ok -> "连接成功，这是知径服务器" to LineTone.POSITIVE
            }
        }
        busy = false
    }

    /** 保存：先通过 `<地址>/healthz` 再写覆盖地址；成功后回调 [onSaved]（宿主关页） */
    suspend fun save(address: String) {
        busy = true
        status = when (val url = ServerUrls.complete(address)) {
            null -> badAddress() to LineTone.DANGER
            else -> when (val r = probe.check(url)) {
                is ServerHealthResult.Fail -> r.reason to LineTone.DANGER
                ServerHealthResult.Ok -> applyAddress(url)?.let { it to LineTone.DANGER } ?: ("已保存" to LineTone.POSITIVE)
            }
        }
        busy = false
        if (status?.second == LineTone.POSITIVE) onSaved()
    }

    /** 恢复默认：先测构建默认地址再清覆盖地址 */
    suspend fun restoreDefault() {
        busy = true
        status = restoreDefaultAddress()?.let { it to LineTone.DANGER } ?: ("已恢复默认地址" to LineTone.POSITIVE)
        busy = false
    }
}
