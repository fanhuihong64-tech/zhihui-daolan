package com.zhijing.core.server

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.net.URI

/** 服务器地址从哪来。 */
enum class ServerSource { BUILD, USB, QR, MANUAL, NONE }

data class ServerConfig(val apiBase: String?, val source: ServerSource)

object ServerUrls {
    /** 服务器地址里没写端口时补的默认端口 */
    const val DEFAULT_PORT = 8443

    /** 主机是不是私网（本机回环、内网 IPv4、localhost）；没写协议的地址用它决定默认协议 */
    fun isPrivateHost(host: String): Boolean {
        val h = host.trim().lowercase()
        if (h == "localhost" || h == "::1" || h.startsWith("127.")) return true
        val m = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$").matchEntire(h) ?: return false
        val octets = m.groupValues.drop(1).map { it.toInt() }
        if (octets.any { it > 255 }) return false
        val (a, b) = octets
        return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && b in 16..31)
    }

    /**
     * 「服务器设置」页的地址整理（放宽输入，收严结果）：
     * - 没写协议：私网 IP 补 http，其余补 https；
     * - 没写端口：补 [DEFAULT_PORT]；
     * - 去掉首尾空格、结尾斜杠与误粘的 `/v1` 等路径；
     * - 公网地址必须是 https（http 只允许私网，局域网私有化部署用）。
     * 返回 null 表示地址不合法。
     */
    fun complete(raw: String?): String? {
        val trimmed = raw?.trim().takeUnless { it.isNullOrEmpty() } ?: return null
        // 显式带了别的协议头（ftp://、ws:// 等）不收
        val schemeEnd = trimmed.indexOf("://")
        if (schemeEnd > 0 && trimmed.substring(0, schemeEnd).lowercase() !in setOf("http", "https")) return null
        val withScheme = when {
            trimmed.startsWith("http://", true) || trimmed.startsWith("https://", true) -> trimmed
            else -> {
                // 没写协议：看斜杠或端口前的主机部分（IPv6 字面量带方括号）
                val authority = trimmed.substringBefore('/')
                val host = if (authority.startsWith("[")) authority.substringBefore(']').removePrefix("[") else authority.substringBefore(':')
                (if (isPrivateHost(host)) "http" else "https") + "://" + trimmed
            }
        }
        val uri = runCatching { URI(withScheme) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase()?.takeIf { it == "http" || it == "https" } ?: return null
        val host = uri.host?.lowercase()?.takeIf { it.isNotBlank() } ?: return null
        if (uri.userInfo != null) return null
        if (scheme == "http" && !isPrivateHost(host)) return null
        val port = if (uri.port != -1) uri.port else DEFAULT_PORT
        if (port !in 1..65535) return null
        return "$scheme://$host:$port"
    }

    /** 只接受 http / https 的绝对地址；去掉结尾的 `/` 与 `/v1` */
    fun normalize(raw: String?): String? {
        val trimmed = raw?.trim()?.trimEnd('/')?.removeSuffix("/v1")?.trimEnd('/') ?: return null
        if (trimmed.isEmpty()) return null
        val uri = runCatching { URI(trimmed) }.getOrNull() ?: return null
        if (uri.scheme !in setOf("http", "https") || uri.host.isNullOrBlank()) return null
        return trimmed
    }

    /** 网关地址：服务端明确给了就用它；否则 api 同域 `/v1/device/connect`（http→ws，https→wss） */
    fun gateway(apiBase: String, explicit: String?): String {
        explicit?.trim()?.takeIf { it.isNotEmpty() }?.let { return it }
        val ws = when {
            apiBase.startsWith("https://") -> "wss://" + apiBase.removePrefix("https://")
            apiBase.startsWith("http://") -> "ws://" + apiBase.removePrefix("http://")
            else -> apiBase
        }
        return ws.trimEnd('/') + "/v1/device/connect"
    }
}

/** 服务器地址：构建时默认，可被 U 盘 / 扫码配网覆盖并持久化。[current] 供同步读取（HTTP 层每次请求取一次）。 */
class ServerConfigStore(private val store: DataStore<Preferences>, private val buildDefault: String?) {
    @Volatile
    var current: ServerConfig = initial()
        private set

