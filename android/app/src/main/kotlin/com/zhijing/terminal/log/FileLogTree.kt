package com.zhijing.terminal.log

import android.util.Log
import com.zhijing.core.log.LogFiles
import com.zhijing.core.log.LogRetention
import timber.log.Timber
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * 文件日志树（release 用）：只接 warn / error / assert，一行一条写进 [LogFiles]。
 * 行首是本地时间、级别与 TAG，带异常时把堆栈接在后面。写盘失败静默丢弃——日志不能反过来影响终端。
 */
internal class FileLogTree(
    private val files: LogFiles,
    private val retention: () -> LogRetention,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val zone: ZoneId = ZoneId.systemDefault(),
) : Timber.Tree() {
    override fun isLoggable(tag: String?, priority: Int): Boolean = priority >= Log.WARN

    override fun log(priority: Int, tag: String?, message: String, t: Throwable?) = emit(priority, tag, message, t)

    /** 按级别过滤后落盘（单测直接调，不依赖 Timber 的全局状态） */
    internal fun emit(priority: Int, tag: String?, message: String, t: Throwable?) {
        if (!isLoggable(tag, priority)) return
        val time = LocalDateTime.ofInstant(Instant.ofEpochMilli(nowMs()), zone).format(STAMP)
        val line = buildString {
            append(time).append(' ').append(level(priority))
            if (!tag.isNullOrEmpty()) append('/').append(tag)
            append(": ").append(message)
            if (t != null) append('\n').append(t.stackTraceToString())
        }
        files.append(line, retention())
    }

    private fun level(priority: Int): Char = when (priority) {
        Log.ASSERT -> 'A'
        Log.ERROR -> 'E'
        else -> 'W'
    }

    private companion object {
        val STAMP: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss.SSS")
    }
}
