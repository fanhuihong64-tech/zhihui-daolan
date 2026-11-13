package com.zhijing.core.server

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 「服务器设置」地址整理与 U 盘配网文件的边界输入。
 * 约定：手工输入宽松（补协议与端口），收严结果（公网只 https、不带用户信息）。
 */
class ServerUrlsEdgeTest {
    @Test
    fun `IPv6 地址要带方括号 回环目前只接受 https`() {
        // 现状（报告已列）：URI.host 对 IPv6 返回带方括号的 [::1]，isPrivateHost 只认未加括号的 ::1，
        // 于是 http://[::1] 被当成公网 http 拒掉；显式 https 可用。
        assertNull(ServerUrls.complete("http://[::1]:3000"))
        assertNull(ServerUrls.complete("[::1]"))
        assertEquals("https://[::1]:8443", ServerUrls.complete("https://[::1]"))
        assertEquals("https://[2001:db8::1]:8443", ServerUrls.complete("[2001:db8::1]"))
        assertNull(ServerUrls.complete("::1"))
        // 链路本地地址不算私网：不允许 http
        assertNull(ServerUrls.complete("http://[fe80::1]"))
    }

    @Test
    fun `私网 IP 段判定与协议选择`() {
        for (host in listOf("10.0.0.5", "127.0.0.1", "192.168.1.9", "172.16.0.1", "172.31.255.255", "localhost")) {
            assertEquals("http://$host:8443", ServerUrls.complete(host))
        }
        assertNull(ServerUrls.complete("http://172.32.0.1"))
        assertNull(ServerUrls.complete("http://192.169.1.1"))
        assertNull(ServerUrls.complete("http://11.0.0.1"))
        assertNull(ServerUrls.complete("http://10.0.0.256"))
        // https 对私网也合法
        assertEquals("https://10.0.0.5:8443", ServerUrls.complete("https://10.0.0.5"))
        // 大小写与空格
        assertEquals("http://localhost:9000", ServerUrls.complete(" LOCALHOST:9000 ")!!.lowercase())
    }

    @Test
    fun `误粘的路径与查询串去掉 只留协议主机端口`() {
        assertEquals("https://zj.example.com:8443", ServerUrls.complete("zj.example.com/api/v1"))
        assertEquals("https://zj.example.com:8443", ServerUrls.complete("zj.example.com?x=1"))
        assertEquals("https://zj.example.com:9443", ServerUrls.complete("https://zj.example.com:9443/v1/device/connect"))
        assertEquals("http://10.0.0.5:3000", ServerUrls.complete("10.0.0.5:3000/v1/"))
    }

    @Test
    fun `端口边界与非数字端口`() {
        assertEquals("https://zj.example.com:1", ServerUrls.complete("https://zj.example.com:1"))
        assertEquals("https://zj.example.com:65535", ServerUrls.complete("https://zj.example.com:65535"))
        assertNull(ServerUrls.complete("https://zj.example.com:0"))
        assertNull(ServerUrls.complete("https://zj.example.com:65536"))
        assertNull(ServerUrls.complete("https://zj.example.com:abc"))
        // 空端口按没写端口处理
        assertEquals("https://zj.example.com:8443", ServerUrls.complete("https://zj.example.com:"))
    }

    @Test
    fun `拒绝用户信息 空白主机与不认识的协议`() {
        assertNull(ServerUrls.complete("https://user:pw@zj.example.com"))
        assertNull(ServerUrls.complete("https://zj.example.com@evil.example.com"))
        assertNull(ServerUrls.complete("https://"))
        assertNull(ServerUrls.complete("http://"))
        assertNull(ServerUrls.complete("ws://zj.example.com"))
        assertNull(ServerUrls.complete("ftp://10.0.0.5"))
        assertNull(ServerUrls.complete("https://zj example.com"))
        assertNull(ServerUrls.complete("://x"))
    }