    private fun initial(): ServerConfig {
        val base = ServerUrls.normalize(buildDefault)
        return ServerConfig(base, if (base != null) ServerSource.BUILD else ServerSource.NONE)
    }

    val config: Flow<ServerConfig> = store.data.map { prefs -> resolve(prefs) }

    private fun resolve(prefs: Preferences): ServerConfig {
        val override = ServerUrls.normalize(prefs[KEY_URL])
        val source = prefs[KEY_SOURCE]?.let { runCatching { ServerSource.valueOf(it) }.getOrNull() }
        return if (override != null) ServerConfig(override, source ?: ServerSource.USB) else initial()
    }

    suspend fun load(): ServerConfig = resolve(store.data.first()).also { current = it }

    /** 写入覆盖地址；地址不合法返回 false */
    suspend fun override(raw: String, source: ServerSource): Boolean {
        val url = ServerUrls.normalize(raw) ?: return false
        store.edit {
            it[KEY_URL] = url
            it[KEY_SOURCE] = source.name
        }
        current = ServerConfig(url, source)
        return true
    }

    /** 恢复默认：清掉覆盖地址，回到构建默认（没有默认地址则回到 NONE） */
    suspend fun clearOverride() {
        store.edit {
            it.remove(KEY_URL)
            it.remove(KEY_SOURCE)
        }
        current = initial()
    }

    companion object {
        const val STORE_NAME = "zj_server"
        private val KEY_URL = stringPreferencesKey("api_base")
        private val KEY_SOURCE = stringPreferencesKey("source")
    }
}

/** Wi‑Fi 加密方式 */
enum class WifiSecurity { OPEN, WPA2, WPA3 }

class WifiCredentials(val ssid: String, val password: String, val security: WifiSecurity, val hidden: Boolean = false) {
    /** 密码不进日志 */
    override fun toString(): String = "WifiCredentials(ssid=$ssid, security=$security, hidden=$hidden)"
}

/** U 盘 / 扫码配网得到的配置 */
class NetConfig(val wifi: WifiCredentials?, val serverUrl: String?)

/**
 * `zhijing-net.json`（U 盘根目录）：
 * ```json
 * { "wifi": { "ssid": "…", "password": "…", "security": "WPA2", "hidden": false }, "server": "https://…" }
 * ```
 * 两项都可省略，但不能都没有；security 省略时有密码按 WPA2、无密码按开放网络。
 */
object NetConfigParser {
    @Serializable
    private data class WifiEntry(val ssid: String? = null, val password: String? = null, val security: String? = null, val hidden: Boolean = false)

    @Serializable
    private data class FileShape(val wifi: WifiEntry? = null, val server: String? = null)

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    fun parse(text: String): Result<NetConfig> = runCatching {
        val shape = json.decodeFromString(FileShape.serializer(), text.removePrefix("\uFEFF"))
        val wifi = shape.wifi?.let { w ->
            val ssid = w.ssid?.trim().orEmpty()
            require(ssid.isNotEmpty() && ssid.toByteArray().size <= 32) { "Wi-Fi 名称为空或超过 32 字节" }
            val password = w.password.orEmpty()
            val security = when (w.security?.trim()?.uppercase()) {
                null, "" -> if (password.isEmpty()) WifiSecurity.OPEN else WifiSecurity.WPA2
                "OPEN", "NONE" -> WifiSecurity.OPEN
                "WPA", "WPA2", "WPA/WPA2", "PSK" -> WifiSecurity.WPA2
                "WPA3", "SAE" -> WifiSecurity.WPA3
                else -> throw IllegalArgumentException("不认识的加密方式 ${w.security}")
            }
            if (security != WifiSecurity.OPEN) require(password.length in 8..63) { "Wi-Fi 密码应为 8–63 位" }
            WifiCredentials(ssid, password, security, w.hidden)
        }
        val server = shape.server?.let { raw -> requireNotNull(ServerUrls.normalize(raw)) { "服务器地址不是 http / https 地址" } }
        require(wifi != null || server != null) { "文件里既没有 Wi-Fi 也没有服务器地址" }
        NetConfig(wifi, server)
    }
}
