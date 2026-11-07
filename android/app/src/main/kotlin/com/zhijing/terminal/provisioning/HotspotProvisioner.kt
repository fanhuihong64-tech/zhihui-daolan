package com.zhijing.terminal.provisioning

import android.annotation.SuppressLint
import android.content.Context
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.zhijing.core.server.NetConfig
import com.zhijing.core.server.NetConfigParser
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket

sealed interface HotspotState {
    data object Idle : HotspotState
    data object Starting : HotspotState

    /** 热点已开：[wifiQr] 给手机连热点，[pageUrl] 是配网页 */
    data class Ready(val ssid: String, val wifiQr: String, val pageUrl: String) : HotspotState
    data class Failed(val reason: String) : HotspotState
    data class Submitted(val ssid: String?) : HotspotState
}

/**
 * 扫码配网（终端体验设计 §3.1：终端不打字）：终端开本地热点（LocalOnlyHotspot，随机名称与密码），起一个只在热点内网可达的配网页；
 * 手机扫第一个码连上热点，扫第二个码打开配网页填 Wi‑Fi 密码，提交后终端关热点并连接。
 * 限制：Android 9–12 需要定位权限且系统定位开着，13+ 需要附近 Wi‑Fi 设备权限（Device Owner 自动授予）；部分单天线主板开热点时不能同时连 Wi‑Fi。
 */