    @Test
    fun `规范化只收 http 与 https 去掉结尾斜杠与 v1`() {
        assertEquals("https://zj.example.com", ServerUrls.normalize(" https://zj.example.com/v1/ "))
        assertEquals("https://zj.example.com", ServerUrls.normalize("https://zj.example.com////"))
        assertEquals("https://zj.example.com/api", ServerUrls.normalize("https://zj.example.com/api/"))
        assertEquals("http://10.0.0.5:3000", ServerUrls.normalize("http://10.0.0.5:3000/"))
        assertNull(ServerUrls.normalize("ws://zj.example.com"))
        assertNull(ServerUrls.normalize("zj.example.com"))
        assertNull(ServerUrls.normalize("https:///path"))
        assertNull(ServerUrls.normalize(null))
        // 现状：规范化只认小写协议头，大写的 U 盘配置会被拒（手工输入页会接受）——已在报告列出
        assertNull(ServerUrls.normalize("HTTPS://zj.example.com"))
    }

    @Test
    fun `U 盘配网 加密方式与密码长度边界`() {
        fun parse(text: String) = NetConfigParser.parse(text)
        assertEquals(WifiSecurity.WPA3, parse("""{"wifi":{"ssid":"A","password":"12345678","security":"sae"}}""").getOrThrow().wifi!!.security)
        assertEquals(WifiSecurity.WPA2, parse("""{"wifi":{"ssid":"A","password":"12345678","security":"PSK"}}""").getOrThrow().wifi!!.security)
        assertEquals(WifiSecurity.OPEN, parse("""{"wifi":{"ssid":"A","security":"none"}}""").getOrThrow().wifi!!.security)
        assertTrue(parse("""{"wifi":{"ssid":"A","password":"12345678","security":"wep"}}""").isFailure)

        // WPA 密码 8–63 位
        assertTrue(parse("""{"wifi":{"ssid":"A","password":"12345678"}}""").isSuccess)
        assertTrue(parse("""{"wifi":{"ssid":"A","password":"${"x".repeat(63)}"}}""").isSuccess)
        assertTrue(parse("""{"wifi":{"ssid":"A","password":"${"x".repeat(64)}"}}""").isFailure)
        assertTrue(parse("""{"wifi":{"ssid":"A","password":"1234567"}}""").isFailure)
    }

    @Test
    fun `U 盘配网 SSID 字节数 服务器地址与未知字段`() {
        fun parse(text: String) = NetConfigParser.parse(text)
        // 32 字节刚好、33 字节超限（按 UTF-8 字节算）
        assertTrue(parse("""{"wifi":{"ssid":"${"a".repeat(32)}"}}""").isSuccess)
        assertTrue(parse("""{"wifi":{"ssid":"${"a".repeat(33)}"}}""").isFailure)
        assertTrue(parse("""{"wifi":{"ssid":"${"园".repeat(11)}"}}""").isFailure) // 33 字节
        assertTrue(parse("""{"wifi":{"ssid":"${"园".repeat(10)}"}}""").isSuccess) // 30 字节
        assertTrue(parse("""{"wifi":{"ssid":"   "}}""").isFailure)

        assertEquals("https://zj.example.com", parse("""{"server":"https://zj.example.com/v1/"}""").getOrThrow().serverUrl)
        assertTrue(parse("""{"server":"zj.example.com"}""").isFailure)
        // 现状：规范化不剔除 URL 里的用户信息，U 盘配置可把它带进持久化（手工输入页 complete 会拒绝）——已在报告列出
        assertTrue(parse("""{"server":"https://user:pw@zj.example.com"}""").isSuccess)

        val withUnknown = parse("""{"wifi":{"ssid":"A","hidden":true,"future":1},"futureTop":{"x":1}}""").getOrThrow()
        assertEquals(true, withUnknown.wifi!!.hidden)
        assertNull(withUnknown.serverUrl)
        assertTrue(parse("""{"wifi":{}}""").isFailure)
        assertTrue(parse("""{"wifi":{"ssid":"A"},"server":""}""").isFailure)
        assertFalse(parse("""{"wifi":{"ssid":"A"}}""").getOrThrow().wifi.toString().contains("password"))
    }
}
