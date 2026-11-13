package com.zhijing.core.log

import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId

/**
 * 本地日志文件（「动态智能清理」的落盘部分）：文件名 `terminal-2026-11-13.1.log`，一天一个前缀；
 * 当天的段写到 [LogRetention.segmentBytes] 就换下一段（`.2.log`、`.3.log`…）。
 *
 * 每次写完顺手清理：先删早于保留天数的，再从最旧的删到总字节不超上限；最新写入的那段永远保留，
 * 不会出现「刚记的一条被自己删掉」。所有操作同步串行，调用方（Timber 文件树）在后台线程写。
 */
class LogFiles(
    private val dir: File,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val zone: ZoneId = ZoneId.systemDefault(),
) {
    private data class Entry(val file: File, val date: LocalDate, val segment: Int)

    /** 目录里的日志文件，按日期、段号从旧到新 */
    @Synchronized
    fun files(): List<File> = entries().map { it.file }

    /** 追加一行（必要时先切段），随后按 [retention] 清理；日志写失败只返回 null，绝不抛给调用方 */
    @Synchronized
    fun append(line: String, retention: LogRetention = LogRetention.DEFAULT): File? = runCatching {
        dir.mkdirs()
        val today = today()
        val existing = entries().filter { it.date == today }
        val current = existing.lastOrNull()
        val target = if (current != null && current.file.length() < retention.segmentBytes) {
            current.file
        } else {
            File(dir, name(today, (current?.segment ?: 0) + 1))
        }
        target.appendText(line + "\n", Charsets.UTF_8)
        pruneLocked(retention, keep = target)
        target
    }.getOrNull()

    /** 按 [retention] 清理，返回删掉的文件数 */
    @Synchronized
    fun prune(retention: LogRetention = LogRetention.DEFAULT): Int = pruneLocked(retention, keep = null)

    private fun pruneLocked(retention: LogRetention, keep: File?): Int {
        val cutoff = today().minusDays((retention.maxDays - 1).toLong())
        var removed = 0
        val remaining = ArrayList<Entry>()
        for (entry in entries()) {
            if (entry.date < cutoff) {
                if (entry.file.delete()) removed++
            } else {
                remaining.add(entry)
            }
        }
        var total = remaining.sumOf { it.file.length() }
        var index = 0
        while (total > retention.maxBytes && index < remaining.size - 1) {
            val entry = remaining[index]
            if (entry.file == keep) break
            val size = entry.file.length()
            if (entry.file.delete()) {
                total -= size
                removed++
            }
            index++
        }
        return removed
    }

    private fun entries(): List<Entry> = (dir.listFiles() ?: emptyArray())
        .mapNotNull { file ->
            val m = NAME.matchEntire(file.name) ?: return@mapNotNull null
            val date = runCatching { LocalDate.parse(m.groupValues[1]) }.getOrNull() ?: return@mapNotNull null
            Entry(file, date, m.groupValues[2].toIntOrNull() ?: 0)
        }
        .sortedWith(compareBy({ it.date }, { it.segment }))

    private fun today(): LocalDate = LocalDateTime.ofInstant(Instant.ofEpochMilli(nowMs()), zone).toLocalDate()

    private fun name(date: LocalDate, segment: Int): String = "$PREFIX$date.$segment.log"

    private companion object {
        const val PREFIX = "terminal-"
        val NAME = Regex("""terminal-(\d{4}-\d{2}-\d{2})\.(\d+)\.log""")
    }
}
