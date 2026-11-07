package com.zhijing.terminal.kiosk

import com.zhijing.terminal.provisioning.ProvisionPage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MaintenanceLogicTest {
    private fun tapAll(seq: CornerSequence, start: Long, step: Long = 200): Boolean {
        var t = start
        var done = false
        for (c in Corner.entries) repeat(3) {
            done = seq.tap(c, t)
            t += step
        }
        return done
    }

    @Test
    fun `四角各连点 3 次进入维护`() {
        assertTrue(tapAll(CornerSequence(), 0))
    }

    @Test
    fun `顺序错或超时从头来`() {
        val seq = CornerSequence()
        repeat(3) { assertFalse(seq.tap(Corner.TOP_LEFT, it * 100L)) }
        assertFalse(seq.tap(Corner.BOTTOM_LEFT, 400))
        // 超时：总时长超过 10 秒
        assertFalse(tapAll(seq, 1_000, step = 1_000))
        assertTrue(tapAll(seq, 100_000))
    }

    @Test
    fun `角落判定`() {
        assertEquals(Corner.TOP_LEFT, CornerSequence.cornerOf(10f, 10f, 1080f, 1920f))
        assertEquals(Corner.BOTTOM_RIGHT, CornerSequence.cornerOf(1075f, 1915f, 1080f, 1920f))
        assertNull(CornerSequence.cornerOf(540f, 960f, 1080f, 1920f))
    }

    @Test
    fun `配网表单解析并转成配网文件格式`() {
        val form = ProvisionPage.parseForm("ssid=%E5%A4%A7%E5%8E%85+Wi-Fi&password=a%26b%3Dc12345&server=")
        assertEquals("大厅 Wi-Fi", form["ssid"])
        assertEquals("a&b=c12345", form["password"])
        val json = ProvisionPage.toNetJson(form)
        assertEquals("""{"wifi":{"ssid":"大厅 Wi-Fi","password":"a&b=c12345"}}""", json)
        assertTrue(ProvisionPage.form(listOf("<x>")).contains("&lt;x&gt;"))
    }
}
