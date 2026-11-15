package com.zhijing.core.server

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/**
 * mDNS/NSD 版的 [LanServiceBrowser]：浏览 `_zhijing._tcp`，把解析到的服务转成纯数据 [LanService]。
 *
 * NsdManager 一次只让 resolve 一条（新系统也只是放宽，不保证并行），所以这里排队串行解析；
 * 浏览窗口一到就停掉发现、返回已经解析出来的服务——现场不需要等所有广播都回来。
 * 后端若要在 mDNS 里宣告自己，只需发布 `_zhijing._tcp`（TXT 不参与判断）；没有宣告时靠端口扫描兜底。
 */
class NsdLanBrowser(
    context: Context,
    private val serviceType: String = SERVICE_TYPE,
) : LanServiceBrowser {
    private val app = context.applicationContext

    override suspend fun browse(timeoutMs: Long): List<LanService> = withContext(Dispatchers.IO) {
        val nsd = app.getSystemService(Context.NSD_SERVICE) as? NsdManager ?: return@withContext emptyList()
        val collector = LanServiceCollector()
        val pending = ArrayDeque<NsdServiceInfo>()
        val lock = Any()
        var resolving = false
        var closed = false

        fun resolveNext() {
            synchronized(lock) {
                if (closed || resolving) return
                val info = pending.removeFirstOrNull() ?: return
                resolving = true
                val listener = object : NsdManager.ResolveListener {
                    override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                        synchronized(lock) { resolving = false }
                        resolveNext()
                    }

                    override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
                        val service = NsdMapping.toService(
                            name = serviceInfo.serviceName,
                            host = serviceInfo.host?.hostAddress,
                            addresses = emptyList(),
                            port = serviceInfo.port,
                        )
                        synchronized(lock) {
                            collector.resolved(service)
                            resolving = false
                        }
                        resolveNext()
                    }
                }
                runCatching { nsd.resolveService(info, listener) }
                    .onFailure { synchronized(lock) { resolving = false } }
            }
        }

        val discovery = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(type: String) = Unit
            override fun onStartDiscoveryFailed(type: String, errorCode: Int) = Unit
            override fun onStopDiscoveryFailed(type: String, errorCode: Int) = Unit
            override fun onDiscoveryStopped(type: String) = Unit

            override fun onServiceFound(info: NsdServiceInfo) {
                synchronized(lock) {
                    if (closed) return
                    pending.addLast(info)
                }
                resolveNext()
            }

            override fun onServiceLost(info: NsdServiceInfo) {
                synchronized(lock) { collector.lost(info.serviceName) }
            }
        }

        try {
            runCatching { nsd.discoverServices(serviceType, NsdManager.PROTOCOL_DNS_SD, discovery) }
                .getOrElse { return@withContext emptyList() }
            delay(timeoutMs)
        } catch (e: CancellationException) {
            throw e
        } finally {
            synchronized(lock) { closed = true }
            runCatching { nsd.stopServiceDiscovery(discovery) }
        }
        synchronized(lock) { collector.snapshot() }
    }

    companion object {
        const val SERVICE_TYPE = "_zhijing._tcp"
    }
}
