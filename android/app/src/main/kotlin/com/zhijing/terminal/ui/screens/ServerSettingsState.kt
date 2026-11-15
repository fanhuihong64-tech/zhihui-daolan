package com.zhijing.terminal.ui.screens

import androidx.annotation.StringRes
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.zhijing.core.server.DiscoveryProgress
import com.zhijing.core.server.FoundServer
import com.zhijing.core.server.LanDiscovery
import com.zhijing.core.server.ServerHealthProbe
import com.zhijing.core.server.ServerHealthResult
import com.zhijing.core.server.ServerUrls
import com.zhijing.terminal.R
import com.zhijing.terminal.ui.components.LineTone
import com.zhijing.terminal.kiosk.MaintenancePin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * 状态栏提示。[Res] 是本页固定文案（只存资源 id，由界面用 stringResource 取）；
 * [Reason] 是 core 健康检查给的大白话原因（core 是纯 Kotlin，不依赖 Android 资源）。
 */
sealed interface SettingsNotice {
    data class Res(@StringRes val id: Int) : SettingsNotice
    data class Reason(val text: String) : SettingsNotice
}

/** 自动发现的界面状态：结果随到随显示，[Done] 是这一轮的终点（可能一台都没有）。 */
sealed interface DiscoveryView {
    data object Idle : DiscoveryView
    data class Searching(val results: List<FoundServer>) : DiscoveryView
    data class Done(val results: List<FoundServer>) : DiscoveryView
}

/**
 * 服务器设置页的状态（PIN 闸、地址输入、测试 / 保存 / 恢复默认）。
 * [pinStore] 复用维护密码；没配置时首次进入现场设置 4–6 位（SHA-256 本地存储，不存原文）。
 * [applyAddress] 保存（宿主做：写覆盖地址；已激活设备清旧凭据回设备码页），null=成功。
 * [restoreDefaultAddress] 恢复默认（宿主做：先测构建默认地址再清覆盖地址），null=成功。
 * [onSaved] 保存成功后的收尾（关页；已激活设备由宿主清旧凭据回设备码页）。
 * [finder] 局域网自动发现（没配地址时进页就用它找；null 表示这台终端不做发现）。
 */
class ServerSettingsState(
    val pinStore: MaintenancePin,
    private val probe: ServerHealthProbe,
    private val applyAddress: suspend (String) -> SettingsNotice?,
    private val restoreDefaultAddress: suspend () -> SettingsNotice?,
    private val onSaved: () -> Unit,
    private val finder: LanDiscovery? = null,
) {
    var pin by mutableStateOf("")
        private set
    var unlocked by mutableStateOf(false)
        private set
    var wrongPin by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var status by mutableStateOf<Pair<SettingsNotice, LineTone>?>(null)
        private set
    var discovery by mutableStateOf<DiscoveryView>(DiscoveryView.Idle)
        private set

    private var discoveryJob: Job? = null

    val pinConfigured: Boolean get() = pinStore.isConfigured

    /** 这台终端能不能自动发现（没有发现器时界面不出现查找视图） */
    val canDiscover: Boolean get() = finder != null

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
        cancelDiscovery()
        discovery = DiscoveryView.Idle
    }

    /**
     * 局域网自动发现：扫一轮，结果随到随显示；再调一次会取消上一轮。
     * 收集跑在页面的 [scope] 上，离开页面时 [cancelDiscovery] 会把探测一起停掉。
     */
    fun startDiscovery(scope: CoroutineScope) {
        val lan = finder ?: return
        discoveryJob?.cancel()
        discoveryJob = scope.launch {
            discovery = DiscoveryView.Searching(emptyList())
            lan.discover().collect { progress ->
                discovery = when (progress) {
                    is DiscoveryProgress.Searching -> DiscoveryView.Searching(progress.results)
                    is DiscoveryProgress.Done -> DiscoveryView.Done(progress.results)
                }
            }
        }
    }

    fun cancelDiscovery() {
        discoveryJob?.cancel()
        discoveryJob = null
    }

    private val badAddress = SettingsNotice.Res(R.string.ss_bad_address)

    private fun fail(reason: String) = SettingsNotice.Reason(reason)

    /** 测试连接：先整理地址，再请求 `<地址>/healthz`；不保存 */
    suspend fun test(address: String) {
        busy = true
        status = when (val url = ServerUrls.complete(address)) {
            null -> badAddress to LineTone.DANGER
            else -> when (val r = probe.check(url)) {
                is ServerHealthResult.Fail -> fail(r.reason) to LineTone.DANGER
                ServerHealthResult.Ok -> SettingsNotice.Res(R.string.ss_test_ok) to LineTone.POSITIVE
            }
        }
        busy = false
    }

    /** 保存：先通过 `<地址>/healthz` 再写覆盖地址；成功后回调 [onSaved]（宿主关页） */
    suspend fun save(address: String) {
        busy = true
        status = when (val url = ServerUrls.complete(address)) {
            null -> badAddress to LineTone.DANGER
            else -> when (val r = probe.check(url)) {
                is ServerHealthResult.Fail -> fail(r.reason) to LineTone.DANGER
                ServerHealthResult.Ok -> applyAddress(url)?.let { it to LineTone.DANGER }
                    ?: (SettingsNotice.Res(R.string.ss_saved) to LineTone.POSITIVE)
            }
        }
        busy = false
        if (status?.second == LineTone.POSITIVE) onSaved()
    }

    /** 恢复默认：先测构建默认地址再清覆盖地址 */
    suspend fun restoreDefault() {
        busy = true
        status = restoreDefaultAddress()?.let { it to LineTone.DANGER }
            ?: (SettingsNotice.Res(R.string.ss_restored) to LineTone.POSITIVE)
        busy = false
    }
}
