package com.zhijing.core.server

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

/**
 * 局域网自动发现：端口表、同网段地址、mDNS 先走、端口扫描限时限并发、取消、结果排序、NSD 回调转换。
 * 探针与浏览都用假实现，不连网。
 */
@OptIn(ExperimentalCoroutinesApi::class)
class LanDiscoveryTest {
    @Test
    fun `端口表与候选地址`() {
        assertEquals(listOf(8443, 443, 3000, 8080), DiscoveryPorts.PORTS)
        // 8443 先试 https 再试 http；443 只 https；3000 / 8080 是 http
        assertEquals(
            listOf(
                "https://10.0.0.5:8443",
                "http://10.0.0.5:8443",
                "https://10.0.0.5:443",
                "http://10.0.0.5:3000",
                "http://10.0.0.5:8080",
            ),
            LanScan.targets(listOf("10.0.0.5")),
        )
        // 端口 × 协议在外、主机在内：默认 8443/https 先铺满整个网段，其他端口排在后面
        assertEquals(
            listOf(
                "https://10.0.0.5:8443",
                "https://10.0.0.6:8443",
                "http://10.0.0.5:8443",
                "http://10.0.0.6:8443",
                "https://10.0.0.5:443",
                "https://10.0.0.6:443",
            ),
            LanScan.targets(listOf("10.0.0.5", "10.0.0.6")).take(6),
        )
        // IPv6 主机在 URL 里带方括号
        assertEquals(
            listOf("https://[fd00::5]:8443", "http://[fd00::5]:8443"),
            LanScan.targets(listOf("fd00::5")).take(2),
        )
    }

    @Test
    fun `同网段只扫24位 跳过自己`() {
        val hosts = LanScan.hosts("192.168.1.20")
        assertEquals(253, hosts.size)
        assertEquals("192.168.1.1", hosts.first())
        assertEquals("192.168.1.254", hosts.last())
        assertFalse("不能把自己当候选", "192.168.1.20" in hosts)
        assertEquals(listOf("10.0.0.1", "10.0.0.2"), LanScan.hosts("10.0.0.3", limit = 2))
        assertTrue(LanScan.hosts(null).isEmpty())
        assertTrue(LanScan.hosts("10.0.0").isEmpty())
        assertTrue(LanScan.hosts("10.0.0.999").isEmpty())
    }

    @Test
    fun `mDNS 先找到 端口扫描再补 结果按延迟排序`() = runTest {
        val browser = LanServiceBrowser { listOf(LanService("游客中心", listOf("10.0.0.8"), 3000)) }
        val probe = LanProbe { base ->
            when {
                base == "http://10.0.0.8:3000" -> 42L
                base == "https://10.0.0.9:8443" -> 12L
                base == "http://10.0.0.9:3000" -> 60L
                else -> null
            }
        }
        val discovery = LanDiscovery(
            browser = browser,
            probe = probe,
            candidates = { LanScan.targets(listOf("10.0.0.8", "10.0.0.9")) },
        )
        val progress = discovery.discover().toList()
        val done = progress.last() as DiscoveryProgress.Done
        assertEquals(listOf(12L, 42L, 60L), done.results.map { it.latencyMs })
        assertEquals("https://10.0.0.9:8443", done.results.first().apiBase)
        assertEquals("知径服务器", done.results.first().name)
        assertEquals("游客中心", done.results.first { it.apiBase == "http://10.0.0.8:3000" }.name)
        assertTrue("搜索过程中也要发进度", progress.any { it is DiscoveryProgress.Searching && it.results.isNotEmpty() })
    }

    @Test
    fun `mDNS 的 IPv6 地址在 URL 里带方括号`() = runTest {
        val tried = mutableListOf<String>()
        val discovery = LanDiscovery(
            browser = { listOf(LanService("游客中心", listOf("fd00::5"), 8443)) },
            probe = { base -> tried += base; 7L },
            candidates = { emptyList() },
        )
        val done = discovery.discover().toList().last() as DiscoveryProgress.Done
        assertEquals(listOf("https://[fd00::5]:8443"), tried)
        assertEquals("https://[fd00::5]:8443", done.results.single().apiBase)
    }

    @Test
    fun `单条超时不算通 整轮照样结束`() = runTest {
        val discovery = LanDiscovery(
            browser = { emptyList() },
            probe = { delay(10_000); 5L },
            candidates = { LanScan.targets(listOf("10.0.0.5")) },
        )
        val done = discovery.discover().toList().last() as DiscoveryProgress.Done
        assertTrue(done.results.isEmpty())
    }

    @Test
    fun `重复候选只探一次`() = runTest {
        val calls = mutableListOf<String>()
        val target = "https://10.0.0.7:8443"
        val discovery = LanDiscovery(
            browser = { emptyList() },
            probe = { base -> calls += base; 3L },
            candidates = { listOf(target, target) },
        )
        val done = discovery.discover().toList().last() as DiscoveryProgress.Done
        assertEquals(1, done.results.size)
        assertEquals(1, calls.count { it == target })
    }

    @Test
    fun `取消后不再发起新探测`() = runTest {
        val calls = AtomicInteger()
        val discovery = LanDiscovery(
            browser = { emptyList() },
            probe = { calls.incrementAndGet(); delay(1_000); null },
            candidates = { LanScan.targets(LanScan.hosts("10.0.0.5")) },
            concurrency = 4,
        )
        val job = launch { discovery.discover().collect { } }
        runCurrent()
        advanceTimeBy(250)
        runCurrent()
        assertTrue("取消前应该已经开始探测", calls.get() > 0)
        job.cancel()
        job.join()
        val afterCancel = calls.get()
        advanceTimeBy(60_000)
        runCurrent()
        assertEquals("取消后不再发起新探测", afterCancel, calls.get())
    }

    @Test
    fun `NSD 回调转成候选服务`() {
        val service = NsdMapping.toService(
            name = " 知径服务器. ",
            host = "10.0.0.8",
            addresses = listOf("[fe80::1%wlan0]", "10.0.0.8", "169.254.3.4"),
            port = 8443,
        )
        assertEquals("知径服务器", service!!.name)
        assertEquals(listOf("10.0.0.8"), service.addresses)
        assertEquals(8443, service.port)
        // 只有 IPv6 也能用；IPv4 排前面
        assertEquals(listOf("10.0.0.8", "fd00::5"), NsdMapping.toService("x", "10.0.0.8", listOf("fd00::5"), 8443)!!.addresses)
        assertNull("没有服务名", NsdMapping.toService("", "10.0.0.8", emptyList(), 8443))
        assertNull("端口不对", NsdMapping.toService("x", "10.0.0.8", emptyList(), 0))
        assertNull("没有地址", NsdMapping.toService("x", null, emptyList(), 8443))
        assertNull("只有不可路由的地址", NsdMapping.toService("x", "fe80::1%wlan0", emptyList(), 8443))
    }

    @Test
    fun `NSD 收集器同名覆盖 收回移除`() {
        val collector = LanServiceCollector()
        collector.resolved(LanService("A", listOf("10.0.0.8"), 8443))
        collector.resolved(LanService("B", listOf("10.0.0.9"), 3000))
        collector.resolved(LanService("A", listOf("10.0.0.10"), 8443))
        collector.resolved(null)
        collector.lost("B")
        val snapshot = collector.snapshot()
        assertEquals(listOf("A"), snapshot.map { it.name })
        assertEquals(listOf("10.0.0.10"), snapshot.single().addresses)
    }
}