class HotspotProvisioner(
    private val context: Context,
    private val scope: CoroutineScope,
    private val knownSsids: () -> List<String>,
    private val onSubmit: suspend (NetConfig) -> Unit,
) {
    private val wifi = context.applicationContext.getSystemService(WifiManager::class.java)
    private val _state = MutableStateFlow<HotspotState>(HotspotState.Idle)
    val state: StateFlow<HotspotState> = _state.asStateFlow()

    private var reservation: WifiManager.LocalOnlyHotspotReservation? = null
    private var server: ServerSocket? = null
    private var serverJob: Job? = null

    @SuppressLint("MissingPermission")
    fun start() {
        if (_state.value is HotspotState.Starting || _state.value is HotspotState.Ready) return
        _state.value = HotspotState.Starting
        try {
            wifi.startLocalOnlyHotspot(
                object : WifiManager.LocalOnlyHotspotCallback() {
                    override fun onStarted(res: WifiManager.LocalOnlyHotspotReservation) {
                        reservation = res
                        val (ssid, pass) = credentialsOf(res)
                        if (ssid == null) {
                            stop()
                            _state.value = HotspotState.Failed("系统没有给出热点名称")
                            return
                        }
                        startServer(ssid, pass)
                    }

                    override fun onFailed(reason: Int) {
                        _state.value = HotspotState.Failed(
                            when (reason) {
                                WifiManager.LocalOnlyHotspotCallback.ERROR_INCOMPATIBLE_MODE -> "终端正在共享网络，不能再开配网热点"
                                WifiManager.LocalOnlyHotspotCallback.ERROR_TETHERING_DISALLOWED -> "系统禁止开热点"
                                WifiManager.LocalOnlyHotspotCallback.ERROR_NO_CHANNEL -> "没有可用的无线信道"
                                else -> "开热点失败（$reason）"
                            },
                        )
                    }

                    override fun onStopped() {
                        if (_state.value is HotspotState.Ready) _state.value = HotspotState.Idle
                    }
                },
                Handler(Looper.getMainLooper()),
            )
        } catch (e: SecurityException) {
            _state.value = HotspotState.Failed("缺少开热点的权限（定位 / 附近 Wi‑Fi 设备），或系统定位没有打开")
        } catch (e: IllegalStateException) {
            _state.value = HotspotState.Failed("热点已在使用")
        }
    }

    fun stop() {
        serverJob?.cancel()
        runCatching { server?.close() }
        server = null
        runCatching { reservation?.close() }
        reservation = null
        if (_state.value !is HotspotState.Submitted && _state.value !is HotspotState.Failed) _state.value = HotspotState.Idle
    }

    @Suppress("DEPRECATION")
    private fun credentialsOf(res: WifiManager.LocalOnlyHotspotReservation): Pair<String?, String?> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val c = res.softApConfiguration
            val ssid = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) c.wifiSsid?.toString()?.trim('"') else c.ssid
            ssid to c.passphrase
        } else {
            val c = res.wifiConfiguration
            c?.SSID?.trim('"') to c?.preSharedKey?.trim('"')
        }

    private fun startServer(ssid: String, pass: String?) {
        val socket = runCatching { ServerSocket(PORT) }.getOrElse {
            stop()
            _state.value = HotspotState.Failed("配网页启动失败")
            return
        }
        server = socket
        val ip = hotspotAddress() ?: FALLBACK_IP
        val wifiQr = if (pass.isNullOrEmpty()) "WIFI:T:nopass;S:${qrEsc(ssid)};;" else "WIFI:T:WPA;S:${qrEsc(ssid)};P:${qrEsc(pass)};;"
        _state.value = HotspotState.Ready(ssid, wifiQr, "http://$ip:$PORT/")
        serverJob = scope.launch(Dispatchers.IO) {
            while (isActive && !socket.isClosed) {
                val client = runCatching { socket.accept() }.getOrNull() ?: break
                runCatching { handle(client) }
                runCatching { client.close() }
            }
        }
    }

    private suspend fun handle(client: Socket) {
        client.soTimeout = 10_000
        val reader = BufferedReader(InputStreamReader(client.getInputStream(), Charsets.UTF_8))
        val requestLine = reader.readLine() ?: return
        var length = 0
        while (true) {
            val line = reader.readLine() ?: break
            if (line.isEmpty()) break
            if (line.startsWith("Content-Length:", ignoreCase = true)) length = line.substringAfter(':').trim().toIntOrNull() ?: 0
        }
        val (method, path) = requestLine.split(' ').let { (it.getOrNull(0) ?: "") to (it.getOrNull(1) ?: "/") }
        if (method == "POST" && path.startsWith("/submit")) {
            val buf = CharArray(length.coerceIn(0, 4096))
            var read = 0
            while (read < buf.size) {
                val n = reader.read(buf, read, buf.size - read)
                if (n < 0) break
                read += n
            }
            val form = ProvisionPage.parseForm(String(buf, 0, read))
            val parsed = NetConfigParser.parse(ProvisionPage.toNetJson(form))
            val config = parsed.getOrNull()
            if (config == null) {
                respond(client, ProvisionPage.form(knownSsids(), parsed.exceptionOrNull()?.message ?: "填写有误"))
                return
            }
            respond(client, ProvisionPage.done(config.wifi?.ssid ?: "原网络"))
            _state.value = HotspotState.Submitted(config.wifi?.ssid)
            // 先把配置交出去再关热点（stop 会取消本协程）
            scope.launch { onSubmit(config) }
            stop()
        } else {
            respond(client, ProvisionPage.form(knownSsids()))
        }
    }

    private fun respond(client: Socket, html: String) {
        val body = html.toByteArray(Charsets.UTF_8)
        val head = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${body.size}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
        client.getOutputStream().apply {
            write(head.toByteArray(Charsets.US_ASCII))
            write(body)
            flush()
        }
    }

    /** 热点网卡的 IPv4（各家命名不同：ap0 / swlan0 / wlan1 …） */
    private fun hotspotAddress(): String? = runCatching {
        NetworkInterface.getNetworkInterfaces().toList()
            .filter { it.isUp && !it.isLoopback && (it.name.startsWith("ap") || it.name.startsWith("swlan") || it.name == "wlan1" || it.name.startsWith("softap")) }
            .flatMap { it.inetAddresses.toList() }
            .firstOrNull { it is Inet4Address }?.hostAddress
    }.getOrNull()

    private fun qrEsc(s: String) = s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace(":", "\\:").replace("\"", "\\\"")

    companion object {
        const val PORT = 8899
        const val FALLBACK_IP = "192.168.43.1"
    }
}
