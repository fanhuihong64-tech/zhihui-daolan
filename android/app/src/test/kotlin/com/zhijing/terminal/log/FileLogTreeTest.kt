package com.zhijing.terminal.log

import android.util.Log
import com.zhijing.core.log.LogFiles
import com.zhijing.core.log.LogRetention
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.time.LocalDateTime
import java.time.ZoneId

class FileLogTreeTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val zone = ZoneId.of("Asia/Shanghai")
    private val now = LocalDateTime.parse("2026-11-13T10:20:30.456").atZone(zone).toInstant().toEpochMilli()
    private val store by lazy { LogFiles(tmp.newFolder("logs"), { now }, zone) }
    private val tree by lazy { FileLogTree(store, { LogRetention.DEFAULT }, { now }, zone) }

    private fun logged(): String = store.files().joinToString("") { it.readText() }

    @Test
    fun `只写 warn 及以上 info 与 debug 不落盘`() {
        tree.emit(Log.INFO, "Zhijing", "不要这一条", null)
        tree.emit(Log.DEBUG, "Zhijing", "也不要这一条", null)
        tree.emit(Log.WARN, "Zhijing", "要这一条", null)

        assertEquals("2026-11-13 10:20:30.456 W/Zhijing: 要这一条\n", logged())
    }

    @Test
    fun `error 与 assert 也写 并带级别字样`() {
        tree.emit(Log.ERROR, "Capability", "设备能力检测失败", null)
        tree.emit(Log.ASSERT, "Call", "断言", null)

        val lines = logged().trim().lines()
        assertEquals("2026-11-13 10:20:30.456 E/Capability: 设备能力检测失败", lines[0])
        assertEquals("2026-11-13 10:20:30.456 A/Call: 断言", lines[1])
    }

    @Test
    fun `带异常时堆栈接在后面`() {
        tree.emit(Log.ERROR, "Zhijing", "内容对账失败", IllegalStateException("坏了"))

        val text = logged()
        assertTrue(text.startsWith("2026-11-13 10:20:30.456 E/Zhijing: 内容对账失败\n"))
        assertTrue(text.contains("java.lang.IllegalStateException: 坏了"))
    }

    @Test
    fun `没有 TAG 时不留空斜杠`() {
        tree.emit(Log.WARN, null, "没有标签", null)
        tree.emit(Log.WARN, "", "空标签", null)

        assertEquals(
            "2026-11-13 10:20:30.456 W: 没有标签\n2026-11-13 10:20:30.456 W: 空标签\n",
            logged(),
        )
    }

    @Test
    fun `保留上限传到落盘`() {
        val tight = FileLogTree(store, { LogRetention(maxDays = 1, maxBytes = LogRetention.MIN_BYTES) }, { now }, zone)
        val chunk = "x".repeat(LogRetention.MIN_SEGMENT_BYTES.toInt())
        tight.emit(Log.WARN, "X", chunk, null)
        tight.emit(Log.WARN, "X", chunk, null)

        // 单段 256 KB，第二次超段换文件；总量仍在 1 MB 内，两段都在
        assertEquals(2, store.files().size)
    }
}
