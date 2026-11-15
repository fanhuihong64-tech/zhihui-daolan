package com.zhijing.core.server

import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerHealthProbeTest {
    private val probe = ServerHealthProbe(OkHttpClient())

    @Test
    fun `健康检查通过`() = runTest {
        val server = startServer("""{"status":"ok"}""")
        assertEquals(ServerHealthResult.Ok, probe.check(server.url("/").toString()))
        server.close()
    }

    @Test
    fun `不是知径服务器`() = runTest {
        val server = startServer("""{"app":"other"}""")
        assertTrue(probe.check(server.url("/").toString()) is ServerHealthResult.Fail)
        server.close()
    }

    @Test
    fun `服务器回应不正常`() = runTest {
        val server = startServer("""{"status":"ok"}""", code = 503)
        assertTrue(probe.check(server.url("/").toString()) is ServerHealthResult.Fail)
        server.close()
    }

    @Test
    fun `发现探测通过返回延迟 不是知径返回 null`() = runTest {
        val ok = startServer("""{"status":"ok"}""")
        val latency = probe.measure(ok.url("/").toString())
        assertTrue("通过时要有延迟数字", latency != null && latency >= 0)
        ok.close()

        val other = startServer("""{"app":"other"}""")
        assertEquals(null, probe.measure(other.url("/").toString()))
        other.close()

        val broken = startServer("""{"status":"ok"}""", code = 503)
        assertEquals(null, probe.measure(broken.url("/").toString()))
        broken.close()
    }

    private fun startServer(body: String, code: Int = 200): mockwebserver3.MockWebServer {
        val server = mockwebserver3.MockWebServer()
        server.enqueue(mockwebserver3.MockResponse.Builder().code(code).body(body).build())
        server.start()
        return server
    }
}
