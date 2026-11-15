package com.zhijing.core.usage

import com.zhijing.core.generated.protocol.DeviceUsageEvent
import com.zhijing.core.generated.protocol.DeviceUsageEventType
import com.zhijing.core.protocol.DeviceProtocol
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class UsageTest {
    private fun tempFile(): File {
        val dir = Files.createTempDirectory("usage-test").toFile()
        return File(dir, "usage.jsonl")
    }

    private fun event(id: String, atMs: Long, type: DeviceUsageEventType = DeviceUsageEventType.POI_OPENED) =
        DeviceUsageEvent(
            id = id,
            type = type,
            sessionId = "019a5d3e-8f00-7c3a-9b2e-4d5f6a7b8c9d",
            lang = "zh-Hans",
            releaseSeq = 1,
            occurredAt = DeviceProtocol.iso(atMs),
            objectId = "poi-1",
        )

    @Test
    fun `队列上限超出丢最旧`() {
        val now = 1_000_000_000L
        val q = UsageQueue(tempFile(), nowMs = { now }, maxEvents = 3, maxAgeMs = Long.MAX_VALUE)
        repeat(5) { q.enqueue(event("e$it", now + it)) }
        assertEquals(3, q.size())
        assertEquals(2L, q.dropped)
        assertEquals(listOf("e2", "e3", "e4"), q.peekBatch()!!.map { it.id })
    }

    @Test
    fun `过期事件入队时被丢`() {
        val now = 10 * 24 * 3600_000L
        val q = UsageQueue(tempFile(), nowMs = { now }, maxEvents = 100, maxAgeMs = 7 * 24 * 3600_000L)
        q.enqueue(event("old", now - 8 * 24 * 3600_000L))
        assertEquals(0, q.size())
        q.enqueue(event("fresh", now))
        assertEquals(1, q.size())
    }

    @Test
    fun `切批受条数与字节双上限，ack 后出队`() {
        val now = 1_000_000_000L
        val q = UsageQueue(tempFile(), nowMs = { now }, maxEvents = 1000, maxAgeMs = Long.MAX_VALUE)
        repeat(10) { q.enqueue(event("e$it", now + it)) }
        val byCount = q.peekBatch(maxCount = 3)!!
        assertEquals(3, byCount.size)
        val byBytes = q.peekBatch(maxCount = 500, maxBytes = 700)!!
        assertTrue(byBytes.size in 1 until 10)
        q.ack(byBytes.size)
        assertEquals(10 - byBytes.size, q.size())
        assertEquals(byBytes.size, 10 - q.size())
    }

    @Test
    fun `落盘恢复保留顺序`() {
        val now = 1_000_000_000L
        val file = tempFile()
        val q = UsageQueue(file, nowMs = { now }, maxEvents = 100, maxAgeMs = Long.MAX_VALUE)
        repeat(4) { q.enqueue(event("e$it", now + it)) }
        q.ack(1)
        val restored = UsageQueue(file, nowMs = { now }, maxEvents = 100, maxAgeMs = Long.MAX_VALUE)
        assertEquals(listOf("e1", "e2", "e3"), restored.peekBatch()!!.map { it.id })
    }

    @Test
    fun `会话切分：第一次触摸开始、结束带时长、重复结束不记`() {
        val file = tempFile()
        var now = 1_000_000_000L
        val recorder = UsageRecorder(UsageQueue(file, nowMs = { now }), nowMs = { now })
        recorder.record(DeviceUsageEventType.POI_OPENED, objectId = "poi-1") // 无会话自动开
        now += 60_000
        recorder.touch(now) // 已有会话：不重复记 started
        recorder.endSession(now)
        recorder.endSession(now) // 重复结束：不记
        val events = UsageQueue(file, nowMs = { now }).peekBatch()!!
        assertEquals(
            listOf(
                DeviceUsageEventType.SESSION_STARTED,
                DeviceUsageEventType.POI_OPENED,
                DeviceUsageEventType.SESSION_ENDED,
            ),
            events.map { it.type },
        )
        assertEquals(60_000L, events.last().durationMs)
        assertTrue(events.all { it.sessionId == events.first().sessionId })
        // 新会话是另一个 sessionId
        recorder.touch(now)
        val next = UsageQueue(file, nowMs = { now }).peekBatch()!!.last()
        assertEquals(DeviceUsageEventType.SESSION_STARTED, next.type)
        assertTrue(next.sessionId != events.first().sessionId)
    }

    @Test
    fun `语言切换记前后语言`() {
        val file = tempFile()
        val now = 1_000_000_000L
        val recorder = UsageRecorder(UsageQueue(file, nowMs = { now }), nowMs = { now })
        recorder.languageChanged("zh-Hans", "en")
        val events = UsageQueue(file, nowMs = { now }).peekBatch()!!
        val changed = events.last()
        assertEquals(DeviceUsageEventType.LANGUAGE_CHANGED, changed.type)
        assertEquals("zh-Hans", changed.lang)
        assertEquals("en", changed.toLang)
        assertEquals("en", recorder.lang)
    }

    @Test
    fun `讲解听完与中途停各报一次，常用语不计`() {
        val file = tempFile()
        var now = 1_000_000_000L
        val recorder = UsageRecorder(UsageQueue(file, nowMs = { now }), nowMs = { now })
        val tracker = UsageNarrationTracker(recorder)
        // 播到结尾
        tracker.onState("poi-1|zh-Hans", playing = true, positionMs = 5_000, ended = false, now = now)
        tracker.onState("poi-1|zh-Hans", playing = false, positionMs = 30_000, ended = true, now = now)
        tracker.onState("poi-1|zh-Hans", playing = false, positionMs = 30_000, ended = true, now = now) // 重复快照不重报
        // 另一条中途切走
        now += 1000
        tracker.onState("poi-2|zh-Hans", playing = true, positionMs = 3_000, ended = false, now = now)
        tracker.onState(null, playing = false, positionMs = 0, ended = false, now = now)
        // 常用语不计
        tracker.onState("phrase|p1|zh-Hans", playing = true, positionMs = 2_000, ended = false, now = now)
        tracker.onState("phrase|p1|zh-Hans", playing = false, positionMs = 4_000, ended = true, now = now)
        val played = UsageQueue(file, nowMs = { now }).peekBatch()!!
            .filter { it.type == DeviceUsageEventType.NARRATION_PLAYED }
        assertEquals(2, played.size)
        assertEquals("poi-1", played[0].objectId)
        assertEquals(true, played[0].completed)
        assertEquals("poi-2", played[1].objectId)
        assertEquals(false, played[1].completed)
        assertNull(UsageNarrationTracker.poiIdOf("phrase|p1|zh-Hans"))
    }
}
