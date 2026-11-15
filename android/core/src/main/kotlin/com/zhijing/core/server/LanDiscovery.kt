package com.zhijing.core.server

import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.atomic.AtomicInteger

/** 局域网里发现的一台候选服务器。[latencyMs] 是 `<地址>/healthz` 的往返毫秒。 */
data class FoundServer(val name: String, val apiBase: String, val latencyMs: Long)

/** 一条 mDNS 广播（已从平台对象转成纯数据，方便单测）。[addresses] 里 IPv4 在前。 */
data class LanService(val name: String, val addresses: List<String>, val port: Int)

/** 平台侧 mDNS 浏览（Android 用 NsdManager，见 [NsdLanBrowser]；测试用假实现）。 */
fun interface LanServiceBrowser {
    /** 浏览 `_zhijing._tcp` 最多 [timeoutMs]，返回解析出来的服务。 */
    suspend fun browse(timeoutMs: Long): List<LanService>
}

/** 单台候选服务器的 `/healthz` 探测：通过返回往返毫秒，不通返回 null。 */
fun interface LanProbe {
    suspend fun probe(apiBase: String): Long?
}

/** 自动发现的进度：结果随到随给，最后一条一定是 [Done]。 */
sealed interface DiscoveryProgress {
    val results: List<FoundServer>

    data class Searching(override val results: List<FoundServer>) : DiscoveryProgress
    data class Done(override val results: List<FoundServer>) : DiscoveryProgress
}

/**
 * 局域网端口表：知径服务器可能开的端口，单一常量，改这里就够。
 * 每个端口带上先试的协议——8443 / 443 是 https，3000 / 8080 常是现场临时起的 http；
 * 第一个协议不通再试下一个。
 */
object DiscoveryPorts {
    data class Entry(val port: Int, val schemes: List<String>)

    val TABLE: List<Entry> = listOf(
        Entry(8443, listOf("https", "http")),
        Entry(443, listOf("https")),
        Entry(3000, listOf("http")),
        Entry(8080, listOf("http")),
    )

    val PORTS: List<Int> get() = TABLE.map { it.port }
}

/** 同网段候选地址：只扫 /24（254 台），不按掩码铺开 /16 那种几万台。 */
object LanScan {
    /** 按本机 IPv4 取同网段主机地址（跳过自己、网络号与广播地址），按末位从小到大。 */
    fun hosts(ipv4: String?, limit: Int = 254): List<String> {
        val octets = ipv4?.trim()?.split('.')?.mapNotNull { it.toIntOrNull() } ?: return emptyList()
        if (octets.size != 4 || octets.any { it !in 0..255 }) return emptyList()
        val prefix = octets.take(3).joinToString(".")
        val self = octets[3]
        return (1..254)
            .filter { it != self }
            .take(limit.coerceIn(0, 254))
            .map { "$prefix.$it" }
    }

    /**
     * 候选地址（含协议与端口）。顺序是「端口 × 协议」在外、主机在内：整轮探测有总时长封顶，
     * 这样默认的 8443/https 能先铺满整个 /24，最常用的部署最先被找到；其他端口随预算往后排。
     */
    fun targets(hosts: List<String>, table: List<DiscoveryPorts.Entry> = DiscoveryPorts.TABLE): List<String> =
        table.flatMap { entry ->
            entry.schemes.flatMap { scheme -> hosts.map { host -> apiUrl(scheme, host, entry.port) } }
        }
}

/**
 * 局域网自动发现（服务器设置页用）：
 * 1. 先走 mDNS/NSD 找 `_zhijing._tcp`，解析出来的地址直接探一遍；
 * 2. 再对同网段（/24）端口表里的每个地址做 `/healthz` 探测：每次最多 [probeTimeoutMs]、同时最多 [concurrency] 条；
 * 3. 结果随到随发（[DiscoveryProgress]），按延迟从近到远排；整轮探测最多 [sweepBudgetMs]，随时可取消。
 *
 * 只认审核过的 `/healthz`（200 且像知径），证书不对也不算通——与手动填地址的判定同一套。
 */
