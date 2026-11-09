package com.zhijing.core.usage

import com.zhijing.core.generated.protocol.DeviceUsageEvent
import com.zhijing.core.protocol.DeviceProtocol
import java.io.File

/**
 * 互动事件本地队列（数据统计）：JSONL 落盘，断网照常记、联网后按批上报。
 * 上限 [MAX_EVENTS] 条且只留 [MAX_AGE_MS]（7 天），超限从最旧的丢。
 * 上报切批受双上限约束：条数 ≤ [BATCH_MAX] 且序列化字节 ≤ [BATCH_BYTES_MAX]
 * （网关单帧上限 256 KB，留足信封余量后定 128 KB；与契约 USAGE_BATCH_MAX / USAGE_BATCH_BYTES_MAX 同值）。
 * 队列满或过期丢弃只影响统计，不影响终端使用；所有操作同步串行，调用方应在后台线程记录。
 */
class UsageQueue(
    private val file: File,
    private val nowMs: () -> Long = { System.currentTimeMillis() },
    private val maxEvents: Int = MAX_EVENTS,
    private val maxAgeMs: Long = MAX_AGE_MS,
) {
    private val events = ArrayDeque<DeviceUsageEvent>()

    /** 因上限/过期被丢弃的条数（只在内存里，重启归零） */
    var dropped: Long = 0
        private set

    init {
        load()
    }

    @Synchronized
    fun size(): Int = events.size

    @Synchronized
    fun enqueue(event: DeviceUsageEvent) {
        events.addLast(event)
        if (trim()) {
            rewrite()
        } else {
            appendLine(event)
        }
    }

    /**
     * 取下一批（不移除）：先到先发，累计序列化字节（含批量信封估算）不超过上限。
     * 队列空返回 null；单条事件自身超字节上限时也发出（服务端按事件 ID 幂等，超限只可能来自异常数据）。
     */
    @Synchronized
    fun peekBatch(
        maxCount: Int = BATCH_MAX,
        maxBytes: Int = BATCH_BYTES_MAX,
    ): List<DeviceUsageEvent>? {
        if (events.isEmpty()) return null
        val out = ArrayList<DeviceUsageEvent>()
        var bytes = BATCH_ENVELOPE_BYTES
        for (e in events) {
            if (out.size >= maxCount) break
            val n = DeviceProtocol.json.encodeToString(DeviceUsageEvent.serializer(), e).toByteArray(Charsets.UTF_8).size + 1
            if (out.isNotEmpty() && bytes + n > maxBytes) break
            bytes += n
            out.add(e)
        }
        return out
    }

    /** 一批发送成功后出队。 */
    @Synchronized
    fun ack(count: Int) {
        repeat(count.coerceAtMost(events.size)) { events.removeFirst() }
        rewrite()
    }

    /** 丢过期与超量（从最旧丢）；有丢弃返回 true。 */
    private fun trim(): Boolean {
        var changed = false
        val cutoff = nowMs() - maxAgeMs
        while (events.isNotEmpty()) {
            val first = events.first()
            val at = runCatching { DeviceProtocol.parseIso(first.occurredAt) }.getOrDefault(0L)
            if (at >= cutoff && events.size <= maxEvents) break
            events.removeFirst()
            dropped++
            changed = true
        }
        return changed
    }

    private fun load() {
        if (!file.isFile) return
        runCatching {
            file.forEachLine(Charsets.UTF_8) { line ->
                if (line.isBlank()) return@forEachLine
                runCatching {
                    DeviceProtocol.json.decodeFromString(DeviceUsageEvent.serializer(), line)
                }.getOrNull()?.let { events.addLast(it) }
            }
        }
        trim()
    }

    private fun appendLine(event: DeviceUsageEvent) {
        runCatching {
            file.parentFile?.mkdirs()
            file.appendText(
                DeviceProtocol.json.encodeToString(DeviceUsageEvent.serializer(), event) + "\n",
                Charsets.UTF_8,
            )
        }
    }

    private fun rewrite() {
        runCatching {
            file.parentFile?.mkdirs()
            val tmp = File(file.parentFile, file.name + ".tmp")
            tmp.writeText(
                events.joinToString("") {
                    DeviceProtocol.json.encodeToString(DeviceUsageEvent.serializer(), it) + "\n"
                },
                Charsets.UTF_8,
            )
            if (!tmp.renameTo(file)) {
                file.writeText(tmp.readText(Charsets.UTF_8), Charsets.UTF_8)
                tmp.delete()
            }
        }
    }

    companion object {
        const val MAX_EVENTS = 50_000
        const val MAX_AGE_MS = 7 * 24 * 3600_000L
        const val BATCH_MAX = 500
        const val BATCH_BYTES_MAX = 131_072

        /** {"events":[...]} 的信封与分隔符估算余量 */
        const val BATCH_ENVELOPE_BYTES = 64
    }
}
