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
enum class ServerSource { BUILD, USB, QR, NONE }

data class ServerConfig(val apiBase: String?, val source: ServerSource)

object ServerUrls {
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
