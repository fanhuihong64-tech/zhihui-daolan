package com.zhijing.core.network

import kotlinx.coroutines.test.runTest
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

class ScreenshotUploadTest {
    private val server = MockWebServer()
    private val jpeg = byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 1, 2, 3)

    @Before
    fun up() = server.start()

    @After
    fun down() = server.close()

    private fun uploader() = ScreenshotUploader(OkHttpClient(), retries = 2, retryDelayMs = 1)

    @Test
    fun `PUT JPEG 到签名地址`() = runTest {
        server.enqueue(MockResponse.Builder().code(201).build())
        val r = uploader().upload(server.url("/v1/device/uploads/screenshots/c1?m=put&s=x").toString(), jpeg)
        assertEquals(UploadResult.Uploaded(jpeg.size), r)
        val req = server.takeRequest()
        assertEquals("PUT", req.method)
        assertEquals("image/jpeg", req.headers["Content-Type"])
        assertEquals(jpeg.toList(), req.body!!.toByteArray().toList())
    }

    @Test
    fun `5xx 重试后成功 4xx 不重试`() = runTest {
        server.enqueue(MockResponse.Builder().code(503).build())
        server.enqueue(MockResponse.Builder().code(201).build())
        assertEquals(UploadResult.Uploaded(jpeg.size), uploader().upload(server.url("/a").toString(), jpeg))
        assertEquals(2, server.requestCount)

        server.enqueue(MockResponse.Builder().code(403).build())
        val denied = uploader().upload(server.url("/b").toString(), jpeg)
        assertEquals(403, (denied as UploadResult.Failed).status)
        assertEquals(3, server.requestCount)
    }

    @Test
    fun `按 maxWidth 等比缩小 不放大`() {
        assertEquals(1280 to 720, ScreenshotSizing.target(1920, 1080, 1280))
        assertEquals(1080 to 1920, ScreenshotSizing.target(1080, 1920, 3840))
        assertEquals(160 to 284, ScreenshotSizing.target(1080, 1920, 10))
    }
}
