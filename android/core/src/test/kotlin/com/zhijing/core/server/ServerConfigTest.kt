package com.zhijing.core.server

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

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
}
