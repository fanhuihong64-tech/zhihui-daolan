package com.zhijing.core.gateway

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File

/**
 * 已处理指令台账（docs/历史/M1-实施计划.md §3.6）：按 commandId 去重，保留最近 [capacity] 条，落盘以便重启后仍能识别重复下发。
 * 每条记最终回执（JSON 信封 payload）；为 null 表示收到后还没执行完（执行中断电 / 崩溃）。
 */
class CommandLedger(private val file: File?, private val capacity: Int = 500) {
    @Serializable
    private data class Line(val id: String, val ack: String? = null)

    /** 已存在的记录 */
    data class Entry(val finalAck: String?)

    private val json = Json { ignoreUnknownKeys = true }
    private val entries = LinkedHashMap<String, String?>()

    init {
        file?.takeIf { it.exists() }?.let { f ->
            runCatching {
                f.readLines().forEach { raw ->
                    if (raw.isNotBlank()) runCatching { json.decodeFromString(Line.serializer(), raw) }.getOrNull()?.let { entries[it.id] = it.ack }
                }
                trim()
            }
        }
    }

    @Synchronized
    fun get(commandId: String): Entry? = if (entries.containsKey(commandId)) Entry(entries[commandId]) else null

    @Synchronized
    fun record(commandId: String, finalAck: String?) {
        entries.remove(commandId)
        entries[commandId] = finalAck
        trim()
        persist()
    }

    @Synchronized
    fun size(): Int = entries.size

    private fun trim() {
        val it = entries.keys.iterator()
        while (entries.size > capacity && it.hasNext()) {
            it.next()
            it.remove()
        }
    }

    private fun persist() {
        val f = file ?: return
        runCatching {
            f.parentFile?.mkdirs()
            val tmp = File(f.parentFile, f.name + ".tmp")
            tmp.writeText(entries.entries.joinToString("\n") { json.encodeToString(Line.serializer(), Line(it.key, it.value)) })
            if (!tmp.renameTo(f)) {
                f.delete()
                tmp.renameTo(f)
            }
        }
    }
}
