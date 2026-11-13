package com.zhijing.core.log

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

class LogFilesTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private val zone = ZoneId.of("Asia/Shanghai")
    private var now = at("2026-11-13 10:00:00")

    private fun at(local: String): Long =
        LocalDateTime.parse(local.replace(' ', 'T')).atZone(zone).toInstant().toEpochMilli()

    private fun logs(name: String = "logs"): LogFiles = LogFiles(tmp.newFolder(name), { now }, zone)

    private fun LogFiles.names(): List<String> = files().map { it.name }

    private fun day(day: Int): String = "2026-11-${day.toString().padStart(2, '0')}"

    private fun fileName(day: Int, segment: Int = 1): String = "terminal-${day(day)}.$segment.log"

    @Test
    fun `一天一个文件 按本地日期命名并追加换行`() {
        val store = logs()
        store.append("第一条", LogRetention.DEFAULT)
        store.append("第二条", LogRetention.DEFAULT)

        assertEquals(listOf(fileName(13)), store.names())
        assertEquals("第一条\n第二条\n", store.files().single().readText())
    }

    @Test
    fun `跨天写到各自的文件`() {
        val store = logs()
        store.append("今天", LogRetention.DEFAULT)
        now = at("2026-11-14 08:00:00")
        store.append("明天", LogRetention.DEFAULT)

        assertEquals(listOf(fileName(13), fileName(14)), store.names())
        assertEquals("明天\n", store.files().last().readText())
    }

    @Test
    fun `当天的段写满就换下一段`() {
        val store = logs()
        // 总量 1 MB 切成 4 段，单段 256 KB
        val retention = LogRetention(maxDays = 7, maxBytes = 1L * 1024 * 1024)
        val chunk = "x".repeat(200 * 1024)
        store.append(chunk, retention)
        store.append(chunk, retention)
        assertEquals(listOf(fileName(13)), store.names())

        store.append(chunk, retention)
        assertEquals(listOf(fileName(13), fileName(13, 2)), store.names())
        assertEquals(chunk.length + 1, store.files().last().readText().length)
    }

    @Test
    fun `超过保留天数删最早的文件`() {
        val store = logs()
        val retention = LogRetention(maxDays = 7, maxBytes = LogRetention.MAX_BYTES)
        for (d in 1..8) {
            now = at("${day(d)} 10:00:00")
            store.append("第 $d 天", retention)
        }
        // 最后一天是 11-08，7 天窗口是 11-02..11-08，11-01 删掉
        assertEquals((2..8).map { fileName(it) }, store.names())
        assertTrue(store.files().none { it.readText().contains("第 1 天") })
    }

    @Test
    fun `总大小超上限从最旧的删 且保留刚写的一段`() {
        val store = logs()
        val retention = LogRetention(maxDays = 90, maxBytes = 1L * 1024 * 1024)
        val chunk = "y".repeat(100 * 1024)
        for (d in 1..12) {
            now = at("${day(d)} 10:00:00")
            store.append(chunk, retention)
        }
        val total = store.files().sumOf { it.length() }
        assertTrue("总大小应压到上限内：$total", total <= retention.maxBytes)
        // 12 个 100 KB 的文件，1 MB 上限只留 10 个，最早的 11-01、11-02 删掉
        assertEquals((3..12).map { fileName(it) }, store.names())
        assertTrue(store.files().last().readText().startsWith(chunk))
    }

    @Test
    fun `清理不动非日志文件`() {
        val dir = tmp.newFolder("logs-other")
        val other = File(dir, "notes.txt").apply { writeText("别的文件") }
        val store = LogFiles(dir, { now }, zone)

        store.append("一条", LogRetention(maxDays = 1, maxBytes = LogRetention.MIN_BYTES))
        now = at("2026-11-20 10:00:00")
        store.prune(LogRetention(maxDays = 1, maxBytes = LogRetention.MIN_BYTES))

        assertTrue(other.isFile)
        assertEquals(emptyList<String>(), store.names())
    }

    @Test
    fun `清理返回删除条数 没有可删的返回零`() {
        val store = logs()
        store.append("a", LogRetention.DEFAULT)
        assertEquals(0, store.prune(LogRetention.DEFAULT))

        now = at("2026-11-20 10:00:00")
        store.append("b", LogRetention(maxDays = 90, maxBytes = LogRetention.DEFAULT_BYTES))
        assertEquals(1, store.prune(LogRetention(maxDays = 3, maxBytes = LogRetention.MAX_BYTES)))
    }

    @Test
    fun `写不进去也不抛异常`() {
        val blocked = File(tmp.root, "logs-file").apply { writeText("占位") }
        val store = LogFiles(blocked, { now }, zone)
        assertNull(store.append("写不进去"))
        assertEquals(emptyList<File>(), store.files())
    }

    @Test
    fun `日期按系统时区算 不按 UTC`() {
        // 北京时间 11-13 07:00 = UTC 11-12 23:00：文件名应是本地日期 11-13
        now = at("2026-11-13 07:00:00")
        val local = logs().apply { append("早班") }
        val utc = LogFiles(tmp.newFolder("logs-utc"), { now }, ZoneId.of("UTC")).apply { append("早班") }

        assertEquals(listOf(fileName(13)), local.names())
        assertEquals(listOf(fileName(12)), utc.names())
        assertNotEquals(local.names(), utc.names())
    }

    @Test
    fun `保留值越界被夹到范围内 缺省用默认`() {
        assertEquals(LogRetention.DEFAULT, LogRetention.of(null, null))
        assertEquals(LogRetention(LogRetention.MIN_DAYS, LogRetention.MIN_BYTES), LogRetention.of(0, 1))
        assertEquals(LogRetention(LogRetention.MAX_DAYS, LogRetention.MAX_BYTES), LogRetention.of(1_000, Long.MAX_VALUE))
        assertEquals(3, LogRetention.of(3, 2L * 1024 * 1024).maxDays)
        assertTrue(LogRetention.DEFAULT.segmentBytes <= LogRetention.DEFAULT.maxBytes)
        assertEquals(LogRetention.MIN_SEGMENT_BYTES, LogRetention.of(7, LogRetention.MIN_BYTES).segmentBytes)
    }
}
