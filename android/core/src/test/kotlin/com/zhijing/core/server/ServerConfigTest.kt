package com.zhijing.core.server

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.cancel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ServerConfigTest {
    @Test
    fun `服务器地址规范化`() {
        assertEquals("https://zj.example.com", ServerUrls.normalize(" https://zj.example.com/v1/ "))
        assertEquals("http://10.0.0.5:3000", ServerUrls.normalize("http://10.0.0.5:3000/"))
        assertNull(ServerUrls.normalize("ftp://x"))
        assertNull(ServerUrls.normalize("zj.example.com"))
        assertNull(ServerUrls.normalize(""))
    }

    @Test
    fun `地址整理补协议与端口`() {
        // 没写协议：公网域名补 https，私网 IP 补 http
        assertEquals("https://zj.example.com:8443", ServerUrls.complete("zj.example.com"))
        assertEquals("https://zj.example.com:8443", ServerUrls.complete(" zj.example.com/v1/ "))
        assertEquals("http://10.0.0.5:8443", ServerUrls.complete("10.0.0.5"))
        assertEquals("https://zj.example.com:8443", ServerUrls.complete("ZJ.Example.com"))
        // 写了协议与端口：照用（http 只允许私网）
        assertEquals("https://zj.example.com:8443", ServerUrls.complete("https://zj.example.com"))
        assertEquals("https://zj.example.com:8443", ServerUrls.complete("https://zj.example.com/"))
        assertEquals("https://zj.example.com:8443", ServerUrls.complete("https://zj.example.com/v1/ "))
        assertEquals("http://10.0.0.5:3000", ServerUrls.complete("http://10.0.0.5:3000/"))
        assertEquals("http://10.0.0.5:8443", ServerUrls.complete("10.0.0.5:8443"))
        assertEquals("https://zj.example.com:9443", ServerUrls.complete("zj.example.com:9443"))
        assertEquals("http://localhost:3000", ServerUrls.complete("localhost:3000"))
        assertEquals("https://zj.example.com:8443", ServerUrls.complete("HTTPS://ZJ.EXAMPLE.COM"))
    }

    @Test
    fun `地址整理非法地址`() {
        assertNull(ServerUrls.complete(""))
        assertNull(ServerUrls.complete("   "))
        assertNull(ServerUrls.complete("ftp://zj.example.com"))
        assertNull(ServerUrls.complete("http://zj.example.com")) // 公网必须 https
        assertNull(ServerUrls.complete("http://zj.example.com:8443"))
        assertNull(ServerUrls.complete("https://user:pw@zj.example.com")) // 不带用户信息
        assertNull(ServerUrls.complete("https://zj.example.com:0"))
        assertNull(ServerUrls.complete("https://zj.example.com:70000"))
        assertNull(ServerUrls.complete("https://zj .example.com"))
        assertNull(ServerUrls.complete("ht!tp://zj.example.com"))
        assertNull(ServerUrls.complete(""))
        assertNull(ServerUrls.complete("   "))
        assertNull(ServerUrls.complete(null))
    }

    @Test
    fun `私网判定`() {
        assertTrue(ServerUrls.isPrivateHost("localhost"))
        assertTrue(ServerUrls.isPrivateHost("127.0.0.1"))
        assertTrue(ServerUrls.isPrivateHost("10.0.0.5"))
        assertTrue(ServerUrls.isPrivateHost("10.255.255.255"))
        assertTrue(ServerUrls.isPrivateHost("192.168.1.1"))
        assertTrue(ServerUrls.isPrivateHost("172.16.0.1"))
        assertTrue(ServerUrls.isPrivateHost("172.31.255.255"))
        assertTrue(!ServerUrls.isPrivateHost("zj.example.com"))
        assertTrue(!ServerUrls.isPrivateHost("172.32.0.1"))
        assertTrue(!ServerUrls.isPrivateHost("192.169.1.1"))
        assertTrue(!ServerUrls.isPrivateHost("11.0.0.1"))
        assertTrue(!ServerUrls.isPrivateHost("300.1.1.1"))
    }

    @Test
    fun `网关地址默认同域`() {
        assertEquals("wss://zj.example.com/v1/device/connect", ServerUrls.gateway("https://zj.example.com", null))
        assertEquals("ws://10.0.0.5:3000/v1/device/connect", ServerUrls.gateway("http://10.0.0.5:3000", " "))
        assertEquals("wss://gw.example.com/v1/device/connect", ServerUrls.gateway("https://zj.example.com", "wss://gw.example.com/v1/device/connect"))
    }

    @Test
    fun `U 盘配网文件`() {
        val full = NetConfigParser.parse("""{"wifi":{"ssid":"Lobby","password":"12345678"},"server":"https://zj.example.com"}""").getOrThrow()
        assertEquals("Lobby", full.wifi!!.ssid)
        assertEquals(WifiSecurity.WPA2, full.wifi!!.security)
        assertEquals("https://zj.example.com", full.serverUrl)
        assertTrue(!full.wifi.toString().contains("12345678"))

        val open = NetConfigParser.parse("\uFEFF{\"wifi\":{\"ssid\":\"Guest\"}}").getOrThrow()
        assertEquals(WifiSecurity.OPEN, open.wifi!!.security)

        assertTrue(NetConfigParser.parse("""{"wifi":{"ssid":"A","password":"short"}}""").isFailure)
        assertTrue(NetConfigParser.parse("""{}""").isFailure)
        assertTrue(NetConfigParser.parse("""{"server":"zj"}""").isFailure)
        assertTrue(NetConfigParser.parse("not json").isFailure)
    }

    @Test
    fun `恢复默认清掉覆盖地址`() = runTest {
        val scope = CoroutineScope(UnconfinedTestDispatcher(testScheduler) + Job())
        val file = File.createTempFile("zj_server", ".preferences_pb")
        val store = ServerConfigStore(
            PreferenceDataStoreFactory.create(scope = scope) { file },
            buildDefault = "https://zj.example.com:8443",
        )
        assertEquals(ServerConfig("https://zj.example.com:8443", ServerSource.BUILD), store.load())

        assertTrue(store.override("http://10.0.0.5:3000", ServerSource.MANUAL))
        assertEquals(ServerConfig("http://10.0.0.5:3000", ServerSource.MANUAL), store.current)

        store.clearOverride()
        assertEquals(ServerConfig("https://zj.example.com:8443", ServerSource.BUILD), store.current)
        // 再写再清：清掉后能回到默认
        assertTrue(store.override("http://192.168.1.9", ServerSource.USB))
        store.load()
        store.clearOverride()
        assertEquals(ServerConfig("https://zj.example.com:8443", ServerSource.BUILD), store.current)
        scope.cancel()
    }
}