class LanDiscovery(
    private val browser: LanServiceBrowser,
    private val probe: LanProbe,
    private val candidates: () -> List<String>,
    private val probeTimeoutMs: Long = PROBE_TIMEOUT_MS,
    private val concurrency: Int = CONCURRENCY,
    private val browseTimeoutMs: Long = BROWSE_TIMEOUT_MS,
    private val sweepBudgetMs: Long = SWEEP_BUDGET_MS,
) {
    fun discover(): Flow<DiscoveryProgress> = channelFlow {
        val found = mutableListOf<FoundServer>()
        val seen = mutableSetOf<String>()
        val lock = Mutex()

        suspend fun record(name: String, apiBase: String, latencyMs: Long) {
            val snapshot = lock.withLock {
                if (!seen.add(apiBase.lowercase())) return
                found += FoundServer(name, apiBase, latencyMs)
                found.sortWith(ORDER)
                found.toList()
            }
            send(DiscoveryProgress.Searching(snapshot))
        }

        // 1) mDNS：浏览自带超时；再套一层，平台回调万一卡住也不会拖死整页
        val services = withTimeoutOrNull(browseTimeoutMs + BROWSE_GRACE_MS) {
            browser.browse(browseTimeoutMs)
        }.orEmpty()
        for (service in services) {
            val entries = DiscoveryPorts.TABLE.filter { it.port == service.port }
                .ifEmpty { listOf(DiscoveryPorts.Entry(service.port, listOf("http", "https"))) }
            for (host in service.addresses) probeService@ for (entry in entries) {
                for (scheme in entry.schemes) {
                    val base = apiUrl(scheme, host, service.port)
                    if (seen.contains(base.lowercase())) continue
                    val latency = withTimeoutOrNull(probeTimeoutMs) { probe.probe(base) }
                    if (latency != null) {
                        record(service.name, base, latency)
                        continue@probeService
                    }
                }
            }
        }
        send(DiscoveryProgress.Searching(found.toList()))

        // 2) 同网段端口扫描：有限并发、每条 2s、整轮封顶，随时可取消
        val targets = candidates().distinct()
        withTimeoutOrNull(sweepBudgetMs) {
            coroutineScope {
                val cursor = AtomicInteger(0)
                val workers = minOf(concurrency, targets.size).coerceAtLeast(1)
                repeat(workers) {
                    launch {
                        while (isActive) {
                            val index = cursor.getAndIncrement()
                            if (index >= targets.size) break
                            val target = targets[index]
                            val latency = withTimeoutOrNull(probeTimeoutMs) { probe.probe(target) } ?: continue
                            record(SWEPT_NAME, target, latency)
                        }
                    }
                }
            }
        }
        send(DiscoveryProgress.Done(found.toList()))
    }

    companion object {
        /** 单条探测超时（/healthz 没回应就当没有） */
        const val PROBE_TIMEOUT_MS = 2_000L

        /** 同时探测的条数上限 */
        const val CONCURRENCY = 16

        /** mDNS 浏览窗口 */
        const val BROWSE_TIMEOUT_MS = 1_500L

        /** 整轮端口探测的封顶（不封顶时 /24 × 端口表最坏要两分多钟） */
        const val SWEEP_BUDGET_MS = 30_000L

        private const val BROWSE_GRACE_MS = 500L

        /** 端口扫描找到、又没在 mDNS 里报名字的服务器，卡片上统一叫这个 */
        const val SWEPT_NAME = "知径服务器"

        /** 结果排序：延迟近的在前，其次名称与地址（稳定、可复现） */
        val ORDER: Comparator<FoundServer> =
            compareBy<FoundServer>({ it.latencyMs }, { it.name }, { it.apiBase })
    }
}

/**
 * 一次 mDNS 浏览里累积的解析结果（平台回调直接喂进来，纯逻辑、可单测）：
 * 同名服务后解析到的覆盖先前的（服务名冲突时系统会改名，不会互相盖掉），收回的服务移掉。
 */
class LanServiceCollector {
    private val services = LinkedHashMap<String, LanService>()

    fun resolved(service: LanService?) {
        if (service == null) return
        services[service.name] = service
    }

    fun lost(name: String) {
        services.remove(name.trim().removeSuffix("."))
    }

    fun snapshot(): List<LanService> = services.values.toList()
}

/** NsdManager 的 ServiceInfo → [LanService]（纯转换，可单测）。 */
object NsdMapping {
    /**
     * 服务名去掉结尾的点；地址去空、去回环、去 IPv6 链路本地（fe80:: 带 %wlan0，跨设备不可路由），IPv4 排前面；
     * 端口不在 1..65535 或一个地址都没有时返回 null（这条广播不能用）。
     */
    fun toService(name: String, host: String?, addresses: List<String>, port: Int): LanService? {
        val label = name.trim().removeSuffix(".")
        if (label.isEmpty() || port !in 1..65535) return null
        val usable = (addresses + listOfNotNull(host))
            .mapNotNull { cleanAddress(it) }
            .distinct()
            .sortedBy { it.contains(':') }
        if (usable.isEmpty()) return null
        return LanService(label, usable, port)
    }

    private fun cleanAddress(raw: String?): String? {
        val address = raw?.trim()?.removePrefix("[")?.removeSuffix("]")?.substringBefore('%') ?: return null
        return when {
            address.isEmpty() -> null
            address == "0.0.0.0" || address == "::" || address == "127.0.0.1" || address == "::1" -> null
            address.startsWith("fe80:", ignoreCase = true) || address.startsWith("169.254.") -> null
            else -> address
        }
    }
}

/** IPv6 字面量在 URL 里要带方括号，否则 OkHttp 直接拒收 */
internal fun apiUrl(scheme: String, host: String, port: Int): String =
    if (host.contains(':')) "$scheme://[$host]:$port" else "$scheme://$host:$port"
